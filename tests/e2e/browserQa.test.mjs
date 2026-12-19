import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
import { createApp } from '../../backend/server.js';
import { NeuralTtsService } from '../../backend/services/neuralTtsService.js';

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
    const escaped = String(text || 'Hello BoiPoka v13').replace(/[()\\]/g, (ch) => `\\${ch}`);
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

/**
 * Build a multi-page valid PDF 1.4 buffer (e.g. 255 pages) for canvas virtualization & scroll memory verification.
 */
function buildMultiPagePdf(pageCount = 255) {
  const kids = Array.from({ length: pageCount }, (_, i) => `${4 + i * 2} 0 R`).join(' ');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>\nendobj\n`,
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  ];
  for (let i = 1; i <= pageCount; i++) {
    const pageObjId = 4 + (i - 1) * 2;
    const contentObjId = pageObjId + 1;
    const stream = `BT /F1 14 Tf 40 700 Td (BoiPoka Virtualized Page ${i} of ${pageCount}) Tj ET`;
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  }
  const header = '%PDF-1.4\n';
  let body = '';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(header + body, 'latin1'));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(header + body, 'latin1');
  return Buffer.from(header + body + buildXrefAndTrailer(objects.length + 1, offsets, xrefStart), 'latin1');
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function startTestServer() {
  const buildMockPayload = (userPrompt = '', systemInstruction = '') => {
    if (/Detect/i.test(userPrompt)) {
      return { language: 'en', confidence: 0.96 };
    }
    if (systemInstruction.includes('Quality Control') && userPrompt.includes('বিষণ্ণ অথচ দূরন্ত আলো')) {
      return {
        hasGenuineError: true,
        needsHumanReview: false,
        uncertain: false,
        reviewedTranslation: 'স্বপ্নালু আলোর মাঝে নানা ছিলেন শান্ত।',
        contextNuance: 'এখানে "স্বপ্নালু আলো" এবং সম্মানসূচক "ছিলেন" ব্যবহৃত হয়েছে।',
        correctionType: 'error',
        notes: ['Refined draft phrasing and honorific register.'],
        subscores: { meaningAccuracy: 96, contextualAccuracy: 96, grammarFluency: 96, terminologyConsistency: 96, completeness: 96 }
      };
    }
    if (userPrompt.includes('wistful light') || userPrompt.includes('Jalil')) {
      return {
        translatedText: 'বিষণ্ণ অথচ দূরন্ত আলোর মাঝে নানা ছিল শান্ত।',
        nuanceNote: 'এখানে "বিষণ্ণ আলো" বলতে ম্লান আলো বোঝানো হয়েছে।'
      };
    }
    if (systemInstruction.includes('Exam & Quiz Coach')) {
      return {
        mcqs: [
          {
            question: 'What settled across the wide estuary of the Meghna at twilight?',
            options: ['A luminous hush', 'A violent blizzard', 'A desert sandstorm', 'An industrial fog'],
            correctIndex: 0,
            explanation: 'প্রথম অনুচ্ছেদে স্পষ্ট বলা হয়েছে যে মেঘনার মোহনায় গোধূলিতে এক দীপ্তিময় নিস্তব্ধতা নেমে এসেছিল।'
          },
          {
            question: 'What object did Nadia hold by the brass railing?',
            options: ['A telescope', 'An old leather notebook', 'A compass', 'A lantern'],
            correctIndex: 1,
            explanation: 'নাদিয়া পিতলের রেলিংয়ের পাশে একটি পুরোনো চামড়ার নোটবুক হাতে দাঁড়িয়ে ছিলেন।'
          }
        ],
        shortQa: [
          {
            question: 'নদীর স্রোত সম্পর্কে নাদিয়ার উপলব্ধি কী ছিল?',
            modelAnswer: 'সহনশীল নদীগুলো শতাব্দীর পর শতাব্দী ধরে অব্যক্ত স্মৃতি বহন করে চলে।'
          }
        ]
      };
    }
    if (systemInstruction.includes('Vision Reader')) {
      return {
        detectedLanguage: 'en',
        extractedText: 'Literature remains an enduring sanctuary against fleeting time.',
        translation: 'ক্ষণস্থায়ী সময়ের বিরুদ্ধে সাহিত্য চিরকালের এক নিরাপদ আশ্রয়স্থল।',
        notes: 'এখানে সাহিত্যকে সময়ের প্রবাহের বিপরীতে এক স্থায়ী আশ্রয় হিসেবে তুলনা করা হয়েছে।',
        vocabulary: [
          { word: 'sanctuary', meaning: 'আশ্রয়স্থল', pos: 'noun' },
          { word: 'fleeting', meaning: 'ক্ষণস্থায়ী', pos: 'adjective' }
        ]
      };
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

  const sampleMp3Frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(413)]);
  const neuralTtsService = new NeuralTtsService({
    synthesizeImpl: async () => sampleMp3Frame
  });

  const { app } = createApp({
    env: {
      NODE_ENV: 'production',
      GEMINI_API_KEY: 'test-key-e2e-mocked',
      DEFAULT_AI_MODEL: 'gemini-3.5-flash-lite'
    },
    neuralTtsService,
    providerEntry: {
      name: 'gemini',
      service: {
        isConfigured: () => true,
        defaultModel: 'gemini-3.5-flash-lite',
        allowedModels: ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash', 'gemini-2.5-flash'],
        async generate({ userPrompt, systemInstruction }) {
          const data = buildMockPayload(userPrompt, systemInstruction);
          return {
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
            latencyMs: 12,
            text: JSON.stringify(data),
            data,
            estimatedOutputTokens: 80
          };
        },
        async generateStream(opts, onDelta) {
          if (opts?.responseSchema) {
            const data = buildMockPayload(opts.userPrompt, opts.systemInstruction);
            const jsonText = JSON.stringify(data);
            onDelta?.(jsonText);
            return {
              provider: 'gemini',
              model: 'gemini-3.5-flash-lite',
              latencyMs: 10,
              text: jsonText,
              data,
              estimatedOutputTokens: 80
            };
          }
          const s1 = 'মেঘনা নদীর মোহনায় গোধূলির মৃদু আলো ছড়িয়ে পড়ল। ';
          const s2 = 'নাদিয়া পুরোনো নোটবুক হাতে নীরবে দাঁড়িয়ে রইল।';
          onDelta?.(s1);
          onDelta?.(s2);
          return {
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
            latencyMs: 10,
            text: s1 + s2,
            data: null,
            estimatedOutputTokens: 48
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
        const maxHdr = 60;
        assert.ok(metrics.headerHeight >= 48 && metrics.headerHeight <= maxHdr, `Header height at ${width}px (got ${metrics.headerHeight}px)`);
        assert.equal(metrics.overlapped, false, `Header interactive buttons must not overlap at ${width}px`);

        // Open Language & OCR Portal (desktop summary pill vs mobile workspace menu language trigger) and assert it never clips
        if (width >= 640) {
          await page.locator('#langSummaryPillBtn').focus();
          const pillFocused = await page.evaluate(() => document.activeElement?.id === 'langSummaryPillBtn');
          assert.equal(pillFocused, true, `langSummaryPillBtn should accept focus at ${width}px`);
          await page.click('#langSummaryPillBtn');
        } else {
          await page.click('#workspaceMenuBtn');
          await page.waitForSelector('#workspaceMenuPopover:not(.hidden)');
          await page.click('#mobileLangTriggerBtn');
        }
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

      await rtlPage.click('#workspaceMenuBtn');
      await rtlPage.waitForSelector('#workspaceMenuPopover:not(.hidden)');
      await rtlPage.click('#mobileLangTriggerBtn');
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
        const buttons = Array.from(el.querySelectorAll('button')).filter(
          (b) => b.offsetParent !== null && b.getClientRects().length > 0 && window.getComputedStyle(b).display !== 'none'
        );
        const clippedBtn = buttons.find((b) => {
          const br = b.getBoundingClientRect();
          return br.left < 0 || br.right > window.innerWidth + 1 || br.height < 40;
        });
        return {
          left: r.left,
          right: r.right,
          innerWidth: window.innerWidth,
          hidden: el.classList.contains('hidden'),
          clippedBtn: clippedBtn ? { id: clippedBtn.id, rect: clippedBtn.getBoundingClientRect() } : null
        };
      });
      assert.equal(bottomPillBounds.hidden, false, 'Floating capsule bottom PDF pill must show when PDF loads');
      assert.ok(bottomPillBounds.left >= 0 && bottomPillBounds.right <= bottomPillBounds.innerWidth + 1, 'Floating bottom pill must fit 390px');
      assert.equal(bottomPillBounds.clippedBtn, null, `No capsule buttons may clip or fall under 40px touch target at 390px: ${JSON.stringify(bottomPillBounds.clippedBtn)}`);

      // Verify mobile compact zoom popover opens & works cleanly
      await rtlPage.click('#mobileZoomPillBtn');
      await rtlPage.waitForSelector('#mobileZoomPopover:not(.hidden)');
      await rtlPage.click('#mobileZoomInBtn');
      await rtlPage.waitForTimeout(180);
      await rtlPage.mouse.click(10, 100);
      await rtlPage.waitForSelector('#mobileZoomPopover', { state: 'hidden', timeout: 5000 });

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
      const normalPdf = buildMinimalPdf({ text: 'BoiPoka Studio v13 normal English sentence for reading and translation.' });
      await page.locator('#emptyFileInput').setInputFiles({
        name: 'normal-v13.pdf',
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
        name: 'mixed-v13.pdf',
        mimeType: 'application/pdf',
        buffer: mixedPdf
      });
      await page.waitForFunction(
        () => document.getElementById('docTitleLabel')?.textContent?.includes('mixed-v13.pdf'),
        { timeout: 15000 }
      );

      // E. Scanned (image-only) PDF upload -> triggers OCR strip cleanly & loads same-origin tesseract worker
      const tesseractAssetRequests = [];
      const recordTesseractReq = (req) => {
        if (req.url().includes('/vendor/tesseract/')) tesseractAssetRequests.push(req.url());
      };
      context.on('request', recordTesseractReq);
      page.on('request', recordTesseractReq);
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

    await t.test('4. BoiPoka v13 checklist: desktop split-view mini-bar, single-row toolbar, QC sync, neutral-to-amber bookmark & reload persistence', async () => {
      const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      // Delay first /health response >2.6s to verify non-blocking "Waking up AI server..." banner
      let healthDelayedOnce = false;
      await page.route('**/health', async (route) => {
        if (!healthDelayedOnce) {
          healthDelayedOnce = true;
          await new Promise((r) => setTimeout(r, 2700));
        }
        await route.continue();
      });

      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => {
        const banner = document.getElementById('serverWakingBanner');
        return banner && !banner.classList.contains('hidden') && banner.textContent.includes('Waking up AI server');
      }, null, { timeout: 6000 });
      await page.waitForFunction(() => document.getElementById('serverWakingBanner')?.classList.contains('hidden'), null, { timeout: 10000 });

      // Load 2+ page Sample Book & advance to Page 2
      await page.click('#loadSampleBtn');
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="1"] canvas', { timeout: 15000 });
      await page.click('#nextPageBtn');
      await page.waitForFunction(() => document.getElementById('pageNumberInput')?.value === '2', null, { timeout: 10000 });

      // Verify bottom toolbar is single-row on desktop split-view
      const toolbarSingleRow = await page.evaluate(() => {
        const tb = document.getElementById('pdfSubToolbar');
        const tr = document.getElementById('subTranslatePageBtn').getBoundingClientRect();
        const su = document.getElementById('subSummarizePageBtn').getBoundingClientRect();
        return Math.abs(tr.top - su.top) < 8 && tb.getBoundingClientRect().height < 52;
      });
      assert.equal(toolbarSingleRow, true, 'Bottom PDF toolbar must remain a clean single row on desktop split-view');

      // Verify bookmark icon starts neutral gray when Saved (0)
      const beforeSaveState = await page.evaluate(() => {
        const btn = document.getElementById('sbSaveBtn');
        return {
          pressed: btn?.getAttribute('aria-pressed'),
          hasAmber: btn?.classList.contains('text-amber-400'),
          tabSaved: document.getElementById('tabSavedCount')?.textContent,
          tabCards: document.getElementById('tabCardsCount')?.textContent
        };
      });
      assert.equal(beforeSaveState.pressed, 'false');
      assert.equal(beforeSaveState.hasAmber, false, 'Bookmark icon must NOT be yellow when Saved (0)');
      assert.equal(beforeSaveState.tabSaved, '0');

      // Select simulated PDF text via selection:text dispatch on desktop split-view -> shows mini-bar, NOT giant floatingTooltip
      await page.evaluate(() => {
        const pageEl = document.querySelector('.pdf-page-wrapper[data-page-number="1"]');
        const r = pageEl.getBoundingClientRect();
        // Dispatch long passage with OCR artifacts and trigger QC wording change
        const input = document.getElementById('manualSearchInput');
        if (input) input.value = "Jali l’ s fa9ade stood in wistful light beside Grandfather, waiting patiently near the willow stream in Herat for hours.";
      });
      await page.locator('#manualSearchForm button[type="submit"]').click();
      await page.waitForSelector('#sidebarLookupContent:not(.hidden)', { timeout: 10000 });

      // Wait for post-QC update across Active View, Context Nuance & Recent Lookups
      await page.waitForFunction(() => {
        const b = document.getElementById('sbBanglaMeaning')?.textContent || '';
        const n = document.getElementById('sbNuanceText')?.textContent || '';
        const h = document.getElementById('recentHistoryList')?.textContent || '';
        return b.includes('স্বপ্নালু আলো') && n.includes('স্বপ্নালু আলো') && h.includes('স্বপ্নালু আলো');
      }, null, { timeout: 10000 });

      // Wait briefly for Page 2 smooth scroll to settle, then select real rendered PDF text via Playwright mouse drag
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="2"] .textLayer span', { timeout: 10000 });
      await page.waitForTimeout(350);
      const targetBox = await page.evaluate(() => {
        const spans = Array.from(document.querySelectorAll('.pdf-page-wrapper[data-page-number="2"] .textLayer span'))
          .filter((s) => (s.textContent || '').trim().length >= 8);
        const span = spans.find((s) => s.getBoundingClientRect().width >= 30) || spans[0];
        if (!span) return null;
        span.scrollIntoView({ behavior: 'instant', block: 'center' });
        const r = span.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height, text: span.textContent };
      });
      await page.waitForTimeout(180);
      assert.ok(targetBox && targetBox.width > 10, `Expected selectable Page 2 span with width > 10, got ${JSON.stringify(targetBox)}`);

      await page.mouse.move(targetBox.x + 2, targetBox.y + targetBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(targetBox.x + Math.min(targetBox.width - 2, 120), targetBox.y + targetBox.height / 2, { steps: 6 });
      await page.mouse.up();

      try {
        await page.waitForFunction(() => {
          const mini = document.getElementById('selectionMiniBar');
          const tt = document.getElementById('floatingTooltip');
          return mini && !mini.classList.contains('hidden') && tt && tt.classList.contains('hidden');
        }, null, { timeout: 8000 });
      } catch (waitErr) {
        const diag = await page.evaluate(() => ({
          selText: window.getSelection()?.toString() || '',
          miniClass: document.getElementById('selectionMiniBar')?.className || '',
          ttClass: document.getElementById('floatingTooltip')?.className || '',
          sbWord: document.getElementById('sbWordTitle')?.textContent || '',
          sbHidden: document.getElementById('vocabSidebar')?.className || ''
        }));
        throw new Error(`${waitErr.message} | diag=${JSON.stringify(diag)}`);
      }

      // Save lookup -> bookmark turns amber, Saved (1) and Cards (1) update immediately
      await page.click('#sbSaveBtn');
      await page.waitForFunction(() => {
        const btn = document.getElementById('sbSaveBtn');
        return (
          btn?.getAttribute('aria-pressed') === 'true' &&
          btn?.classList.contains('text-amber-400') &&
          document.getElementById('tabSavedCount')?.textContent === '1' &&
          document.getElementById('tabCardsCount')?.textContent === '1'
        );
      }, null, { timeout: 5000 });

      // Reload page and confirm Saved (1), Cards (1), Recent Lookups, and Page 2 restore cleanly
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => document.getElementById('tabSavedCount')?.textContent === '1', null, { timeout: 10000 });
      const postReload = await page.evaluate(() => ({
        tabSaved: document.getElementById('tabSavedCount')?.textContent,
        tabCards: document.getElementById('tabCardsCount')?.textContent,
        historyText: document.getElementById('recentHistoryList')?.textContent || ''
      }));
      assert.equal(postReload.tabSaved, '1');
      assert.equal(postReload.tabCards, '1');
      assert.ok(postReload.historyText.includes('স্বপ্নালু আলো'), 'Recent Lookups must persist post-QC translation across reload');

      await page.click('#loadSampleBtn');
      await page.waitForFunction(() => document.getElementById('pageNumberInput')?.value === '2', null, { timeout: 15000 });

      // Verify Step 8 visual brand mark, inline SVG favicon, docked progress bar width, collapse/expand, & Tap ON/OFF
      const uiAudit = await page.evaluate(() => {
        const mark = document.getElementById('boipokaBrandMark');
        const favicon = document.querySelector('link[rel="icon"]')?.getAttribute('href') || '';
        const progressW = parseFloat(document.getElementById('readingProgressBar')?.style.width || '0');
        const containerPb = parseFloat(window.getComputedStyle(document.getElementById('pdfPagesContainer')).paddingBottom || '0');
        const tapBtn = document.getElementById('tapWordModeBtn');
        return {
          markW: mark?.getBoundingClientRect().width || 0,
          markH: mark?.getBoundingClientRect().height || 0,
          hasInlineSvgFavicon: favicon.startsWith('data:image/svg+xml'),
          progressW,
          containerPb,
          tapPressed: tapBtn?.getAttribute('aria-pressed')
        };
      });
      assert.equal(uiAudit.markW, 26);
      assert.equal(uiAudit.markH, 26);
      assert.equal(uiAudit.hasInlineSvgFavicon, true);
      assert.ok(uiAudit.progressW > 50, `Progress bar width on page 2 of 3 should be >50% (got ${uiAudit.progressW}%)`);
      assert.ok(uiAudit.containerPb >= 120, `pdfPagesContainer padding-bottom must be >=120px (got ${uiAudit.containerPb}px)`);

      // Toggle Tap ON <-> OFF and verify unmistakable glowing emerald vs muted dark active states
      const nextPressed = uiAudit.tapPressed === 'true' ? 'false' : 'true';
      await page.click('#tapWordModeBtn');
      const afterFirstToggle = await page.getAttribute('#tapWordModeBtn', 'aria-pressed');
      assert.equal(afterFirstToggle, nextPressed);
      const firstToggleClass = await page.getAttribute('#tapWordModeBtn', 'class');
      assert.equal(firstToggleClass?.includes('bg-[#10B981]'), nextPressed === 'true');
      await page.click('#tapWordModeBtn');
      const afterSecondToggle = await page.getAttribute('#tapWordModeBtn', 'aria-pressed');
      assert.equal(afterSecondToggle, uiAudit.tapPressed);

      // Collapse capsule toolbar into ▲ Tools pill and restore it cleanly
      await page.click('#collapseCapsuleBtn');
      await page.waitForSelector('#restoreCapsuleBtn:not(.hidden)', { timeout: 5000 });
      await page.click('#restoreCapsuleBtn');
      await page.waitForFunction(
        () => !document.getElementById('pdfSubToolbar')?.classList.contains('capsule-collapsed'),
        null,
        { timeout: 5000 }
      );

      // Verify PDF.js v6 TextLayer .endOfContent prevents drag-into-gap selection from jumping across the page
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="2"] .textLayer .endOfContent', {
        state: 'attached',
        timeout: 10000
      });
      await page.waitForTimeout(220);
      const dragSpan = await page.evaluate(() => {
        const tl = document.querySelector('.pdf-page-wrapper[data-page-number="2"] .textLayer');
        const spans = Array.from(tl?.querySelectorAll(':scope > span:not(.markedContent)') || []);
        const target = spans.find((s) => (s.textContent || '').includes('By late afternoon'));
        if (!target) return null;
        target.scrollIntoView({ behavior: 'auto', block: 'center' });
        const r = target.getBoundingClientRect();
        return { left: r.left, top: r.top, bottom: r.bottom, height: r.height };
      });
      assert.ok(dragSpan, 'Page 2 line span must exist for drag selection verification');
      await page.waitForTimeout(150);
      await page.mouse.move(dragSpan.left + 18, dragSpan.top + dragSpan.height / 2);
      await page.mouse.down();
      await page.mouse.move(dragSpan.left + 210, dragSpan.bottom + 3, { steps: 8 });
      const draggedText = await page.evaluate(() => window.getSelection()?.toString() || '');
      await page.mouse.up();
      assert.ok(draggedText.length > 5 && draggedText.length < 100, `Gap drag must stay on target line instead of jumping down page (got length=${draggedText.length})`);

      // Verify out-of-order PDF stream text items (italic/word-batch scattered streams) select cleanly without jumping paragraphs
      const outOfOrderPdf = (() => {
        const objects = [
          '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
          '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
          '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
          '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>\nendobj\n'
        ];
        const stream = [
          'BT /F1 12 Tf 72 700 Td (First) Tj 36 0 Td (line) Tj 28 0 Td (at) Tj 18 0 Td (top) Tj ET',
          'BT /F1 12 Tf 72 560 Td (Bottom) Tj 45 0 Td (paragraph) Tj 55 0 Td (scattered) Tj ET',
          'BT /F1 12 Tf 72 680 Td (Second) Tj 44 0 Td (line) Tj 28 0 Td (right) Tj 32 0 Td (below) Tj ET'
        ].join('\n');
        objects.push(`5 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
        let pdf = '%PDF-1.4\n';
        const offsets = [0];
        for (const o of objects) {
          offsets.push(Buffer.byteLength(pdf));
          pdf += o;
        }
        const xref = Buffer.byteLength(pdf);
        pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
        for (let i = 1; i <= objects.length; i++) {
          pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
        }
        pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
        return Buffer.from(pdf, 'utf8');
      })();

      await page.locator('#pdfFileInput').setInputFiles({
        name: 'out-of-order-stream.pdf',
        mimeType: 'application/pdf',
        buffer: outOfOrderPdf
      });
      await page.waitForFunction(
        () =>
          Array.from(document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .textLayer span')).some((s) =>
            (s.textContent || '').includes('First')
          ),
        null,
        { timeout: 10000 }
      );
      await page.waitForTimeout(120);
      const line1Boxes = await page.evaluate(() => {
        document.getElementById('selectionMiniBar')?.classList.add('hidden');
        const spans = Array.from(document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .textLayer span'));
        const f = spans.find((s) => (s.textContent || '').includes('First'));
        const t = spans.find((s) => (s.textContent || '').includes('top'));
        if (!f || !t) return null;
        f.scrollIntoView({ behavior: 'auto', block: 'center' });
        const fr = f.getBoundingClientRect();
        const tr = t.getBoundingClientRect();
        return { startX: fr.left + 2, endX: tr.right - 2, y: fr.top + fr.height / 2 };
      });
      assert.ok(line1Boxes, 'Out-of-order stream PDF line 1 spans must exist');
      await page.waitForTimeout(150);
      await page.evaluate(() => window.getSelection()?.removeAllRanges());
      await page.mouse.move(line1Boxes.startX, line1Boxes.y);
      await page.mouse.down();
      await page.mouse.move(line1Boxes.endX, line1Boxes.y, { steps: 10 });
      const orderedSel = await page.evaluate(() => window.getSelection()?.toString() || '');
      await page.mouse.up();
      assert.equal(orderedSel.includes('Bottom'), false, `Line 1 drag must never pull in out-of-order Bottom paragraph (got ${JSON.stringify(orderedSel)})`);
      assert.ok(orderedSel.includes('First') && orderedSel.includes('top'), `Expected clean Line 1 selection (got ${JSON.stringify(orderedSel)})`);

      // Verify split-kerning spans (<span>gr</span><span>abbed</span>) & word-gap spacing in dblclick and drag selection
      const splitPdf = (() => {
        const objects = [
          '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
          '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
          '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R /F2 6 0 R >> >> /Contents 5 0 R >>\nendobj\n',
          '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>\nendobj\n'
        ];
        const stream = [
          'BT /F1 12 Tf 72 700 Td (gr) Tj ET',
          'BT /F2 12 Tf 82 700 Td (abbed) Tj ET',
          'BT /F1 12 Tf 122 700 Td (eyes,) Tj ET',
          'BT /F1 12 Tf 148 700 Td (both) Tj ET',
          'BT /F1 12 Tf 72 680 Td (looked) Tj ET',
          'BT /F1 12 Tf 114 680 Td (so) Tj ET',
          'BT /F1 12 Tf 72 640 Td (Unselected trailing line.) Tj ET'
        ].join('\n');
        objects.push(`5 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
        objects.push('6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
        let pdf = '%PDF-1.4\n';
        const offsets = [0];
        for (const o of objects) {
          offsets.push(Buffer.byteLength(pdf));
          pdf += o;
        }
        const xref = Buffer.byteLength(pdf);
        pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
        for (let i = 1; i <= objects.length; i++) {
          pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
        }
        pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
        return Buffer.from(pdf, 'utf8');
      })();
      await page.locator('#pdfFileInput').setInputFiles({
        name: 'split-kerning.pdf',
        mimeType: 'application/pdf',
        buffer: splitPdf
      });
      await page.waitForFunction(
        () => {
          const titleOk = document.getElementById('docTitleLabel')?.textContent?.includes('split-kerning.pdf');
          const spans = Array.from(document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .textLayer span'));
          return Boolean(titleOk && spans.some((s) => (s.textContent || '').includes('abbed')));
        },
        null,
        { timeout: 12000 }
      );
      await page.waitForTimeout(150);
      const splitBoxes = await page.evaluate(() => {
        const wrapper = document.querySelector('.pdf-page-wrapper[data-page-number="1"]');
        const tl = wrapper?.querySelector('.textLayer');
        const c = wrapper?.querySelector('canvas');
        const spans = Array.from(tl?.querySelectorAll('span') || []);
        const abbed = spans.find((s) => (s.textContent || '').includes('abbed'));
        const gr = spans.find((s) => s.textContent === 'gr');
        const so = spans.find((s) => (s.textContent || '').includes('so'));
        if (!abbed || !gr || !so) return null;
        gr.scrollIntoView({ behavior: 'auto', block: 'center' });
        const ar = abbed.getBoundingClientRect();
        const grR = gr.getBoundingClientRect();
        const soR = so.getBoundingClientRect();
        return {
          tlW: tl.getBoundingClientRect().width,
          cW: c.getBoundingClientRect().width,
          dblX: ar.left + ar.width / 2,
          dblY: ar.top + ar.height / 2,
          dragStartX: grR.left + 2,
          dragStartY: grR.top + grR.height / 2,
          dragEndX: soR.right - 2,
          dragEndY: soR.top + soR.height / 2
        };
      });
      assert.ok(splitBoxes, 'Split-kerning spans must exist');
      assert.ok(Math.abs(splitBoxes.tlW - splitBoxes.cW) <= 1, `textLayer width (${splitBoxes.tlW}) must lock 1:1 with canvas (${splitBoxes.cW})`);
      await page.waitForTimeout(150);
      await page.mouse.dblclick(splitBoxes.dblX, splitBoxes.dblY);
      await page.waitForFunction(() => document.getElementById('sbWordTitle')?.textContent?.toLowerCase().includes('grabbed'), null, { timeout: 6000 });
      const dblWord = await page.evaluate(() => window.getSelection()?.toString() || '');
      assert.equal(dblWord.toLowerCase(), 'grabbed', `Double-clicking split span must expand to full word "grabbed" (got ${JSON.stringify(dblWord)})`);

      // Drag across word gaps & line break -> mini-bar Translate emits clean spaced text ("grabbed eyes, both looked so")
      await page.keyboard.press('Escape');
      await page.evaluate(() => {
        document.getElementById('selectionMiniBar')?.classList.add('hidden');
        window.getSelection()?.removeAllRanges();
      });
      await page.mouse.move(splitBoxes.dragStartX, splitBoxes.dragStartY);
      await page.mouse.down();
      await page.mouse.move(splitBoxes.dragEndX, splitBoxes.dragEndY, { steps: 10 });
      await page.mouse.up();
      await page.waitForSelector('#miniTranslateBtn', { state: 'visible', timeout: 6000 });
      await page.click('#miniTranslateBtn');
      await page.waitForFunction(
        () => {
          const t = document.getElementById('sbWordTitle')?.textContent || '';
          return t.includes('grabbed') && t.includes('eyes, both') && t.includes('looked so');
        },
        null,
        { timeout: 6000 }
      );

      // Verify synchronized .bp-selection-layer highlights cover BOTH selected lines & exclude the unselected 3rd line
      const highlightAudit = await page.evaluate(() => {
        const wrapper = document.querySelector('.pdf-page-wrapper[data-page-number="1"]');
        const rects = Array.from(wrapper?.querySelectorAll('.bp-selection-layer .bp-selection-rect') || []).map((el) =>
          el.getBoundingClientRect()
        );
        const spans = Array.from(wrapper?.querySelectorAll('.textLayer span') || []);
        const selectedTokens = ['gr', 'abbed', 'eyes,', 'both', 'looked', 'so'];
        const allSelectedCovered = selectedTokens.every((tok) => {
          const sp = spans.find((s) => (s.textContent || '').includes(tok));
          if (!sp) return false;
          const sr = sp.getBoundingClientRect();
          const cx = sr.left + sr.width / 2;
          const cy = sr.top + sr.height / 2;
          return rects.some((hr) => cx >= hr.left - 2 && cx <= hr.right + 2 && cy >= hr.top - 2 && cy <= hr.bottom + 2);
        });
        const unselectedSpan = spans.find((s) => (s.textContent || '').includes('Unselected trailing line'));
        const ur = unselectedSpan?.getBoundingClientRect();
        const unselectedCovered = ur
          ? rects.some((hr) => hr.right > ur.left + 2 && hr.left < ur.right - 2 && hr.bottom > ur.top + 2 && hr.top < ur.bottom - 2)
          : false;
        const activeTitle = document.getElementById('sbWordTitle')?.textContent || '';
        return {
          rectCount: rects.length,
          allSelectedCovered,
          unselectedCovered,
          unselectedInTitle: activeTitle.includes('Unselected')
        };
      });
      assert.ok(highlightAudit.rectCount >= 2, `Expected multi-line highlight rects >= 2 (got ${highlightAudit.rectCount})`);
      assert.equal(highlightAudit.allSelectedCovered, true, 'Every selected fragmented span must have visible green highlight');
      assert.equal(highlightAudit.unselectedCovered, false, 'Unselected trailing line must NOT be highlighted');
      assert.equal(highlightAudit.unselectedInTitle, false, 'Unselected trailing line must NOT enter ACTIVE SELECTION or translation');

      // Clearing selection clears highlight rects cleanly and invalid 1-char click does not trigger translation
      await page.mouse.click(splitBoxes.dragStartX - 15, splitBoxes.dragStartY);
      await page.waitForFunction(
        () => document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .bp-selection-rect').length === 0,
        null,
        { timeout: 5000 }
      );

      // Reverse drag (bottom-right of line 2 -> top-left of line 1) also draws >= 2 synchronized highlight rects
      await page.mouse.move(splitBoxes.dragEndX, splitBoxes.dragEndY);
      await page.mouse.down();
      await page.mouse.move(splitBoxes.dragStartX, splitBoxes.dragStartY, { steps: 8 });
      await page.mouse.up();
      await page.waitForFunction(
        () => document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .bp-selection-rect').length >= 2,
        null,
        { timeout: 5000 }
      );
      await page.mouse.click(splitBoxes.dragStartX - 15, splitBoxes.dragStartY);
      await page.waitForFunction(
        () => document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .bp-selection-rect').length === 0,
        null,
        { timeout: 5000 }
      );

      // Step 8 Large PDF Virtualization Test: 255-page PDF at 174% zoom keeps <=5 canvases in DOM memory
      const bigPdf = buildMultiPagePdf(255);
      await page.locator('#pdfFileInput').setInputFiles({
        name: 'long-book-255.pdf',
        mimeType: 'application/pdf',
        buffer: bigPdf
      });
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="255"]', { timeout: 15000 });
      await page.evaluate(() => {
        const input = document.getElementById('pageNumberInput');
        input.value = '175';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="175"] canvas', { timeout: 10000 });
      await page.waitForTimeout(300);

      const canvasAudit = await page.evaluate(() => ({
        activeCanvases: document.querySelectorAll('#pdfPagesContainer canvas').length,
        pageVal: document.getElementById('pageNumberInput')?.value,
        progressW: parseFloat(document.getElementById('readingProgressBar')?.style.width || '0')
      }));
      assert.ok(
        canvasAudit.activeCanvases <= 5,
        `Rapid jump in 255-page PDF must keep <=5 active canvases in DOM (got ${canvasAudit.activeCanvases})`
      );
      assert.equal(canvasAudit.pageVal, '175');
      assert.ok(canvasAudit.progressW > 65 && canvasAudit.progressW < 72, `Progress bar at 175/255 should be ~68.6% (got ${canvasAudit.progressW}%)`);

      assert.deepEqual(pageErrors, [], `Unexpected page errors in v13 E2E checklist: ${pageErrors.join('; ')}`);
      await context.close();
    });

    await t.test('5. Neural Bangla TTS: voice persistence, 0.94x default, preview, Page AI audio & offline fallback', async () => {
      const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      const ttsRequests = [];
      const ttsResponses = [];
      await page.route('**/api/tts', async (route, req) => {
        if (req.method() === 'POST') {
          try {
            ttsRequests.push(req.postDataJSON());
          } catch {
            ttsRequests.push({});
          }
        }
        await route.continue();
      });
      page.on('response', (res) => {
        if (res.url().endsWith('/api/tts') && res.request().method() === 'POST') {
          ttsResponses.push({ status: res.status(), cache: res.headers()['x-tts-cache'] });
        }
      });

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__BOIPOKA_BOOTED__ === true);

      // 1. Open Settings -> default voice bn-BD-NabanitaNeural & default speed 0.94 (Natural)
      await page.click('#desktopWorkspaceMenuBtn');
      await page.waitForSelector('#workspaceMenuPopover:not(.hidden)');
      await page.click('#openSettingsBtn');
      await page.waitForSelector('#settingsModal:not(.hidden)');

      const defaults = await page.evaluate(() => ({
        voice: document.getElementById('bnVoiceSelect')?.value,
        speed: document.getElementById('bnSpeedSelect')?.value
      }));
      assert.equal(defaults.voice, 'bn-BD-NabanitaNeural');
      assert.equal(defaults.speed, '0.94');

      // 2. Switch to Pradeep, click Preview, verify POST /api/tts rate=-6%, and verify persistence across reload
      await page.selectOption('#bnVoiceSelect', 'bn-BD-PradeepNeural');
      await page.click('#testBnAudioBtn');
      await page.waitForSelector('#bnAudioTestStatus:not(.hidden)', { timeout: 5000 });
      assert.ok(
        ttsRequests.some((r) => r.voice === 'bn-BD-PradeepNeural' && r.rate === '-6%' && r.text?.includes('বইপোকা')),
        `Preview should dispatch PradeepNeural at -6% rate (saw: ${JSON.stringify(ttsRequests)})`
      );

      await page.click('#saveSettingsBtn');
      await page.waitForSelector('#settingsModal', { state: 'hidden', timeout: 5000 });

      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__BOIPOKA_BOOTED__ === true);
      await page.click('#desktopWorkspaceMenuBtn');
      await page.click('#openSettingsBtn');
      const reloadedVoice = await page.locator('#bnVoiceSelect').inputValue();
      assert.equal(reloadedVoice, 'bn-BD-PradeepNeural', 'Selected Bengali neural voice must persist across page reload');
      await page.click('#closeSettingsBtn');

      // 3. Replay identical preview line -> backend serves X-TTS-Cache: HIT
      await page.click('#desktopWorkspaceMenuBtn');
      await page.click('#openSettingsBtn');
      await page.click('#testBnAudioBtn');
      await page.waitForTimeout(250);
      await page.click('#closeSettingsBtn');
      assert.ok(ttsResponses.some((r) => r.cache === 'HIT'), 'Identical replay must hit backend SHA-256 LRU cache');

      // 4. Load Sample Book, run Page AI translate, trigger audio, and flip page -> audio stops cleanly
      await page.click('#loadSampleBtn');
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="1"] canvas', { timeout: 15000 });
      await page.click('#subTranslatePageBtn');
      await page.waitForSelector('[data-page-ui-action="toggle-page-audio"]', { timeout: 15000 });
      await page.click('[data-page-ui-action="toggle-page-audio"]');
      await page.waitForTimeout(150);
      await page.click('#nextPageBtn');
      await page.waitForTimeout(100);
      const transportAfterPageFlip = await page.evaluate(
        () => document.querySelector('[data-audio-transport="page-translate"]')?.classList.contains('hidden') ?? true
      );
      assert.equal(transportAfterPageFlip, true, 'Flipping pages must cancel active Page AI audio');

      // 5. Simulate offline /api/tts -> 503 -> triggers graceful browser fallback toast without crashing
      await page.unroute('**/api/tts');
      await page.route('**/api/tts', async (route) => {
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, code: 'TTS_OFFLINE_OR_UNREACHABLE', error: 'Offline' })
        });
      });
      await page.click('[data-page-ui-action="toggle-page-audio"]');
      await page.waitForFunction(
        () => (document.getElementById('toastMessage')?.textContent || '').includes('Neural voice offline'),
        null,
        { timeout: 5000 }
      );

      assert.deepEqual(pageErrors, [], `Unexpected page errors in Neural TTS E2E test: ${pageErrors.join('; ')}`);
      await context.close();
    });

    await t.test('6. Mobile viewport multi-page PDF scroll & floating toolbar fit: no blank stuck pages', async () => {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      const pdf25 = buildMultiPagePdf(25);
      await page.locator('#emptyFileInput').setInputFiles({
        name: 'mobile-scroll-novel.pdf',
        mimeType: 'application/pdf',
        buffer: pdf25
      });

      await page.waitForSelector('.pdf-page-wrapper[data-page-number="1"] canvas', { timeout: 15000 });

      // Confirm body height fits viewport (100dvh, not overflowing) and bottom floating capsule stays fully visible
      const toolbarLayout = await page.evaluate(() => {
        const tb = document.getElementById('pdfSubToolbar');
        const r = tb?.getBoundingClientRect();
        return {
          bodyH: document.body.getBoundingClientRect().height,
          innerH: window.innerHeight,
          tbBottom: r?.bottom || 0,
          tbTop: r?.top || 0
        };
      });
      assert.ok(toolbarLayout.bodyH <= toolbarLayout.innerH + 1, `body height (${toolbarLayout.bodyH}) must fit window.innerHeight (${toolbarLayout.innerH})`);
      assert.ok(toolbarLayout.tbTop > 0 && toolbarLayout.tbBottom <= toolbarLayout.innerH + 1, `bottom toolbar must fit inside mobile screen (bottom=${toolbarLayout.tbBottom}, innerH=${toolbarLayout.innerH})`);

      // Rapidly scroll viewport down to Page 10 & Page 11 (simulating phone touch swipe across multiple pages)
      await page.evaluate(() => {
        const p10 = document.querySelector('.pdf-page-wrapper[data-page-number="10"]');
        const vp = document.getElementById('readerViewport');
        if (p10 && vp) {
          vp.scrollTop = p10.offsetTop - 24;
        }
      });

      await page.waitForSelector('.pdf-page-wrapper[data-page-number="10"] canvas', { timeout: 12000 });
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="11"] canvas', { timeout: 12000 });

      const scrollAudit = await page.evaluate(() => {
        const c10 = document.querySelector('.pdf-page-wrapper[data-page-number="10"] canvas');
        const c11 = document.querySelector('.pdf-page-wrapper[data-page-number="11"] canvas');
        const pageVal = parseInt(document.getElementById('pageNumberInput')?.value || '1', 10);
        return {
          c10Ok: Boolean(c10 && c10.width > 0 && c10.height > 0),
          c11Ok: Boolean(c11 && c11.width > 0 && c11.height > 0),
          pageVal
        };
      });
      assert.equal(scrollAudit.c10Ok, true, 'Page 10 canvas must render cleanly after mobile scroll');
      assert.equal(scrollAudit.c11Ok, true, 'Page 11 canvas must render cleanly after mobile scroll');
      assert.ok(scrollAudit.pageVal >= 9 && scrollAudit.pageVal <= 11, `Current page must sync after fast mobile scroll (got ${scrollAudit.pageVal})`);

      assert.deepEqual(pageErrors, [], `Unexpected page errors in mobile scroll E2E test: ${pageErrors.join('; ')}`);
      await context.close();
    });

    await t.test('7. Word selection regressions: desktop 1-click Tap mode, curly apostrophes, double-hyphen boundaries & mobile tap highlight persistence', async () => {
      const wordBugPdf = (() => {
        const objects = [
          '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
          '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
          '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R /F2 6 0 R >> >> /Contents 5 0 R >>\nendobj\n',
          '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>\nendobj\n'
        ];
        // \222 in WinAnsiEncoding is U+2019 right single quotation mark (curly apostrophe ’)
        const stream = [
          'BT /F1 14 Tf 72 720 Td (Mariam waited quietly inside the first paragraph.) Tj ET',
          'BT /F1 14 Tf 72 670 Td (gr) Tj ET',
          'BT /F2 14 Tf 83.4 670 Td (abbed) Tj ET',
          'BT /F1 14 Tf 132 670 Td (didn\\222t) Tj ET',
          'BT /F1 14 Tf 186 670 Td (harami--bastard--meant) Tj ET',
          'BT /F1 14 Tf 72 620 Td (Later Mariam understood the full sting of every word.) Tj ET'
        ].join('\n');
        objects.push(`5 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
        objects.push('6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
        let pdf = '%PDF-1.4\n';
        const offsets = [0];
        for (const o of objects) {
          offsets.push(Buffer.byteLength(pdf, 'latin1'));
          pdf += o;
        }
        const xref = Buffer.byteLength(pdf, 'latin1');
        pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
        for (let i = 1; i <= objects.length; i++) {
          pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
        }
        pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
        return Buffer.from(pdf, 'latin1');
      })();

      // A. Desktop 1-click Tap word lookup, curly apostrophe, double-hyphen boundary, paragraph-anchored context & margin clear
      const desktopCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
      const page = await desktopCtx.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__BOIPOKA_BOOTED__ === true);
      await page.locator('#emptyFileInput').setInputFiles({
        name: 'word-selection-bugs.pdf',
        mimeType: 'application/pdf',
        buffer: wordBugPdf
      });
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="1"] .textLayer .endOfContent', {
        state: 'attached',
        timeout: 12000
      });
      await page.waitForTimeout(220);

      const coords = await page.evaluate(() => {
        const tl = document.querySelector('.pdf-page-wrapper[data-page-number="1"] .textLayer');
        const spans = Array.from(tl?.querySelectorAll('span') || []);
        const anchorSpan = spans.find((s) => (s.textContent || '').includes('abbed'));
        anchorSpan?.scrollIntoView({ behavior: 'instant', block: 'center' });
        const findCharBox = (predicate, subText) => {
          const sp = spans.find((s) => predicate(s.textContent || ''));
          if (!sp || !sp.firstChild) return null;
          const txt = sp.textContent || '';
          const idx = subText ? txt.indexOf(subText) : 0;
          const r = document.createRange();
          r.setStart(sp.firstChild, Math.max(0, idx));
          r.setEnd(sp.firstChild, Math.min(txt.length, Math.max(1, idx + (subText ? subText.length : txt.length))));
          const b = r.getBoundingClientRect();
          return { x: b.left + b.width / 2, y: b.top + b.height / 2, left: b.left };
        };
        return {
          abbed: findCharBox((t) => t.includes('abbed'), 'abbed'),
          didntTail: findCharBox((t) => /didn/i.test(t), 't'),
          bastard: findCharBox((t) => t.includes('bastard'), 'bastard'),
          secondMariam: findCharBox((t) => t.includes('Later Mariam'), 'Mariam'),
          grLeft: findCharBox((t) => t === 'gr', 'gr')
        };
      });
      assert.ok(coords.abbed && coords.didntTail && coords.bastard && coords.secondMariam && coords.grLeft);

      // Enable Tap Word Mode on non-touch desktop so 1-click word lookup is active
      if ((await page.getAttribute('#tapWordModeBtn', 'aria-pressed')) !== 'true') {
        await page.click('#tapWordModeBtn');
      }
      assert.equal(await page.getAttribute('#tapWordModeBtn', 'aria-pressed'), 'true');

      // 1) Single-clicking split-kerning "abbed" selects & highlights full "grabbed" and persists highlight
      await page.mouse.click(coords.abbed.x, coords.abbed.y);
      await page.waitForFunction(
        () => {
          const contentVisible = !document.getElementById('sidebarLookupContent')?.classList.contains('hidden');
          const title = (document.getElementById('sbWordTitle')?.textContent || '').trim().toLowerCase();
          return contentVisible && title === 'grabbed';
        },
        null,
        { timeout: 6000 }
      );
      await page.waitForTimeout(120);
      const afterSingleClick = await page.evaluate(() => ({
        rectCount: document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .bp-selection-rect').length,
        miniVisible: !document.getElementById('selectionMiniBar')?.classList.contains('hidden'),
        ctxText: document.getElementById('sbBookContextText')?.textContent || '',
        banglaText: (document.getElementById('sbBanglaMeaning')?.textContent || '').trim()
      }));
      assert.ok(afterSingleClick.rectCount >= 1, 'Single-click Tap highlight must persist without being wiped by mouseup/selectionchange');
      assert.equal(afterSingleClick.miniVisible, true, 'Desktop split-view mini-bar must appear on single-click word tap');
      assert.ok(afterSingleClick.banglaText.length > 0, 'Word translation meaning must be non-empty');
      assert.ok(afterSingleClick.ctxText.toLowerCase().includes('grabbed'), `Context sentence must rejoin split-kerning spans (got ${JSON.stringify(afterSingleClick.ctxText)})`);

      // 2) Single-clicking curly-apostrophe "didn’t" on trailing 't extracts full "didn't"
      await page.mouse.click(coords.didntTail.x, coords.didntTail.y);
      await page.waitForFunction(
        () => {
          const contentVisible = !document.getElementById('sidebarLookupContent')?.classList.contains('hidden');
          return contentVisible && (document.getElementById('sbWordTitle')?.textContent || '').trim().toLowerCase() === "didn't";
        },
        null,
        { timeout: 6000 }
      );

      // 3) Single-clicking "bastard" inside "harami--bastard--meant" extracts strictly "bastard"
      await page.mouse.click(coords.bastard.x, coords.bastard.y);
      await page.waitForFunction(
        () => {
          const contentVisible = !document.getElementById('sidebarLookupContent')?.classList.contains('hidden');
          return contentVisible && (document.getElementById('sbWordTitle')?.textContent || '').trim().toLowerCase() === 'bastard';
        },
        null,
        { timeout: 6000 }
      );

      // 4) Single-clicking repeated word "Mariam" in paragraph 3 extracts paragraph 3's context sentence ("full sting"), not paragraph 1
      await page.mouse.click(coords.secondMariam.x, coords.secondMariam.y);
      await page.waitForFunction(
        () => {
          const contentVisible = !document.getElementById('sidebarLookupContent')?.classList.contains('hidden');
          const title = (document.getElementById('sbWordTitle')?.textContent || '').trim();
          const ctx = document.getElementById('sbBookContextText')?.textContent || '';
          return contentVisible && title === 'Mariam' && ctx.includes('full sting');
        },
        null,
        { timeout: 6000 }
      );

      // 5) Clicking empty margin clears highlight rects AND hides selectionMiniBar
      await page.mouse.click(coords.grLeft.left - 22, coords.abbed.y);
      await page.waitForFunction(
        () =>
          document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .bp-selection-rect').length === 0 &&
          document.getElementById('selectionMiniBar')?.classList.contains('hidden'),
        null,
        { timeout: 5000 }
      );

      // 6) Toggling Tap OFF disables single-click lookup while keeping double-click word lookup active
      await page.click('#tapWordModeBtn');
      assert.equal(await page.getAttribute('#tapWordModeBtn', 'aria-pressed'), 'false');
      await page.mouse.click(coords.abbed.x, coords.abbed.y);
      await page.waitForTimeout(120);
      const rectsWhenTapOff = await page.evaluate(
        () => document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .bp-selection-rect').length
      );
      assert.equal(rectsWhenTapOff, 0, 'Single-click must not highlight words when Tap mode is toggled OFF');
      await page.mouse.dblclick(coords.abbed.x, coords.abbed.y);
      await page.waitForFunction(
        () => (document.getElementById('sbWordTitle')?.textContent || '').trim().toLowerCase() === 'grabbed',
        null,
        { timeout: 6000 }
      );

      assert.deepEqual(pageErrors, [], `Unexpected desktop word-selection page errors: ${pageErrors.join('; ')}`);
      await desktopCtx.close();

      // B. Mobile Touchscreen 1-Tap word highlight & tooltip persistence across synthesized mouse/selectionchange events
      const mobileCtx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true
      });
      const mPage = await mobileCtx.newPage();
      const mErrors = [];
      mPage.on('pageerror', (err) => mErrors.push(err.message));

      await mPage.goto(baseUrl, { waitUntil: 'networkidle' });
      await mPage.waitForFunction(() => window.__BOIPOKA_BOOTED__ === true);
      await mPage.locator('#emptyFileInput').setInputFiles({
        name: 'word-selection-mobile.pdf',
        mimeType: 'application/pdf',
        buffer: wordBugPdf
      });
      await mPage.waitForSelector('.pdf-page-wrapper[data-page-number="1"] .textLayer .endOfContent', {
        state: 'attached',
        timeout: 12000
      });
      await mPage.waitForTimeout(220);

      const mCoords = await mPage.evaluate(() => {
        const tl = document.querySelector('.pdf-page-wrapper[data-page-number="1"] .textLayer');
        const spans = Array.from(tl?.querySelectorAll('span') || []);
        const abbed = spans.find((s) => (s.textContent || '').includes('abbed'));
        const gr = spans.find((s) => s.textContent === 'gr');
        if (!abbed || !gr) return null;
        abbed.scrollIntoView({ behavior: 'instant', block: 'center' });
        const ar = abbed.getBoundingClientRect();
        const grR = gr.getBoundingClientRect();
        return { tapX: ar.left + ar.width / 2, tapY: ar.top + ar.height / 2, marginX: Math.max(4, grR.left - 18) };
      });
      assert.ok(mCoords, 'Mobile textLayer spans must render for touch tap test');

      await mPage.touchscreen.tap(mCoords.tapX, mCoords.tapY);
      await mPage.waitForSelector('#floatingTooltip:not(.hidden)', { timeout: 8000 });
      await mPage.waitForTimeout(150);

      const mobileTapAudit = await mPage.evaluate(() => ({
        rectCount: document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .bp-selection-rect').length,
        ttWord: (document.getElementById('ttEnglishText')?.textContent || '').trim().toLowerCase(),
        ttVisible: !document.getElementById('floatingTooltip')?.classList.contains('hidden')
      }));
      assert.ok(mobileTapAudit.rectCount >= 1, 'Mobile touch tap highlight must remain visible after touchend + 150ms');
      assert.equal(mobileTapAudit.ttWord, 'grabbed', 'Mobile touch tap on split span must translate full word "grabbed"');
      assert.equal(mobileTapAudit.ttVisible, true);

      // Tapping empty margin dismisses both highlight and mobile tooltip
      await mPage.touchscreen.tap(mCoords.marginX, mCoords.tapY);
      await mPage.waitForFunction(
        () =>
          document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .bp-selection-rect').length === 0 &&
          document.getElementById('floatingTooltip')?.classList.contains('hidden'),
        null,
        { timeout: 5000 }
      );

      assert.deepEqual(mErrors, [], `Unexpected mobile word-selection page errors: ${mErrors.join('; ')}`);
      await mobileCtx.close();
    });

    await t.test('8. Right-side PDF selection calibration: neutralizes 1.28x Brave/canvas measureText drift across full-width & multi-span lines', async () => {
      const context = await browser.newContext({ viewport: { width: 1366, height: 860 }, deviceScaleFactor: 1.25 });
      // Simulate Brave Shields / font-substitution canvas.measureText() returning 1.28x wider metrics (~78% span cutoff without calibration)
      await context.addInitScript(() => {
        const origMeasure = CanvasRenderingContext2D.prototype.measureText;
        CanvasRenderingContext2D.prototype.measureText = function patchedMeasureText(str) {
          const m = origMeasure.call(this, str);
          if (!str || str.length === 0) return m;
          return new Proxy(m, {
            get(target, prop) {
              if (prop === 'width') return target.width * 1.28;
              const val = target[prop];
              return typeof val === 'function' ? val.bind(target) : val;
            }
          });
        };
      });

      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__BOIPOKA_BOOTED__ === true);
      await page.click('#loadSampleBtn');
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="1"] .textLayer .endOfContent', {
        state: 'attached',
        timeout: 15000
      });
      // Zoom in to ~155-170% like the user's 168% video recording
      await page.click('#zoomInBtn');
      await page.click('#zoomInBtn');
      await page.waitForSelector('.pdf-page-wrapper[data-page-number="1"] .textLayer .endOfContent', {
        state: 'attached',
        timeout: 12000
      });
      await page.waitForTimeout(220);

      const widthAudit = await page.evaluate(async () => {
        const pdfDoc = window.pdfjsLib ? null : null;
        const wrapper = document.querySelector('.pdf-page-wrapper[data-page-number="1"]');
        const tl = wrapper.querySelector('.textLayer');
        const spans = Array.from(tl.querySelectorAll('span:not(.markedContent)'));
        const line1 = spans.find((s) => (s.textContent || '').includes('This book is dedicated to Haris'));
        const line2 = spans.find((s) => (s.textContent || '').includes('women of Afghanistan'));
        if (!line1 || !line2) return null;
        line1.scrollIntoView({ behavior: 'instant', block: 'center' });
        const r1 = line1.getBoundingClientRect();
        const r2 = line2.getBoundingClientRect();
        return {
          scaleX1: parseFloat(line1.style.getPropertyValue('--scale-x') || '1'),
          scaleX2: parseFloat(line2.style.getPropertyValue('--scale-x') || '1'),
          r1: { left: r1.left, right: r1.right, top: r1.top, height: r1.height, width: r1.width },
          r2: { left: r2.left, right: r2.right, top: r2.top, height: r2.height, width: r2.width }
        };
      });
      assert.ok(widthAudit, 'Dedication spans must exist on Page 1');
      // Without DOM calibration, 1.28x measureText forces scaleX down to ~0.78; calibrated scaleX must stay ~1.0
      assert.ok(
        widthAudit.scaleX1 > 0.94 && widthAudit.scaleX2 > 0.94,
        `DOM calibration must restore --scale-x near 1.0 despite 1.28x measureText drift (got ${widthAudit.scaleX1}, ${widthAudit.scaleX2})`
      );

      // Drag from start of Line 1 all the way to the rightmost edge ("Afghanistan.") of Line 2
      await page.mouse.move(widthAudit.r1.left + 3, widthAudit.r1.top + widthAudit.r1.height / 2);
      await page.mouse.down();
      await page.mouse.move(widthAudit.r2.right - 2, widthAudit.r2.top + widthAudit.r2.height / 2, { steps: 10 });
      await page.mouse.up();

      await page.waitForFunction(
        () => document.querySelectorAll('.pdf-page-wrapper[data-page-number="1"] .bp-selection-rect').length >= 2,
        null,
        { timeout: 6000 }
      );

      const rightCoverage = await page.evaluate(() => {
        const wrapper = document.querySelector('.pdf-page-wrapper[data-page-number="1"]');
        const spans = Array.from(wrapper.querySelectorAll('.textLayer span:not(.markedContent)'));
        const line1 = spans.find((s) => (s.textContent || '').includes('This book is dedicated to Haris'));
        const line2 = spans.find((s) => (s.textContent || '').includes('women of Afghanistan'));
        const r1 = line1.getBoundingClientRect();
        const r2 = line2.getBoundingClientRect();
        const hRects = Array.from(wrapper.querySelectorAll('.bp-selection-rect')).map((el) => el.getBoundingClientRect());
        const coversLine1Right = hRects.some(
          (hr) => Math.abs(hr.top - r1.top) < 10 && hr.right >= r1.right - 3 && hr.left <= r1.left + 3
        );
        const coversLine2Right = hRects.some(
          (hr) => Math.abs(hr.top - r2.top) < 10 && hr.right >= r2.right - 3 && hr.left <= r2.left + 3
        );
        return {
          coversLine1Right,
          coversLine2Right,
          selText: window.getSelection()?.toString() || ''
        };
      });
      assert.equal(rightCoverage.coversLine1Right, true, 'Highlight on Line 1 must extend all the way to its right edge');
      assert.equal(rightCoverage.coversLine2Right, true, 'Highlight on Line 2 must extend all the way to "Afghanistan." on the right edge');
      assert.ok(rightCoverage.selText.includes('Afghanistan'), `Selection must include rightmost word "Afghanistan" (got ${JSON.stringify(rightCoverage.selText)})`);

      // Enable Tap mode and single-click the far-right word ("Afghanistan.") at 92% of Line 2's width
      if ((await page.getAttribute('#tapWordModeBtn', 'aria-pressed')) !== 'true') {
        await page.click('#tapWordModeBtn');
      }
      const rightEdgeX = widthAudit.r2.left + widthAudit.r2.width * 0.92;
      const rightEdgeY = widthAudit.r2.top + widthAudit.r2.height / 2;
      await page.mouse.click(rightEdgeX, rightEdgeY);
      await page.waitForFunction(
        () => (document.getElementById('sbWordTitle')?.textContent || '').trim() === 'Afghanistan',
        null,
        { timeout: 6000 }
      );

      assert.deepEqual(pageErrors, [], `Unexpected page errors in right-side calibration test: ${pageErrors.join('; ')}`);
      await context.close();
    });

    await t.test('9. BoiPoka v13 suite: Library Dashboard, EPUB tap-to-translate, Split-View, Quiz, Quote Card, Hands-Free AMOLED >=44px accessibility & Settings gate', async () => {
      const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__BOIPOKA_BOOTED__ === true);

      // 1. Verify v13 Library Dashboard: 6-Shortcut Dock, Word of the Day, and 3 bottom feature cards with 32x32 icon strictly ABOVE title
      const libAudit = await page.evaluate(() => {
        const dockItems = document.querySelectorAll('#libraryQuickDock > *').length;
        const wodText = document.getElementById('wordOfDayContainer')?.textContent || '';
        const featureCards = Array.from(
          document.querySelectorAll('#emptyStateContainer .md\\:grid-cols-3 > div')
        );
        const cardAlignments = featureCards.map((card) => {
          const iconBox = card.firstElementChild;
          const titleEl = iconBox?.nextElementSibling;
          const ir = iconBox?.getBoundingClientRect();
          const tr = titleEl?.getBoundingClientRect();
          return {
            iconW: Math.round(ir?.width || 0),
            iconH: Math.round(ir?.height || 0),
            iconStrictlyAboveTitle: Boolean(ir && tr && ir.bottom <= tr.top + 2)
          };
        });
        return { dockItems, hasWod: wodText.length > 15, cardAlignments };
      });
      assert.equal(libAudit.dockItems, 6, 'Library Quick Action Dock must expose 6 power shortcuts');
      assert.equal(libAudit.hasWod, true, 'Word of the Day & Daily Reading Pulse card must render');
      assert.equal(libAudit.cardAlignments.length, 3);
      for (const ca of libAudit.cardAlignments) {
        assert.equal(ca.iconW, 32, 'Feature card icon container width must be 32px');
        assert.equal(ca.iconH, 32, 'Feature card icon container height must be 32px');
        assert.equal(ca.iconStrictlyAboveTitle, true, 'Feature card 32x32 icon must sit strictly above title');
      }

      // 2. Instant Quick Translator Bar on Library Dashboard (Offline Dictionary priority -> instant Bangla)
      await page.fill('#libQuickInput', 'ephemeral');
      await page.click('#libQuickTranslateBtn');
      await page.waitForSelector('#libQuickResultCard:not(.hidden)', { timeout: 5000 });
      const quickBn = await page.textContent('#libQuickBanglaText');
      assert.ok((quickBn || '').trim().length > 0, 'Quick Translator must render Bangla meaning');

      // 3. Open Sample EPUB Book & verify reflowable rendering + Paragraph Tap-to-Translate (block 0 is <h1>, block 1 is first <p>)
      await page.click('#openPdfMenuBtn');
      await page.waitForSelector('#openPdfMenu:not(.hidden)');
      await page.click('#menuSampleEpubBtn');
      await page.waitForSelector('#epubReaderContainer:not(.hidden) .epub-para', { timeout: 10000 });
      await page.hover('[data-epub-block-idx="1"]');
      await page.click('[data-epub-translate-idx="1"]');
      await page.waitForFunction(
        () => {
          const box = document.querySelector('[data-epub-bn-box="1"]');
          const txt = document.querySelector('[data-epub-bn-text="1"]')?.textContent || '';
          return box && !box.classList.contains('hidden') && txt.trim().length > 5 && !txt.includes('অনুবাদ হচ্ছে');
        },
        null,
        { timeout: 8000 }
      );

      // 4. Side-by-Side Bilingual Split-View toggle, Quote Card HTML5 Canvas Maker, and Close
      await page.click('#toggleSplitViewBtn');
      await page.waitForSelector('#bilingualSplitPane:not(.hidden)', { timeout: 6000 });
      await page.click('#splitQuoteCardBtn');
      await page.waitForSelector('#quoteCardModal:not(.hidden)', { timeout: 5000 });
      const canvasDim = await page.evaluate(() => {
        const c = document.getElementById('quoteCardCanvas');
        return { width: c?.width || 0, height: c?.height || 0 };
      });
      assert.equal(canvasDim.width, 1080, 'Quote Card HTML5 Canvas must render at 1080px high-DPI width');
      assert.ok(canvasDim.height >= 1080);
      await page.click('#closeQuoteCardBtn');
      await page.waitForSelector('#quoteCardModal', { state: 'hidden', timeout: 4000 });
      await page.click('#splitCloseBtn');
      await page.waitForSelector('#bilingualSplitPane', { state: 'hidden', timeout: 4000 });

      // 5. Studio Tab 8: Interactive AI Quiz generation, live grading score banner, and Reset Quiz
      await page.click('#studioTabStrip [data-tab="quiz"]');
      await page.click('#generateQuizBtn');
      await page.waitForSelector('#quizArenaContainer [data-mcq-option="0"]', { timeout: 8000 });
      await page.click('#quizArenaContainer [data-mcq-idx="0"][data-mcq-option="0"]');
      await page.waitForSelector('#quizScoreBanner:not(.hidden)', { timeout: 4000 });
      const scoreText = await page.textContent('#quizScoreBanner');
      assert.match(scoreText || '', /1\s*\/\s*2/, `Live quiz score banner must grade selection (got: ${scoreText})`);
      await page.click('#resetQuizBtn');

      // 6. Streaming Bangla Audiobook + #000000 AMOLED Full-Screen Hands-Free Overlay (>= 44px touch targets)
      const holdTtsRoute = async (route) => {
        await new Promise((r) => setTimeout(r, 450));
        await route.continue();
      };
      await page.route('**/api/tts', holdTtsRoute);
      await page.click('#quickStartAudiobookBtn');
      await page.waitForSelector('#audiobookMiniStrip:not(.hidden)', { timeout: 8000 });
      await page.click('#openHandsFreeBtn');
      await page.waitForSelector('#handsFreeOverlay:not(.hidden)', { timeout: 5000 });
      const hfAudit = await page.evaluate(() => {
        const overlay = document.getElementById('handsFreeOverlay');
        const bg = getComputedStyle(overlay).backgroundColor;
        const sentSize = parseFloat(getComputedStyle(document.getElementById('hfActiveSentence')).fontSize || '0');
        const targetIds = [
          'hfPrevSentenceBtn',
          'hfPlayPauseBtn',
          'hfNextSentenceBtn',
          'hfSleepTimerBtn',
          'hfSpeedBtn',
          'hfAutoNextBtn',
          'hfStopAudiobookBtn'
        ];
        const minHeight = Math.min(
          ...targetIds.map((id) => document.getElementById(id)?.getBoundingClientRect().height || 0)
        );
        return { bg, sentSize, minHeight };
      });
      assert.equal(hfAudit.bg, 'rgb(0, 0, 0)', 'Hands-Free overlay must use true #000000 AMOLED black');
      assert.ok(hfAudit.sentSize >= 22, `Active Bangla sentence must be >= 22px (got ${hfAudit.sentSize}px)`);
      assert.ok(hfAudit.minHeight >= 44, `Hands-Free controls must meet >= 44px touch target accessibility (got ${hfAudit.minHeight}px)`);
      await page.click('#hfStopAudiobookBtn');
      await page.waitForSelector('#handsFreeOverlay', { state: 'hidden', timeout: 4000 });
      await page.unroute('**/api/tts', holdTtsRoute);

      // 7. Theme contrast check across AMOLED (#000000) & Light modes + 10-Category Settings Bangla search & Developer Mode Gate
      await page.locator('header .theme-btn[data-theme="amoled"]').first().click();
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.uiTheme === 'amoled' &&
          getComputedStyle(document.getElementById('readerViewport')).backgroundColor === 'rgb(0, 0, 0)',
        null,
        { timeout: 2500 }
      );
      await page.locator('header .theme-btn[data-theme="light"]').first().click();
      await page.waitForFunction(
        () => {
          const bg = getComputedStyle(document.getElementById('readerViewport')).backgroundColor;
          return document.documentElement.dataset.uiTheme === 'light' && bg !== 'rgb(0, 0, 0)' && bg !== 'rgb(11, 15, 20)';
        },
        null,
        { timeout: 2500 }
      );
      await page.locator('header .theme-btn[data-theme="dark"]').first().click();

      await page.click('#desktopWorkspaceMenuBtn');
      await page.waitForSelector('#workspaceMenuPopover:not(.hidden)');
      await page.click('#openSettingsBtn');
      await page.waitForSelector('#settingsModal:not(.hidden)');

      // Category I (Developer) must be hidden by default AND hidden from search until Developer Mode is toggled ON
      const devHiddenInitially = await page.evaluate(() =>
        document.getElementById('cat-developer')?.classList.contains('hidden')
      );
      assert.equal(devHiddenInitially, true, 'Category I (Developer Settings) must be hidden by default');

      await page.fill('#settingsSearchInput', 'ডেভেলপার');
      const devSearchBlocked = await page.evaluate(() => ({
        devHidden: document.getElementById('cat-developer')?.classList.contains('hidden'),
        emptyShown: !document.getElementById('settingsSearchEmptyState')?.classList.contains('hidden')
      }));
      assert.equal(devSearchBlocked.devHidden, true, 'Developer settings must stay hidden in search when Developer Mode is OFF');
      assert.equal(devSearchBlocked.emptyShown, true, 'Search must show empty state for gated developer query when OFF');

      // Offline Bangla keyword search ("কণ্ঠ") filters instantaneously to Category E (Audio & Voice)
      await page.fill('#settingsSearchInput', 'কণ্ঠ');
      const bnAudioFiltered = await page.evaluate(() => ({
        audioVisible: !document.getElementById('cat-audio')?.classList.contains('hidden'),
        appearanceHidden: document.getElementById('cat-appearance')?.classList.contains('hidden')
      }));
      assert.equal(bnAudioFiltered.audioVisible, true, 'Bangla search "কণ্ঠ" must reveal Category E (Audio)');
      assert.equal(bnAudioFiltered.appearanceHidden, true, 'Bangla search "কণ্ঠ" must hide unrelated categories');

      // Clear search, enable Developer Mode in Category J, and verify Category I unlocks
      await page.fill('#settingsSearchInput', '');
      await page.check('#developerModeToggle');
      const devUnlocked = await page.evaluate(() =>
        !document.getElementById('cat-developer')?.classList.contains('hidden')
      );
      assert.equal(devUnlocked, true, 'Enabling Developer Mode toggle must unlock Category I');
      await page.uncheck('#developerModeToggle');
      await page.click('#closeSettingsBtn');

      assert.deepEqual(pageErrors, [], `Unexpected page errors in v13 E2E suite: ${pageErrors.join('; ')}`);
      await context.close();
    });
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
