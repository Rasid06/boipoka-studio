import test from 'node:test';
import assert from 'node:assert/strict';

import { LEGACY_V6_STORAGE_KEYS, MAX_PDF_SIZE_BYTES, V7_STORAGE_KEYS, V8_STORAGE_KEYS } from '../../js/config/constants.js';
import { classifyPdfError } from '../../js/core/errorHandler.js';
import { stateManager } from '../../js/core/stateManager.js';
import { ocrCache } from '../../js/ocr/ocrCache.js';
import { OcrManager } from '../../js/ocr/ocrManager.js';
import { ocrWorkerWrapper } from '../../js/ocr/ocrWorker.js';
import { computePdfSha256, PdfManager, validatePdfBuffer, validatePdfFile } from '../../js/pdf/pdfManager.js';
import { PdfRenderer } from '../../js/pdf/pdfRenderer.js';
import { textExtractor } from '../../js/pdf/textExtractor.js';
import { database } from '../../js/storage/database.js';
import { IDB_STORES, indexedDBManager } from '../../js/storage/indexedDBManager.js';
import { MigrationManager } from '../../js/storage/migrationManager.js';
import { applyPreferencesToState, settingsManager } from '../../js/storage/settingsManager.js';

function makeFakePdfBytes(payloadText, targetLen = 64) {
  const header = `%PDF-1.4\n% ${payloadText}\n`;
  const padded = header.padEnd(targetLen, '0');
  return new TextEncoder().encode(padded);
}

function makeFakePdfDoc(pagesSpec = {}) {
  const pageNums = Object.keys(pagesSpec).map(Number);
  return {
    numPages: Math.max(1, pageNums.length ? Math.max(...pageNums) : 1),
    async getPage(pageNum) {
      const spec = pagesSpec[pageNum] || {};
      return {
        getViewport({ scale = 1 }) {
          return { width: (spec.width || 600) * scale, height: (spec.height || 800) * scale };
        },
        async getTextContent() {
          return {
            items: spec.nativeText ? [{ str: spec.nativeText, transform: [1, 0, 0, 1, 10, 700] }] : []
          };
        },
        render() {
          return { promise: Promise.resolve() };
        },
        cleanup() {}
      };
    },
    async destroy() {}
  };
}

function installMinimalCanvasStub() {
  const origDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext() {
            return {
              fillStyle: '#ffffff',
              fillRect() {},
              getImageData(_x, _y, w, h) {
                return { data: new Uint8ClampedArray(Math.max(1, w * h) * 4) };
              },
              putImageData() {}
            };
          }
        };
      }
      return { style: {}, classList: { add() {}, remove() {} }, appendChild() {}, querySelector: () => null };
    }
  };
  return () => {
    globalThis.document = origDocument;
  };
}

test('SHA-256 PDF identity isolates same-name same-size PDFs and shares across renames', async () => {
  await indexedDBManager.clearStore(IDB_STORES.PDF_METADATA);
  await indexedDBManager.clearStore(IDB_STORES.READING_PROGRESS);
  await indexedDBManager.clearStore(IDB_STORES.BOOKMARKS);
  await indexedDBManager.clearStore(IDB_STORES.HIGHLIGHTS);
  await indexedDBManager.clearStore(IDB_STORES.NOTES);
  await indexedDBManager.clearStore(IDB_STORES.GLOSSARY_ENTRIES);

  const bytesA = makeFakePdfBytes('DOCUMENT_ALPHA_BOOK_CONTENT', 128);
  const bytesB = makeFakePdfBytes('DOCUMENT_BETA_DIFFERENT_CTX', 128);
  assert.equal(bytesA.byteLength, bytesB.byteLength);

  const hashA1 = await computePdfSha256(bytesA);
  const hashA2 = await computePdfSha256(bytesA);
  const hashB = await computePdfSha256(bytesB);

  assert.equal(hashA1.length, 64);
  assert.equal(hashA1, hashA2);
  assert.notEqual(hashA1, hashB);

  // Store state for doc A ("report.pdf") and doc B ("report.pdf" - identical name & byte size)
  await database.savePdfMetadata(hashA1, { documentId: hashA1, hashType: 'sha256', fileName: 'report.pdf', byteLength: bytesA.byteLength });
  await database.saveReadingProgress(hashA1, 9, 'report.pdf');
  await database.saveBookmark({ id: 'bm_a', documentId: hashA1, page: 9 });
  await database.saveHighlight({ id: 'hl_a', documentId: hashA1, text: 'alpha' });
  await database.saveNote({ id: 'nt_a', documentId: hashA1, body: 'note-alpha' });
  await database.saveGlossaryEntry({ id: 'gl_a', documentId: hashA1, sourceTerm: 'delta', targetTerm: 'বদ্বীপ', approved: true });

  await database.savePdfMetadata(hashB, { documentId: hashB, hashType: 'sha256', fileName: 'report.pdf', byteLength: bytesB.byteLength });

  // Opening doc B must NOT inherit doc A's progress, bookmarks, highlights, notes, or glossary
  assert.equal(await database.resolveLegacyReadingProgress(hashB, 'report.pdf', bytesB.byteLength), 1);
  assert.equal((await database.getBookmarks(hashB)).length, 0);
  assert.equal((await database.getHighlights(hashB)).length, 0);
  assert.equal((await database.getNotes(hashB)).length, 0);
  assert.equal((await database.getGlossaryEntries(hashB)).length, 0);

  // Reopening identical bytes under a renamed file ("report-renamed.pdf") shares doc A's progress & annotations
  assert.equal(await database.resolveLegacyReadingProgress(hashA1, 'report-renamed.pdf', bytesA.byteLength), 9);
  assert.equal((await database.getBookmarks(hashA1)).length, 1);
  assert.equal((await database.getHighlights(hashA1)).length, 1);
  assert.equal((await database.getNotes(hashA1)).length, 1);
});

test('migration preserves unambiguous legacy progress and quarantines filename collisions safely', async () => {
  await indexedDBManager.clearStore(IDB_STORES.PDF_METADATA);
  await indexedDBManager.clearStore(IDB_STORES.READING_PROGRESS);

  // Seed legacy conflicting metadata + filename-keyed progress
  await database.savePdfMetadata('old_hash_1', { documentId: 'old_hash_1', fileName: 'shared.pdf', byteLength: 500 });
  await database.savePdfMetadata('old_hash_2', { documentId: 'old_hash_2', fileName: 'shared.pdf', byteLength: 600 });

  const memMap = new Map([
    [V7_STORAGE_KEYS.PREFS, JSON.stringify({ sourceLanguage: 'en', targetLanguage: 'bn' })],
    [LEGACY_V6_STORAGE_KEYS.PROGRESS, JSON.stringify({ 'shared.pdf': 12, 'unique-old.pdf': 5 })]
  ]);
  const storage = {
    getItem: (k) => (memMap.has(k) ? memMap.get(k) : null),
    setItem: (k, v) => memMap.set(k, String(v)),
    removeItem: (k) => memMap.delete(k)
  };

  const migrator = new MigrationManager({ storage, idb: indexedDBManager });
  const res = await migrator.run();
  assert.equal(res.status, 'completed');

  // Colliding 'shared.pdf' must NEVER merge into a SHA-256 PDF
  const sharedHash = await computePdfSha256(makeFakePdfBytes('SHARED_1'));
  assert.equal(await database.resolveLegacyReadingProgress(sharedHash, 'shared.pdf', 500), 1);

  // Unambiguous 'unique-old.pdf' resolves ONCE for matching PDF, and won't leak into a second distinct PDF with the same name
  const uniqueHash1 = await computePdfSha256(makeFakePdfBytes('UNIQUE_LEGACY_DOC'));
  const uniqueHash2 = await computePdfSha256(makeFakePdfBytes('DIFFERENT_DOC_SAME_NAME'));
  assert.equal(await database.resolveLegacyReadingProgress(uniqueHash1, 'unique-old.pdf', 100), 5);
  assert.equal(await database.resolveLegacyReadingProgress(uniqueHash2, 'unique-old.pdf', 100), 1);
});

test('upload guardrails reject oversized, empty, non-PDF header, corrupt, and password PDFs cleanly', async () => {
  // 1. Oversized file rejected BEFORE full arrayBuffer read
  let fullReadAttempted = false;
  const oversizedFile = {
    name: 'huge.pdf',
    type: 'application/pdf',
    size: MAX_PDF_SIZE_BYTES + 1024,
    slice() {
      throw new Error('Should not slice after failing size guard');
    },
    async arrayBuffer() {
      fullReadAttempted = true;
      return new ArrayBuffer(0);
    }
  };
  await assert.rejects(() => validatePdfFile(oversizedFile), (err) => err.code === 'PDF_TOO_LARGE');
  assert.equal(fullReadAttempted, false);

  // 2. Fake .pdf missing %PDF- header rejected via slice before full read
  const fakeBytes = new TextEncoder().encode('<html>Not a PDF</html>');
  const fakePdfFile = {
    name: 'fake.pdf',
    type: 'application/pdf',
    size: fakeBytes.byteLength,
    slice(start, end) {
      return {
        async arrayBuffer() {
          return fakeBytes.slice(start, end).buffer;
        }
      };
    },
    async arrayBuffer() {
      fullReadAttempted = true;
      return fakeBytes.buffer;
    }
  };
  await assert.rejects(() => validatePdfFile(fakePdfFile), (err) => err.code === 'PDF_INVALID_HEADER');
  assert.equal(fullReadAttempted, false);

  // 3. Empty file rejected
  await assert.rejects(
    () => validatePdfFile({ name: 'empty.pdf', type: 'application/pdf', size: 0 }),
    (err) => err.code === 'PDF_EMPTY'
  );
  assert.throws(() => validatePdfBuffer(new Uint8Array(0)), (err) => err.code === 'PDF_EMPTY');

  // 4. Corrupt and password errors classified clearly
  const pwErr = classifyPdfError({ name: 'PasswordException', message: 'No password given' });
  assert.equal(pwErr.code, 'PDF_PASSWORD_PROTECTED');
  const corruptErr = classifyPdfError({ name: 'InvalidPDFException', message: 'Invalid PDF structure' });
  assert.equal(corruptErr.code, 'PDF_INVALID');

  // 5. PdfManager.loadFromFile fails safely for fake file
  const pm = new PdfManager();
  const loadedId = await pm.loadFromFile(fakePdfFile);
  assert.equal(loadedId, null);

  // 6. 50 MB soft warning & 150 MB (mobile/mid) vs 200 MB (high desktop) hard caps
  const pdfHead = new TextEncoder().encode('%PDF-1.7\n');
  const makeSizedFile = (sizeBytes) => ({
    name: 'large-book.pdf',
    type: 'application/pdf',
    size: sizeBytes,
    slice(start, end) {
      return {
        async arrayBuffer() {
          return pdfHead.slice(start, end).buffer;
        }
      };
    }
  });

  const eightyMbFile = makeSizedFile(80 * 1024 * 1024);
  let promptMsgSeen = '';
  const declined = await validatePdfFile(eightyMbFile, {
    deviceProfile: { tier: 'high', isMobile: false },
    onLargeFileConfirm: (msg) => {
      promptMsgSeen = msg;
      return false;
    }
  });
  assert.equal(promptMsgSeen, 'Large PDF — may be slow on low-memory devices. Continue?');
  assert.equal(declined.cancelled, true);

  const accepted = await validatePdfFile(eightyMbFile, {
    deviceProfile: { tier: 'mid', isMobile: true },
    onLargeFileConfirm: () => true
  });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.softWarningShown, true);

  const oneSixtyMbFile = makeSizedFile(160 * 1024 * 1024);
  await assert.rejects(
    () => validatePdfFile(oneSixtyMbFile, { deviceProfile: { tier: 'mid', isMobile: true } }),
    (err) => err.code === 'PDF_TOO_LARGE'
  );
  const desktopAllowed = await validatePdfFile(oneSixtyMbFile, {
    deviceProfile: { tier: 'high', isMobile: false },
    onLargeFileConfirm: () => true
  });
  assert.equal(desktopAllowed.ok, true);

  const twoOhFiveMbFile = makeSizedFile(205 * 1024 * 1024);
  await assert.rejects(
    () => validatePdfFile(twoOhFiveMbFile, { deviceProfile: { tier: 'high', isMobile: false } }),
    (err) => err.code === 'PDF_TOO_LARGE'
  );
});

test('multi-page Auto OCR resolves Arabic -> French -> English -> Bangla per page, unifies cache, and supports forceRetry & pause/resume/cancel', async () => {
  await indexedDBManager.clearStore(IDB_STORES.OCR_RESULTS);
  ocrCache.clearMemory();
  textExtractor.clear();

  const restoreDoc = installMinimalCanvasStub();
  const origRecognize = ocrWorkerWrapper.recognize.bind(ocrWorkerWrapper);

  const recognizedLangsByPage = {};
  let callCounter = 0;

  try {
    const state = stateManager.getState();
    state.documentId = await computePdfSha256(makeFakePdfBytes('MULTILINGUAL_SCANNED_DOC'));
    state.pdfName = 'multilingual-scan.pdf';
    state.totalPages = 5;
    state.currentPage = 2;
    state.sourceLanguage = 'auto';
    state.ocr.languageConfig = 'auto';
    state.ocrLanguage = 'auto';
    state.ocr.completedPages = new Set();
    state.ocr.pageMetadata = {};
    state.detectedDocLanguage = {
      language: 'mixed',
      isMixed: true,
      languagesPresent: ['ar', 'fr', 'en', 'bn'],
      perPage: {
        1: { language: 'mixed', languagesPresent: ['ar', 'en'] },
        2: { language: 'ar' },
        3: { language: 'fr' },
        4: { language: 'en' },
        5: { language: 'bn' }
      }
    };
    state.pdfDoc = makeFakePdfDoc({
      1: { nativeText: '' },
      2: { nativeText: '' },
      3: { nativeText: '' },
      4: { nativeText: '' },
      5: { nativeText: '' }
    });

    ocrWorkerWrapper.recognize = async (_canvas, langConfig) => {
      callCounter += 1;
      const activePage = stateManager.getState().ocr.activePage;
      recognizedLangsByPage[activePage] = langConfig;
      const sampleByLang = {
        'ara+eng': 'مرحبا بكم في المكتبة Welcome to library reading test.',
        ara: 'في هذه المكتبة القديمة توجد كتب نادرة ومهمة جدا للقراء.',
        fra: 'Dans cette bibliothèque ancienne il y a beaucoup de livres rares.',
        eng: callCounter > 5
          ? 'Re-scanned fresher English OCR text on retry with higher clarity.'
          : 'The monsoon rain fell steadily across the wide green river valley.',
        ben: 'এই প্রাচীন বাংলা গ্রন্থাগারে অনেক দুর্লভ বই সংরক্ষিত আছে।'
      };
      return {
        text: sampleByLang[langConfig] || 'Extracted scanned document text sample line.',
        usable: true,
        confidence: 92,
        uncertain: false,
        languageConfig: langConfig
      };
    };

    const mgr = new OcrManager();
    const attached = [];
    mgr.configureHandlers({
      extractNativePageTextFn: (p, opts) => textExtractor.extractPage(state.pdfDoc, state.documentId, p, opts),
      attachOverlayFn: (p, text) => attached.push({ p, text })
    });

    // Enqueue pages 1..5 in Auto mode
    await mgr.enqueue(2, { includeNeighbors: true }); // queues 2, 3, 1
    await mgr.enqueue(4, { includeNeighbors: true }); // queues 4, 5

    await new Promise((r) => setTimeout(r, 450));

    // Bug 1 verified: Each page resolved independently!
    assert.equal(recognizedLangsByPage[1], 'ara+eng');
    assert.equal(recognizedLangsByPage[2], 'ara');
    assert.equal(recognizedLangsByPage[3], 'fra');
    assert.equal(recognizedLangsByPage[4], 'eng');
    assert.equal(recognizedLangsByPage[5], 'ben');

    // Bug 2 verified: Unified cache hit via textExtractor with 'auto' AND resolved traineddata
    textExtractor.clear();
    const p3Auto = await textExtractor.extractPage(state.pdfDoc, state.documentId, 3, { ocrLangConfig: 'auto' });
    assert.equal(p3Auto.isUsable, true);
    assert.equal(p3Auto.source, 'ocr-cache');
    assert.ok(p3Auto.text.includes('bibliothèque'));

    // Bug 4 verified: forceRetry invalidates pageTextCache and updates text
    const prevP4 = await textExtractor.extractPage(state.pdfDoc, state.documentId, 4, { ocrLangConfig: 'eng' });
    assert.ok(prevP4.text.includes('monsoon'));

    await mgr.enqueue(4, { includeNeighbors: false, langOverride: 'eng', forceRetry: true });
    await new Promise((r) => setTimeout(r, 180));

    const freshP4 = await textExtractor.extractPage(state.pdfDoc, state.documentId, 4, { ocrLangConfig: 'eng' });
    assert.ok(freshP4.text.includes('Re-scanned fresher'));

    // Manual override to Hindi ('hin') and explicit unsupported language rejection
    await mgr.enqueue(4, { includeNeighbors: false, langOverride: 'hin', forceRetry: true });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(recognizedLangsByPage[4], 'hin');

    await mgr.enqueue(4, { includeNeighbors: false, langOverride: 'unsupported:ber', forceRetry: true });
    assert.equal(state.ocr.pageMetadata[4].status, 'unsupported');

    // Bug 5 verified: PdfRenderer preserves .ocrTextOverlay state on evictDistantCanvases & re-attach
    const fakeOverlayEl = { className: 'ocrTextOverlay', textContent: 'مرحبا بكم في المكتبة القديمة', dir: 'rtl' };
    const appended = [];
    const fakeWrapper = {
      _inner: '',
      classList: { add() {}, remove() {} },
      querySelector(sel) {
        if (sel === '.ocrTextOverlay') return fakeOverlayEl;
        if (sel === '.pdf-page-badge') return { className: 'pdf-page-badge', textContent: 'Page 2' };
        return null;
      },
      appendChild(el) {
        appended.push(el);
      },
      set innerHTML(v) {
        this._inner = v;
      }
    };
    const renderer = new PdfRenderer();
    renderer.containerEl = {
      querySelector(sel) {
        return sel.includes('"2"') ? fakeWrapper : null;
      }
    };
    state.totalPages = 15;
    state.deviceProfile.canvasWindowRadius = 2;
    renderer.renderedPages.add(2);
    renderer.attachOcrOverlay(2, 'مرحبا بكم في المكتبة القديمة');
    renderer.evictDistantCanvases(10, 2);
    assert.equal(renderer.renderedPages.has(2), false);
    assert.equal(renderer.ocrOverlays.get(2)?.dir, 'rtl');
    assert.ok(appended.includes(fakeOverlayEl));

    // Pause / Resume / Cancel controls
    state.ocr.completedPages.delete(3);
    mgr._queue.push({ pageNum: 3, langOverride: 'fra', forceRetry: true });
    state.ocr.running = true;
    state.ocr.paused = false;
    mgr.togglePause();
    assert.equal(state.ocr.paused, true);
    mgr.cancel(true);
    assert.equal(state.ocr.running, false);
    assert.equal(mgr._queue.length, 0);
  } finally {
    ocrWorkerWrapper.recognize = origRecognize;
    restoreDoc();
    stateManager.resetDocumentState();
  }
});

test('OCR language preference syncs across ocrLanguage and state.ocr.languageConfig on reload', async () => {
  const memMap = new Map();
  const origLocalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (memMap.has(k) ? memMap.get(k) : null),
    setItem: (k, v) => memMap.set(k, String(v)),
    removeItem: (k) => memMap.delete(k)
  };

  try {
    const state = stateManager.getState();
    state.ocrLanguage = 'ara';
    await settingsManager.save(state);
    assert.equal(state.ocr.languageConfig, 'ara');

    // Simulate fresh reload
    const freshState = stateManager.getState();
    freshState.ocrLanguage = 'auto';
    freshState.ocr.languageConfig = 'auto';
    const loaded = settingsManager.loadLocal();
    applyPreferencesToState(freshState, loaded);
    assert.equal(freshState.ocrLanguage, 'ara');
    assert.equal(freshState.ocr.languageConfig, 'ara');
  } finally {
    globalThis.localStorage = origLocalStorage;
  }
});
