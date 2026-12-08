/**
 * BoiPoka Studio v13 — PDF Document Lifecycle, Sample Book Generator & Auto Language Detection
 */

import { jsPDF } from 'jspdf';
import {
  LANGUAGE_CODES,
  PDF_HARD_MAX_DESKTOP_MB,
  PDF_HARD_MAX_MOBILE_MB,
  PDF_SOFT_WARNING_BYTES,
  PDF_SOFT_WARNING_MB
} from '../config/constants.js';
import { AppError, ERROR_CATEGORIES, classifyPdfError, errorHandler } from '../core/errorHandler.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { detectTextLanguage, summarizeDocumentLanguages } from '../language/languageDetector.js';
import { ocrManager } from '../ocr/ocrManager.js';
import { database } from '../storage/database.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { perfMonitor } from '../utils/performance.js';
import { pageManager } from './pageManager.js';
import { pdfRenderer } from './pdfRenderer.js';
import { textExtractor } from './textExtractor.js';
import { MAX_CACHED_BOOK_BINARY_BYTES, bookStore } from '../library/bookStore.js';
import { readingStats } from '../library/readingStats.js';

const PDF_MAGIC_BYTES = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

export function hasPdfMagicHeader(bytesOrBuffer) {
  const bytes = bytesOrBuffer instanceof Uint8Array ? bytesOrBuffer : new Uint8Array(bytesOrBuffer);
  const limit = Math.min(bytes.byteLength, 1024);
  for (let i = 0; i <= limit - PDF_MAGIC_BYTES.length; i++) {
    let matched = true;
    for (let j = 0; j < PDF_MAGIC_BYTES.length; j++) {
      if (bytes[i + j] !== PDF_MAGIC_BYTES[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

/**
 * Compute stable content SHA-256 hex digest without duplicating the ArrayBuffer in memory.
 */
export async function computePdfSha256(bytesOrBuffer) {
  const view = bytesOrBuffer instanceof Uint8Array ? bytesOrBuffer : new Uint8Array(bytesOrBuffer);
  if (globalThis.crypto?.subtle?.digest) {
    const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', view);
    return Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  throw new AppError({
    category: ERROR_CATEGORIES.PDF_INVALID,
    code: 'WEBCRYPTO_UNAVAILABLE',
    message: 'Web Crypto SHA-256 digest API is required to identify PDF files.',
    userMessage: 'Your browser environment does not support SHA-256 hashing.'
  });
}

export function getPdfUploadLimits(deviceProfile = stateManager.getState().deviceProfile) {
  const isHighDesktop = deviceProfile?.tier === 'high' && !deviceProfile?.isMobile;
  const hardMaxMb = isHighDesktop ? PDF_HARD_MAX_DESKTOP_MB : PDF_HARD_MAX_MOBILE_MB;
  return {
    softWarnMb: PDF_SOFT_WARNING_MB,
    softWarnBytes: PDF_SOFT_WARNING_BYTES,
    hardMaxMb,
    hardMaxBytes: hardMaxMb * 1024 * 1024
  };
}

export function validatePdfBuffer(bytesOrBuffer, { maxBytes = null } = {}) {
  const hardMax = maxBytes ?? getPdfUploadLimits().hardMaxBytes;
  const bytes = bytesOrBuffer instanceof Uint8Array ? bytesOrBuffer : new Uint8Array(bytesOrBuffer || 0);
  if (!bytes || bytes.byteLength === 0) {
    throw new AppError({
      category: ERROR_CATEGORIES.PDF_INVALID,
      code: 'PDF_EMPTY',
      message: 'PDF file is empty (0 bytes).',
      userMessage: 'This file is empty (0 bytes) and cannot be opened.',
      fixHint: 'Choose a valid, non-empty .pdf file.',
      retryable: false
    });
  }
  if (bytes.byteLength > hardMax) {
    const limitMb = Math.round((hardMax / (1024 * 1024)) * 10) / 10;
    throw new AppError({
      category: ERROR_CATEGORIES.PDF_INVALID,
      code: 'PDF_TOO_LARGE',
      message: `PDF file exceeds maximum device limit of ${limitMb} MB.`,
      userMessage: `PDF exceeds the ${limitMb} MB hard size limit for this device.`,
      fixHint: `Compress or split the PDF below ${limitMb} MB and try again.`,
      retryable: false
    });
  }
  if (!hasPdfMagicHeader(bytes)) {
    throw new AppError({
      category: ERROR_CATEGORIES.PDF_INVALID,
      code: 'PDF_INVALID_HEADER',
      message: 'File is missing the %PDF- magic header signature.',
      userMessage: 'This file is not a valid PDF document (invalid %PDF- signature).',
      fixHint: 'Ensure the file is a genuine PDF and not renamed from another format.',
      retryable: false
    });
  }
  return bytes;
}

export async function validatePdfFile(file, options = {}) {
  if (!file) {
    throw new AppError({
      category: ERROR_CATEGORIES.PDF_INVALID,
      code: 'PDF_MISSING',
      message: 'No file selected.',
      userMessage: 'Please select a PDF file to open.',
      retryable: false
    });
  }

  const limits = getPdfUploadLimits(options.deviceProfile);
  const hardMax = options.maxBytes ?? limits.hardMaxBytes;
  const softWarnBytes = options.softWarnBytes ?? limits.softWarnBytes;

  const size = Number(file.size ?? 0);
  if (size === 0) {
    throw new AppError({
      category: ERROR_CATEGORIES.PDF_INVALID,
      code: 'PDF_EMPTY',
      message: 'Selected PDF file is empty (0 bytes).',
      userMessage: 'This PDF file is empty (0 bytes) and cannot be opened.',
      fixHint: 'Choose a non-empty .pdf file.',
      retryable: false
    });
  }

  if (size > hardMax) {
    const limitMb = Math.round((hardMax / (1024 * 1024)) * 10) / 10;
    const fileMb = (size / (1024 * 1024)).toFixed(1);
    throw new AppError({
      category: ERROR_CATEGORIES.PDF_INVALID,
      code: 'PDF_TOO_LARGE',
      message: `PDF size (${fileMb} MB) exceeds maximum allowed (${limitMb} MB).`,
      userMessage: `This PDF (${fileMb} MB) exceeds the ${limitMb} MB hard upload limit for this device.`,
      fixHint: `Choose a PDF up to ${limitMb} MB.`,
      retryable: false
    });
  }

  const fileName = String(file.name || '');
  const mime = String(file.type || '').toLowerCase();
  const hasPdfExt = /\.pdf$/i.test(fileName);
  const mimeAllowed = !mime || mime === 'application/pdf' || mime === 'application/x-pdf' || mime === 'application/octet-stream';
  if (!mimeAllowed && !hasPdfExt) {
    throw new AppError({
      category: ERROR_CATEGORIES.PDF_INVALID,
      code: 'PDF_INVALID_MIME',
      message: `Unsupported file type "${mime || fileName}".`,
      userMessage: 'Only PDF documents (.pdf) are supported.',
      fixHint: `Select a .pdf file up to ${limits.hardMaxMb} MB.`,
      retryable: false
    });
  }

  // Inspect only the first 1024 bytes BEFORE allocating full file buffer
  const headerSlice = typeof file.slice === 'function' ? file.slice(0, Math.min(1024, size)) : file;
  const headerBuf = await headerSlice.arrayBuffer();
  if (!hasPdfMagicHeader(headerBuf)) {
    throw new AppError({
      category: ERROR_CATEGORIES.PDF_INVALID,
      code: 'PDF_INVALID_HEADER',
      message: 'File header does not start with %PDF- signature.',
      userMessage: 'This file is not a valid PDF (missing %PDF- header).',
      fixHint: 'Verify that the file is a real PDF document.',
      retryable: false
    });
  }

  // Soft confirmation warning above 50 MB
  if (size > softWarnBytes) {
    const promptMsg = 'Large PDF — may be slow on low-memory devices. Continue?';
    const confirmFn =
      typeof options.onLargeFileConfirm === 'function'
        ? options.onLargeFileConfirm
        : typeof globalThis.confirm === 'function'
          ? (msg) => globalThis.confirm(msg)
          : () => true;
    const accepted = await confirmFn(promptMsg, { sizeBytes: size, softWarnBytes, hardMax });
    if (!accepted) {
      return { ok: false, cancelled: true, softWarningShown: true };
    }
    return { ok: true, cancelled: false, softWarningShown: true };
  }

  return { ok: true, cancelled: false, softWarningShown: false };
}

let _cachedPdfJs = null;

export async function ensurePdfJsLoaded() {
  if (_cachedPdfJs) return _cachedPdfJs;
  if (typeof globalThis !== 'undefined' && globalThis.pdfjsLib?.getDocument) {
    _cachedPdfJs = globalThis.pdfjsLib;
    if (_cachedPdfJs.GlobalWorkerOptions) {
      _cachedPdfJs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
    }
    return _cachedPdfJs;
  }
  const mod = await import('pdfjs-dist/build/pdf.mjs');
  const lib = mod?.getDocument ? mod : mod?.default || mod;
  if (lib?.GlobalWorkerOptions) {
    lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.pdfjsLib = lib;
  }
  _cachedPdfJs = lib;
  return lib;
}

export function initPdfWorker() {
  if (typeof globalThis !== 'undefined' && globalThis.pdfjsLib?.GlobalWorkerOptions) {
    globalThis.pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
  } else if (typeof window !== 'undefined') {
    ensurePdfJsLoaded().catch(() => {});
  }
}

export function generateSampleLiteraryPdf() {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  if (typeof doc.setCreationDate === 'function') {
    doc.setCreationDate(new Date('2026-01-01T00:00:00Z'));
  }
  if (typeof doc.setFileId === 'function') {
    doc.setFileId('B010CA00000000000000000000000010');
  }
  const marginX = 56;
  const maxWidth = 483;

  // PAGE 1
  doc.setFont('times', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('BOIPOKA LITERARY SAMPLE EDITION  •  DEDICATION', marginX, 62);

  doc.setFont('times', 'normal');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  const dedicationLines = doc.splitTextToSize(
    'This book is dedicated to Haris and Farah, both the noor of my eyes, and to the women of Afghanistan.',
    420
  );
  doc.text(dedicationLines, 297, 290, { align: 'center', lineHeightFactor: 1.65 });

  doc.setDrawColor(203, 213, 225);
  doc.line(210, 355, 384, 355);

  doc.setFont('times', 'italic');
  doc.setFontSize(12);
  doc.setTextColor(71, 85, 105);
  const noteLines = doc.splitTextToSize(
    'Try highlighting the dedication above to compare Book-Grade AI literary Bengali against Instant mode. Scroll to Pages 2 and 3 for full chapters of "The Monsoon Over Padma" and "The Art of Deep Reading".',
    410
  );
  doc.text(noteLines, 297, 390, { align: 'center', lineHeightFactor: 1.6 });

  doc.setFont('times', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(148, 163, 184);
  doc.text('Page 1 of 3', 297, 780, { align: 'center' });

  // PAGE 2
  doc.addPage();
  doc.setFont('times', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('BOIPOKA LITERARY SAMPLE EDITION  •  CHAPTER ONE', marginX, 62);

  doc.setFont('times', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(15, 23, 42);
  doc.text('The Monsoon Over Padma', marginX, 96);

  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, 110, marginX + maxWidth, 110);

  doc.setFont('times', 'normal');
  doc.setFontSize(13);
  doc.setTextColor(30, 41, 59);

  const page2Paragraphs = [
    'By late afternoon, the sky above the wide river turned a brooding slate grey, a silent harbinger of the relentless monsoon. From the wooden veranda of the old ferry house, Arif watched the water swell and swallow the ephemeral sandbars that had glistened in the morning sun.',
    'There was a poignant melancholy in the shifting wind, yet it carried a quiet nostalgia that tethered him to his grandfather\'s stories. Whenever adversity struck the delta, the villagers did not merely lament their fate; instead, they met every storm with stoic fortitude and an unwavering resilience.',
    'At dusk, a lantern flickered along the embankment. An elderly boatman, known throughout the ghat for his taciturn nature and sagacious counsel, tied his timber boat with meticulous care. "The river takes what is fragile," he murmured with candid equanimity, "but it never erases what is intrinsic to the soil."',
    'Arif opened his weathered notebook, determined to chronicle the intricate rhythm of delta life before modernity rendered these coastal traditions obsolete. In the luminous hush between thunderclaps, he felt a sudden epiphany: memory itself is a sanctuary against transient time.'
  ];

  let y = 142;
  page2Paragraphs.forEach((p) => {
    const lines = doc.splitTextToSize(p, maxWidth);
    doc.text(lines, marginX, y, { lineHeightFactor: 1.55 });
    y += lines.length * 13 * 1.55 + 16;
  });

  doc.setFont('times', 'italic');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('Page 2 of 3  •  Highlight words like "harbinger", "ephemeral", "equanimity" or click "Translate Page".', marginX, 780);

  // PAGE 3
  doc.addPage();
  doc.setFont('times', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('BOIPOKA LITERARY SAMPLE EDITION  •  CHAPTER TWO', marginX, 62);

  doc.setFont('times', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(15, 23, 42);
  doc.text('The Art of Deep Reading in a Restless Age', marginX, 96);

  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, 110, marginX + maxWidth, 110);

  doc.setFont('times', 'normal');
  doc.setFontSize(13);
  doc.setTextColor(30, 41, 59);

  const page3Paragraphs = [
    'In an era where digital notifications are ubiquitous, sustained solitude with a single book has become a quiet act of rebellion. Skimming headlines creates an illusion of erudite awareness, yet genuine insight requires slow, deliberate contemplation.',
    'When we scrutinize an eloquent argument or linger over the subtle nuance of a metaphor, our minds cultivate empathy and pragmatic clarity. Complex ideas rarely yield their true value to hurried eyes; they demand patient curiosity and a willingness to wrestle with ambiguity.',
    'True literacy is not measured by the sheer speed at which one turns pages, nor by a superficial display of rhetoric. Rather, it is a compelling dialogue across centuries—a catalyst that transforms passive information into coherent wisdom and lasting personal integrity.',
    'To read deeply is to build an internal labyrinth of living ideas, where serendipity connects forgotten passages with present challenges, illuminating the horizon ahead with lucid purpose.'
  ];

  y = 142;
  page3Paragraphs.forEach((p) => {
    const lines = doc.splitTextToSize(p, maxWidth);
    doc.text(lines, marginX, y, { lineHeightFactor: 1.55 });
    y += lines.length * 13 * 1.55 + 16;
  });

  doc.setFont('times', 'italic');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('Page 3 of 3  •  Try "Summary" in the reader bar for Quick or Detailed single-page takeaways.', marginX, 780);

  return doc.output('arraybuffer');
}

export class PdfManager {
  async loadFromFile(file, options = {}) {
    const hardMax = options.maxBytes ?? getPdfUploadLimits(options.deviceProfile).hardMaxBytes;
    try {
      const check = await validatePdfFile(file, { ...options, maxBytes: hardMax });
      if (check?.cancelled) {
        eventBus.emit('toast', 'Cancelled loading large PDF.');
        return null;
      }
      if (check?.softWarningShown) {
        eventBus.emit('toast', { message: 'Large PDF — loading with single-buffer memory mode...', type: 'warning' });
      }
      const buffer = await file.arrayBuffer();
      return await this.loadFromArrayBuffer(buffer, file.name, { ...options, maxBytes: hardMax });
    } catch (err) {
      perfMonitor.recordError();
      const appErr = err instanceof AppError ? err : errorHandler.record(classifyPdfError(err), 'pdf:validate');
      if (err instanceof AppError) errorHandler.record(err, 'pdf:validate');
      eventBus.emit('pdf:error', appErr);
      eventBus.emit('toast', { message: appErr.userMessage, type: 'error' });
      return null;
    }
  }

  async loadFromArrayBuffer(arrayBuffer, fileName, options = {}) {
    const state = stateManager.getState();
    const openStartTs = performance.now();
    const maxBytes = options.maxBytes ?? getPdfUploadLimits(state.deviceProfile).hardMaxBytes;

    try {
      const bytes = validatePdfBuffer(arrayBuffer, { maxBytes });
      const byteLength = bytes.byteLength;
      const contentHash = await computePdfSha256(bytes);
      const binarySnapshot = byteLength <= MAX_CACHED_BOOK_BINARY_BYTES ? bytes.slice() : null;

      audioPlayer.stop();
      ocrManager.cancel(true);
      pdfRenderer.cancelAllTasks();
      pdfRenderer.clearOverlays();

      if (state.pdfDoc) {
        try {
          await state.pdfDoc.destroy();
        } catch {
          // Ignore
        }
        state.pdfDoc = null;
      }

      textExtractor.clear();
      state.activeFormat = 'PDF';
      state.epubBook = null;
      state.bookOutline = [];
      state.ui.showingLibrary = false;
      state.pdfName = fileName || 'Document.pdf';
      state.documentId = contentHash;
      state.ocr.completedPages = new Set();
      state.ocr.pageMetadata = {};
      state.lastPageAiRenderedPage = null;
      state.detectedDocLanguage = {
        language: LANGUAGE_CODES.UNKNOWN,
        confidence: 0,
        uncertain: true,
        isMixed: false,
        statusText: 'Detecting language...',
        perPage: {}
      };
      eventBus.emit('language:updated', state.detectedDocLanguage);

      const pdfjs = await ensurePdfJsLoaded();
      if (!pdfjs?.getDocument) {
        throw new Error('PDF.js library failed to initialize.');
      }

      const loadingTask = pdfjs.getDocument({ data: bytes });
      state.pdfDoc = await loadingTask.promise;
      state.totalPages = state.pdfDoc.numPages;

      const openMs = performance.now() - openStartTs;
      perfMonitor.recordPdfOpen(openMs);

      // Fit scale on narrower screens
      const firstPage = await state.pdfDoc.getPage(1);
      const unscaledViewport = firstPage.getViewport({ scale: 1 });
      if (typeof firstPage.cleanup === 'function') firstPage.cleanup();
      const viewportWidth = pdfRenderer.viewportEl?.clientWidth || window.innerWidth;
      if (viewportWidth < 900) {
        const pad = viewportWidth < 640 ? 16 : 48;
        const fitScale = Math.max(260, viewportWidth - pad) / unscaledViewport.width;
        state.scale = Math.max(0.35, Math.min(2.2, Math.round(fitScale * 100) / 100));
      }

      const savedPage = await database.resolveLegacyReadingProgress(state.documentId, state.pdfName, byteLength);
      const savedProgressRec = await database.getReadingProgressRecord(state.documentId);
      state.currentPage = Math.max(1, Math.min(state.totalPages, savedPage));
      if (savedProgressRec?.scale && Math.abs(savedProgressRec.scale - state.scale) >= 0.02) {
        state.scale = Math.max(0.35, Math.min(3.0, savedProgressRec.scale));
      }

      // Load document glossary & bookmarks keyed strictly by SHA-256 documentId
      const [glossary, bookmarks, highlights, notes] = await Promise.all([
        database.getGlossaryEntries(state.documentId),
        database.getBookmarks(state.documentId),
        database.getHighlights(state.documentId),
        database.getNotes(state.documentId)
      ]);
      state.glossaryEntries = glossary;
      state.bookmarks = bookmarks;
      state.highlights = highlights;
      state.notes = notes;

      const prevMeta = (await database.getPdfMetadata(state.documentId)) || {};
      await database.savePdfMetadata(state.documentId, {
        ...prevMeta,
        documentId: state.documentId,
        hashType: 'sha256',
        format: 'PDF',
        fileName: state.pdfName,
        totalPages: state.totalPages,
        byteLength,
        isSample: state.pdfName === 'BoiPoka_Literary_Sample_Book.pdf',
        lastOpenedAt: Date.now()
      });
      if (binarySnapshot) {
        bookStore.saveBookBinary(state.documentId, binarySnapshot, { fileName: state.pdfName, format: 'PDF' }).catch(() => {});
      }
      bookStore.hydrate().catch(() => {});
      readingStats.startReadingSession(state.documentId);
      readingStats.recordPageVisit(state.documentId, state.currentPage, state.totalPages);

      eventBus.emit('pdf:loaded', {
        fileName: state.pdfName,
        documentId: state.documentId,
        totalPages: state.totalPages,
        currentPage: state.currentPage,
        scale: state.scale,
        openMs: Math.round(openMs)
      });

      const resumePage = state.currentPage;
      if (resumePage > 1) {
        pdfRenderer.lockVisibleTracking(600);
      }
      await pdfRenderer.buildSkeletons();
      if (resumePage > 1) {
        pageManager.scrollToPage(resumePage, 'auto', { keepAudio: true });
        setTimeout(() => {
          if (stateManager.getState().pdfDoc) {
            pageManager.scrollToPage(resumePage, 'auto', { keepAudio: true });
          }
        }, 120);
        eventBus.emit('toast', `Resumed ${state.pdfName} at Page ${resumePage}`);
      } else {
        pageManager.onPageChanged(1);
        eventBus.emit('toast', `Loaded "${state.pdfName}" (${state.totalPages} pages • ${Math.round(openMs)}ms)`);
      }

      // Non-blocking PDF Table of Contents (Outline) extraction
      this.extractPdfOutline(state.pdfDoc).then((outline) => {
        if (stateManager.getState().documentId === state.documentId) {
          state.bookOutline = outline;
          eventBus.emit('outline:updated', outline);
        }
      }).catch(() => {});

      // Run non-blocking automatic language detection on representative sample pages
      this.detectDocumentLanguage().catch(() => {});
      return state.documentId;
    } catch (err) {
      perfMonitor.recordError();
      const appErr = err instanceof AppError ? err : classifyPdfError(err);
      errorHandler.record(appErr, 'pdf:load');
      eventBus.emit('pdf:error', appErr);
      eventBus.emit('toast', { message: appErr.userMessage, type: 'error' });
      return null;
    }
  }

  /**
   * Sample up to 4 pages (current, 1, middle, last) to detect document & page languages
   * without blocking initial rendering or OCRing usable pages unnecessarily.
   */
  async detectDocumentLanguage() {
    const state = stateManager.getState();
    if (!state.pdfDoc) return null;

    const sampleSet = new Set([1, state.currentPage]);
    if (state.totalPages >= 3) sampleSet.add(Math.ceil(state.totalPages / 2));
    if (state.totalPages >= 2) sampleSet.add(Math.min(state.totalPages, 3));

    const detections = [];
    let scannedCount = 0;

    for (const pageNum of sampleSet) {
      const extracted = await textExtractor.extractPage(state.pdfDoc, state.documentId || state.pdfName, pageNum);
      if (extracted.isUsable && extracted.detection) {
        detections.push({ pageNum, detection: extracted.detection });
      } else {
        scannedCount += 1;
      }
    }

    if (detections.length === 0 && scannedCount > 0) {
      const status = {
        language: LANGUAGE_CODES.UNKNOWN,
        confidence: 0,
        uncertain: true,
        isMixed: false,
        needsOcr: true,
        statusText: 'Scanned PDF — run OCR to detect language',
        perPage: {}
      };
      state.detectedDocLanguage = status;
      eventBus.emit('language:updated', status);
      return status;
    }

    const summary = summarizeDocumentLanguages(detections);
    state.detectedDocLanguage = summary;
    eventBus.emit('language:updated', summary);
    return summary;
  }

  async extractPdfOutline(pdfDoc) {
    if (!pdfDoc || typeof pdfDoc.getOutline !== 'function') return [];
    const raw = await pdfDoc.getOutline();
    if (!Array.isArray(raw) || raw.length === 0) return [];

    const out = [];
    const walk = async (items, depth = 0) => {
      for (const it of items) {
        let pageNum = 1;
        try {
          let dest = it.dest;
          if (typeof dest === 'string' && typeof pdfDoc.getDestination === 'function') {
            dest = await pdfDoc.getDestination(dest);
          }
          if (Array.isArray(dest) && dest[0] && typeof pdfDoc.getPageIndex === 'function') {
            const idx = await pdfDoc.getPageIndex(dest[0]);
            pageNum = Math.max(1, idx + 1);
          }
        } catch {
          pageNum = 1;
        }
        const title = String(it.title || '').trim() || `Section (Page ${pageNum})`;
        out.push({ title, pageNum, depth });
        if (Array.isArray(it.items) && it.items.length > 0 && depth < 3) {
          await walk(it.items, depth + 1);
        }
      }
    };
    await walk(raw, 0);
    return out;
  }
}

export const pdfManager = new PdfManager();
