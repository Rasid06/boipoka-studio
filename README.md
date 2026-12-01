# BoiPoka Studio v9 — Multilingual Smart PDF Reader & Translator

BoiPoka Studio v9 upgrades the 24-language multilingual PDF reading, OCR, translation, Wordbook, and Translation Quality Control (TQC) platform into a hardened, single-source Vite + Express production application.

---

## Key v9 Improvements

- **Single Source of Truth & Zero Critical CDN Runtime Dependencies**:
  - `index.html` + Vite (`dist/`) is the sole frontend source of truth.
  - Tailwind CSS, `pdfjs-dist` (`3.11.174` + local `/vendor/pdfjs/pdf.worker.min.js`), `jspdf` (`2.5.2`), `lucide` (`0.468.0`), and `tesseract.js` (`5.1.1`) worker + WASM core (`/vendor/tesseract/*`) are bundled and served same-origin.
  - Tesseract `.traineddata.gz` language models remain on-demand lazy-fetched and cached rather than bundled into Git or `dist/`.
  - Production sourcemaps are disabled (`sourcemap: mode !== 'production'`).
- **Hardened Backend Proxy & Verified Models** ([server.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/backend/server.js), [aiRoutes.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/backend/routes/aiRoutes.js), [abuseControl.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/backend/middleware/abuseControl.js)):
  - Default GA model `gemini-2.5-flash` with strict allowlist (`gemini-2.5-flash`, `gemini-2.5-flash-lite`, `gemini-2.5-pro`, `gemini-2.0-flash`, `gemini-2.0-flash-lite`).
  - Preserves no-login UX while enforcing per-IP rate limits, signed `HttpOnly` anonymous session daily quotas, global daily request/token caps, request timeouts, concurrency limits, and secret redaction.
  - Cold-start resilience in [apiClient.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/api/apiClient.js) for free-tier Render wake-up.
- **SHA-256 PDF Identity, Upload Guards & OCR Reliability** ([pdfManager.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/pdf/pdfManager.js), [ocrManager.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/ocr/ocrManager.js)):
  - SHA-256 hash of actual PDF bytes isolates distinct PDFs that share filename and byte size while preserving collision-safe IndexedDB migration.
  - Validates `%PDF-` header, rejects empty/corrupt/password PDFs cleanly, warns softly at 50 MB, and caps uploads at 150 MB (mobile/mid-tier) or 200 MB (high-tier desktop).
  - Resolves OCR traineddata independently per page in Auto mode, unifies OCR cache keys and `ocrLanguage` persistence, invalidates cache on `forceRetry`, and preserves `.ocrTextOverlay` across canvas eviction/re-render.
- **Multilingual Pipeline, CJK Tap-Select, RTL & Accessibility**:
  - Accessible searchable Source and Target language comboboxes across all 24 languages, truthful capability restrictions (`Berber / Tamazight` and `Quechua` marked unavailable for local OCR, Instant cloud, and TTS), `dir="rtl"` for Arabic & Persian, CJK `Intl.Segmenter` tap-word selection, multilingual sentence chunking in Page AI, and closed-tooltip quota guard.

---

## Local Setup & Commands

1. **Prerequisites**: Node.js `>= 18.18.0`.
2. **Install dependencies**:
   ```bash
   npm ci
   ```
3. **Configure environment** (copy placeholders from [.env.example](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/.env.example)):
   ```bash
   cp .env.example .env
   ```
   Set `GEMINI_API_KEY` (required for server-side Gemini AI) and optionally customize `PORT`, `DEFAULT_AI_MODEL`, `ALLOWED_ORIGINS`, or quota caps in `.env`. Never place API keys in frontend JS, HTML, `localStorage`, IndexedDB, or Git.
4. **Development**:
   - Run backend proxy: `npm run server`
   - Run Vite dev server: `npm run dev` (opens `http://localhost:5173`)
5. **Production Build & Start**:
   ```bash
   npm run build
   npm start
   ```
   Serves the production `dist/` bundle and `/api/*` endpoints from `http://localhost:8787` (health check: `GET /api/health`).
6. **Tests**:
   - Unit + Integration suite: `npm test`
   - Browser E2E & Responsive QA suite (Microsoft Edge / Chromium via `playwright-core`): `npm run test:e2e`

---

## Deploying to Render

This repository includes [render.yaml](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/render.yaml):
- **Build Command**: `npm install --include=dev && npm run build`
- **Start Command**: `npm start`
- **Health Check Path**: `/api/health`
- Set `GEMINI_API_KEY` securely in the Render Dashboard Environment tab (`sync: false` keeps secrets out of Git). Free-tier instances auto-wake on cold starts (`NODE_ENV=production`, `TRUST_PROXY=1`).

---

## Troubleshooting & Known Limits
- **Tesseract Traineddata**: `.traineddata.gz` language files are downloaded on-demand on first OCR run per language and cached in IndexedDB. `Berber / Tamazight` and `Quechua` remain unavailable for local Tesseract OCR, Instant cloud fallback, and TTS.
- **Browser TTS**: Non-Bangla TTS depends on speech synthesis voices installed in your OS/browser; Bangla TTS uses `/api/tts` with `speechSynthesis` fallback.
