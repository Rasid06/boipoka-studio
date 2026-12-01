import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
import { createApp } from '../../backend/server.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');
const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const VIEWPORTS = [320, 360, 390, 430, 768, 1024, 1366, 1440];

/**
 * Build a minimal valid PDF 1.4 buffer with optional text or an image XObject (scanned PDF).
 */
function buildMinimalPdf({ text = '', imageOnly = false, padToLength = 0 } = {}) {
  const objects = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  if (imageOnly) {
    objects.push(
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n'
    );
    // 2x2 grayscale pixels
    const pixelData = '\xFF\x00\x00\xFF';
    objects.push(
      `4 0 obj\n<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${pixelData.length} >>\nstream\n${pixelData}\nendstream\nendobj\n`
    );
    const content = 'q 200 0 0 120 50 40 cm /Im0 Do Q';
    objects.push(
      `5 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`
    );
  } else {
    const escaped = String(text || 'Hello BoiPoka v9').replace(/[()\\]/g, (ch) => `\\${ch}`);
    const stream = `BT /F1 14 Tf 40 150 Td (${escaped}) Tj ET`;
    objects.push(
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 240] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n'
    );
    objects.push(
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
    );
    objects.push(
      `5 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  }

  const header = '%PDF-1.4\n';
  let body = '';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(header + body, 'latin1'));
    body += obj;
  }

  let xrefStart = Buffer.byteLength(header + body, 'latin1');
  if (padToLength > 0) {
    // Compute trailer length without padding first to hit exact byte size safely using a PDF comment before xref
    const dryXref = buildXrefAndTrailer(objects.length + 1, offsets, xrefStart);
    const currentTotal = Buffer.byteLength(header + body + dryXref, 'latin1');
    const diff = padToLength - currentTotal;
    if (diff > 2) {
      const comment = `% ${'P'.repeat(diff - 3)}\n`;
      body += comment;
      xrefStart = Buffer.byteLength(header + body, 'latin1');
    }
  }

  const fullPdf = header + body + buildXrefAndTrailer(objects.length + 1, offsets, xrefStart);
  return Buffer.from(fullPdf, 'latin1');
}

function buildXrefAndTrailer(size, offsets, xrefStart) {
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let i = 1; i < size; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  return `${xref}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function startTestServer() {
  const buildMockPayload = (userPrompt = '') => {
    if (/Detect/i.test(userPrompt)) {
      return { language: 'en', confidence: 0.96 };
    }
    return {
      title: 'পৃষ্ঠা অনুবাদ',
      paragraphs: ['বইপোকা পরীক্ষামূলক অনুবাদ — এটি একটি যাচাইকৃত বাংলা অনুবাদ।'],
      bangla: 'বইপোকা পরীক্ষামূলক অনুবাদ',
      phonetic: '/tɛst/',
      partOfSpeech: 'noun',
      englishDefinition: 'Mocked translation output for E2E verification.',
      nuanceNote: 'Mocked Book-Grade AI response.',
      translatedText: 'বইপোকা পরীক্ষামূলক অনুবাদ — এটি একটি যাচাইকৃত বাংলা অনুবাদ।',
      summary: '• মূল বিষয়: এটি একটি পরীক্ষামূলক বাংলা সারাংশ।',
      scores: { accuracy: 92, completeness: 90, terminology: 91, fluency: 93, naturalness: 92 }
    };
  };

  const { app } = createApp({
    env: {
      NODE_ENV: 'production',
      GEMINI_API_KEY: 'test-key-e2e-mocked',
      DEFAULT_AI_MODEL: 'gemini-3.5-flash-lite'
    },
    providerEntry: {
      name: 'gemini',
      service: {
        isConfigured: () => true,
        defaultModel: 'gemini-3.5-flash-lite',
        allowedModels: ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash', 'gemini-2.5-flash'],
        async generate({ userPrompt }) {
          const data = buildMockPayload(userPrompt);
          return {
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
            latencyMs: 12,
            text: JSON.stringify(data),
            data,
            estimatedOutputTokens: 80
          };
        }
      }
    }
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test('Phase 4 Browser QA: zero-CDN local assets, 8 viewports, RTL, focus, and PDF workflow smoke suite', {
  timeout: 120000
}, async (t) => {
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'dist', 'index.html')), 'dist/index.html must exist before E2E tests');
  assert.ok(fs.existsSync(EDGE_PATH), `Microsoft Edge binary not found at ${EDGE_PATH}`);

  // Confirm production dist has no .map sourcemaps and no CDN tags
  const distFiles = fs.readdirSync(path.join(ROOT_DIR, 'dist', 'assets'));
  assert.equal(distFiles.some((f) => f.endsWith('.map')), false, 'Production dist must contain no .map sourcemaps');
  const distHtml = fs.readFileSync(path.join(ROOT_DIR, 'dist', 'index.html'), 'utf8');
  assert.doesNotMatch(distHtml, /cdn\.tailwindcss|cdnjs|unpkg\.com|fonts\.googleapis/);

  const { server, baseUrl } = await startTestServer();
  const browser = await chromium.launch({
    executablePath: EDGE_PATH,
    headless: true,
    args: ['--disable-gpu', '--no-sandbox']
  });

  try {
    await t.test('1. Local asset serving, zero 404s, zero external critical CDNs, zero console errors', async () => {
      const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
      const page = await context.newPage();
      const failedResponses = [];
      const consoleErrors = [];
      const pageErrors = [];
      const externalRequests = [];

      page.on('response', (res) => {
        if (res.status() >= 400) failedResponses.push(`${res.status()} ${res.url()}`);
      });
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('request', (req) => {
        const url = req.url();
        if (url.startsWith('http') && !url.startsWith(baseUrl)) {
          externalRequests.push(url);
        }
      });

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__BOIPOKA_BOOTED__ === true);

      // Explicitly probe favicon & local PDF.js/Tesseract vendor assets
      for (const rel of [
        '/assets/icons/boipoka-logo.svg',
        '/vendor/pdfjs/pdf.worker.min.js',
        '/vendor/tesseract/worker.min.js',
        '/vendor/tesseract/tesseract-core-simd-lstm.wasm.js',
        '/api/health'
      ]) {
        const resp = await page.request.get(`${baseUrl}${rel}`);
        assert.equal(resp.status(), 200, `Expected 200 OK for ${rel}, got ${resp.status()}`);
      }

      assert.deepEqual(failedResponses, [], `Unexpected HTTP errors: ${failedResponses.join(', ')}`);
      assert.deepEqual(externalRequests, [], `Unexpected external requests: ${externalRequests.join(', ')}`);
      assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join('; ')}`);
      assert.deepEqual(pageErrors, [], `Page errors: ${pageErrors.join('; ')}`);

      await context.close();
    });

    await t.test('2. Responsive zero horizontal overflow, keyboard focus & RTL checks across 8 viewports', async () => {
      for (const width of VIEWPORTS) {
        const context = await browser.newContext({ viewport: { width, height: 820 } });
        const page = await context.newPage();
        await page.goto(baseUrl, { waitUntil: 'networkidle' });
        await page.waitForFunction(() => window.__BOIPOKA_BOOTED__ === true);

        const metrics = await page.evaluate(() => {
          const btns = Array.from(document.querySelectorAll('header button, header label')).filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          });
          let overlapped = false;
          for (let i = 0; i < btns.length; i++) {
            for (let j = i + 1; j < btns.length; j++) {
              const a = btns[i].getBoundingClientRect();
              const b = btns[j].getBoundingClientRect();
              if (a.left < b.right - 2 && a.right > b.left + 2 && a.top < b.bottom - 2 && a.bottom > b.top + 2) {
                overlapped = true;
              }
            }
          }
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            headerHeight: document.querySelector('header')?.getBoundingClientRect().height || 0,
            overlapped
          };
        });

        assert.ok(
          metrics.scrollWidth <= metrics.innerWidth,
          `Horizontal overflow at ${width}px: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`
        );
        const maxHdr = width < 640 ? 96 : 60;
        assert.ok(metrics.headerHeight >= 48 && metrics.headerHeight <= maxHdr, `Header height at ${width}px (got ${metrics.headerHeight}px)`);
        assert.equal(metrics.overlapped, false, `Header interactive buttons must not overlap at ${width}px`);

        // Open Language & OCR Portal and assert it never clips
        await page.locator('#langSummaryPillBtn').focus();
        const pillFocused = await page.evaluate(() => document.activeElement?.id === 'langSummaryPillBtn');
        assert.equal(pillFocused, true, `langSummaryPillBtn should accept focus at ${width}px`);

        await page.click('#langSummaryPillBtn');
        await page.waitForSelector('#langPortalPopover:not(.hidden)');
        const portalRect = await page.evaluate(() => {
          const r = document.getElementById('langPortalPopover').getBoundingClientRect();
          return { left: r.left, right: r.right, innerWidth: window.innerWidth };
        });
        assert.ok(
          portalRect.left >= 0 && portalRect.right <= portalRect.innerWidth + 1,
          `Language portal clipped at ${width}px: [${portalRect.left}, ${portalRect.right}] vs ${portalRect.innerWidth}`
        );

        await page.locator('#targetLangComboBtn').focus();
        const isFocused = await page.evaluate(() => document.activeElement?.id === 'targetLangComboBtn');
        assert.equal(isFocused, true, `targetLangComboBtn should accept focus at ${width}px`);

        await page.click('#targetLangComboBtn');
        await page.waitForSelector('#targetLangPopover:not(.hidden)');
        await page.fill('#targetLangSearchInput', 'Arabic');
        const arabicOption = page.locator('#targetLangListbox [data-lang-code="ar"]');
        await arabicOption.click();

        const selectedTarget = await page.locator('#targetLangSelect').inputValue();
        assert.equal(selectedTarget, 'ar', `Arabic target selectable at ${width}px`);

        // Verify capability restriction notice when Berber / Tamazight (ber) selected as source
        await page.click('#sourceLangComboBtn');
        await page.waitForSelector('#sourceLangPopover:not(.hidden)');
        await page.fill('#sourceLangSearchInput', 'Berber');
        await page.locator('#sourceLangListbox [data-lang-code="ber"]').click();
        await page.waitForFunction(() => {
          const el = document.getElementById('langCapabilityNotice');
          return Boolean(el && !el.classList.contains('hidden') && el.textContent.trim().length > 0);
        }, { timeout: 5000 });

        // Reset source back to auto and close portal
        await page.click('#sourceLangComboBtn');
        await page.fill('#sourceLangSearchInput', '');
        await page.locator('#sourceLangListbox [data-lang-code="auto"]').click();
        await page.click('#closeLangPortalBtn');

        await context.close();
      }

      // Dedicated RTL, floating bottom glass pill, & mobile overlay clipping check at 390px
      const rtlContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const rtlPage = await rtlContext.newPage();
      await rtlPage.goto(baseUrl, { waitUntil: 'networkidle' });
      await rtlPage.waitForFunction(() => window.__BOIPOKA_BOOTED__ === true);

      await rtlPage.click('#langSummaryPillBtn');
      await rtlPage.waitForSelector('#langPortalPopover:not(.hidden)');
      await rtlPage.click('#targetLangComboBtn');
      await rtlPage.fill('#targetLangSearchInput', 'Arabic');
      await rtlPage.locator('#targetLangListbox [data-lang-code="ar"]').click();
      await rtlPage.click('#closeLangPortalBtn');

      await rtlPage.click('#loadSampleBtn');
      await rtlPage.waitForSelector('.pdf-page-wrapper[data-page-number="1"] canvas', { timeout: 15000 });

      const mobileRenderDensity = await rtlPage.evaluate(() => {
        const c = document.querySelector('.pdf-page-wrapper[data-page-number="1"] canvas');
        const cssW = parseFloat(c?.style.width || '0') || c?.getBoundingClientRect().width || 1;
        return (c?.width || 0) / cssW;
      });
      assert.ok(
        mobileRenderDensity >= 2.0,
        `Mobile PDF canvas backing density should be >= 2.0x to avoid blur (got ${mobileRenderDensity.toFixed(2)}x)`
      );

      const bottomPillBounds = await rtlPage.evaluate(() => {
        const el = document.getElementById('pdfSubToolbar');
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, innerWidth: window.innerWidth, hidden: el.classList.contains('hidden') };
      });
      assert.equal(bottomPillBounds.hidden, false, 'Floating bottom PDF pill must show when PDF loads');
      assert.ok(bottomPillBounds.left >= 0 && bottomPillBounds.right <= bottomPillBounds.innerWidth + 1, 'Floating bottom pill must fit 390px');

      // Open Studio drawer on mobile via Workspace Menu before typing long manual lookup (verifying 2-line clamp toggle)
      await rtlPage.click('#workspaceMenuBtn');
      await rtlPage.waitForSelector('#workspaceMenuPopover:not(.hidden)');
      await rtlPage.click('#toggleSidebarBtn');
      await rtlPage.waitForSelector('#manualSearchInput', { state: 'visible', timeout: 5000 });
      await rtlPage.fill(
        '#manualSearchInput',
        'A remarkably long literary sentence spanning multiple lines to confirm Active Selection two-line clamping and expand toggle behavior.'
      );
      await rtlPage.locator('#manualSearchForm button[type="submit"]').click();
      await rtlPage.waitForSelector('#sidebarLookupContent:not(.hidden)', { timeout: 10000 });
      await rtlPage.waitForSelector('#sbSelectionExpandBtn:not(.hidden)', { timeout: 5000 });
      await rtlPage.click('#sbSelectionExpandBtn');
      const expandLabel = await rtlPage.locator('#sbSelectionExpandBtn').textContent();
      assert.equal(expandLabel?.trim(), 'Show less', 'Expand toggle should switch to Show less');

      const rtlState = await rtlPage.evaluate(() => {
        const meanEl = document.getElementById('sbBanglaMeaning');
        return {
          dir: meanEl?.getAttribute('dir'),
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth
        };
      });
      assert.equal(rtlState.dir, 'rtl', 'Arabic target lookup output should apply dir="rtl"');
      assert.ok(rtlState.scrollWidth <= rtlState.innerWidth, 'RTL mobile view must have zero horizontal overflow');
      await rtlContext.close();
    });

    await t.test('3. PDF E2E smoke workflows: normal, mixed, scanned (OCR), corrupt, oversized & collision PDFs', async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      // Intercept any external tessdata fetch so OCR test stays offline/hermetic and verifies local worker assets
      await page.route('https://cdn.jsdelivr.net/**', async (route) => {
        await new Promise((r) => setTimeout(r, 1500));
        await route.abort();
      });

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__BOIPOKA_BOOTED__ === true);

      // A. Corrupted PDF upload -> clean error toast
      await page.locator('#emptyFileInput').setInputFiles({
        name: 'corrupted.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('NOT_A_VALID_PDF_CONTENT', 'utf8')
      });
      await page.waitForFunction(() => {
        const msg = document.getElementById('toastMessage')?.textContent || '';
        return msg.includes('valid PDF') || msg.includes('%PDF-');
      });

      // B. Oversized (>200 MB) PDF check without allocating 200 MB in memory
      const oversizeResult = await page.evaluate(async () => {
        const tiny = new File(['%PDF-1.4\n'], 'huge-book.pdf', { type: 'application/pdf' });
        Object.defineProperty(tiny, 'size', { value: 210 * 1024 * 1024 });
        const dt = new DataTransfer();
        // Verify direct handler / validatePdfFile behavior
        let captured = '';
        const input = document.getElementById('emptyFileInput');
        const obs = new MutationObserver(() => {
          const text = document.getElementById('toastMessage')?.textContent || '';
          if (text) captured = text;
        });
        obs.observe(document.getElementById('toastNotification'), { attributes: true, subtree: true, childList: true });
        Object.defineProperty(input, 'files', { value: [tiny], configurable: true });
        input.dispatchEvent(new Event('change'));
        await new Promise((r) => setTimeout(r, 250));
        obs.disconnect();
        delete input.files;
        return captured || document.getElementById('toastMessage')?.textContent || '';
      });
      assert.match(oversizeResult, /200 MB|150 MB|exceeds/i);

      // C. Normal text PDF upload + Page AI mocked translation + overlay bounds check
      const normalPdf = buildMinimalPdf({ text: 'BoiPoka Studio v9 normal English sentence for reading and translation.' });
      await page.locator('#emptyFileInput').setInputFiles({
        name: 'normal-v9.pdf',
        mimeType: 'application/pdf',
        buffer: normalPdf
      });
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="1"] canvas', { timeout: 15000 });

      await page.click('#subTranslatePageBtn');
      await page.waitForFunction(() => {
        const html = document.getElementById('pageAiOutputContainer')?.innerHTML || '';
        return html.includes('যাচাইকৃত বাংলা অনুবাদ');
      }, { timeout: 15000 });

      // D. Mixed-language PDF upload (Latin + accented French/German + numeric tokens)
      const mixedPdf = buildMinimalPdf({ text: 'Hello world! Bonjour Paris 2026 — Deutsch Strasse 42.' });
      await page.locator('#pdfFileInput').setInputFiles({
        name: 'mixed-v9.pdf',
        mimeType: 'application/pdf',
        buffer: mixedPdf
      });
      await page.waitForFunction(
        () => document.getElementById('docTitleLabel')?.textContent?.includes('mixed-v9.pdf'),
        { timeout: 15000 }
      );

      // E. Scanned (image-only) PDF upload -> triggers OCR strip cleanly & loads same-origin tesseract worker
      const tesseractAssetRequests = [];
      page.on('request', (req) => {
        if (req.url().includes('/vendor/tesseract/')) tesseractAssetRequests.push(req.url());
      });
      const scannedPdf = buildMinimalPdf({ imageOnly: true });
      await page.locator('#pdfFileInput').setInputFiles({
        name: 'scanned-page.pdf',
        mimeType: 'application/pdf',
        buffer: scannedPdf
      });
      await page.waitForFunction(
        () => document.getElementById('docTitleLabel')?.textContent?.includes('scanned-page.pdf'),
        { timeout: 15000 }
      );
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="1"] canvas', { timeout: 15000 });
      await page.click('#subOcrPageBtn');
      await page.waitForFunction(() => {
        const strip = document.getElementById('ocrStatusStrip');
        const box = strip?.getBoundingClientRect();
        return strip && !strip.classList.contains('hidden') && box && box.right <= window.innerWidth + 1;
      }, { timeout: 10000 });
      // F. Wait briefly for Tesseract lazy worker/core asset requests on the same origin
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && !tesseractAssetRequests.some((u) => u.includes('/vendor/tesseract/worker.min.js'))) {
        await page.waitForTimeout(100);
      }
      assert.ok(
        tesseractAssetRequests.some((u) => u.includes('/vendor/tesseract/worker.min.js')),
        `OCR run must load same-origin /vendor/tesseract/worker.min.js (seen: ${tesseractAssetRequests.join(', ')})`
      );

      // F. Same-name, same-size collision PDFs -> isolated SHA-256 records in real IndexedDB
      const rawA = buildMinimalPdf({ text: 'Collision Document Alpha Content 111' });
      const rawBShort = buildMinimalPdf({ text: 'Collision Doc Beta 222' });
      const targetLen = Math.max(rawA.length, rawBShort.length) + 12;
      const pdfA = buildMinimalPdf({ text: 'Collision Document Alpha Content 111', padToLength: targetLen });
      const pdfB = buildMinimalPdf({ text: 'Collision Doc Beta 222', padToLength: targetLen });
      assert.equal(pdfA.length, pdfB.length, 'Collision fixture PDFs must have exact same byte length');
      const expectedHashA = sha256Hex(pdfA);
      const expectedHashB = sha256Hex(pdfB);
      assert.notEqual(expectedHashA, expectedHashB);

      await page.locator('#pdfFileInput').setInputFiles({
        name: 'shared-name.pdf',
        mimeType: 'application/pdf',
        buffer: pdfA
      });
      await page.waitForFunction(() => document.getElementById('docTitleLabel')?.textContent?.includes('shared-name.pdf'));
      await page.waitForTimeout(300);

      await page.locator('#pdfFileInput').setInputFiles({
        name: 'shared-name.pdf',
        mimeType: 'application/pdf',
        buffer: pdfB
      });
      await page.waitForTimeout(400);

      const idbIds = await page.evaluate(async () => {
        const req = indexedDB.open('boipoka_studio_v8');
        return new Promise((resolve, reject) => {
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('pdfMetadata', 'readonly');
            const store = tx.objectStore('pdfMetadata');
            const getAll = store.getAll();
            getAll.onsuccess = () => {
              const rows = getAll.result || [];
              db.close();
              resolve(
                rows
                  .filter((r) => (r.value?.fileName || r.fileName || r.name) === 'shared-name.pdf')
                  .map((r) => r.key || r.value?.documentId || r.documentId)
              );
            };
          };
        });
      });

      assert.ok(idbIds.includes(expectedHashA), 'IndexedDB should keep SHA-256 record for first shared-name.pdf');
      assert.ok(idbIds.includes(expectedHashB), 'IndexedDB should keep distinct SHA-256 record for second shared-name.pdf');
      assert.deepEqual(pageErrors, [], `Unexpected page errors during smoke workflow: ${pageErrors.join('; ')}`);

      await context.close();
    });
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
