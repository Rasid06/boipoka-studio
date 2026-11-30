# BoiPoka Studio v8 — Complete Multilingual Smart PDF Reader

BoiPoka Studio v8 upgrades v7 into a **24-language** multilingual PDF reading and translation studio while preserving every existing v7 reading, audio, OCR, Page AI, Wordbook, Flashcard, and Quality Control workflow.

---

## Key v8 Capabilities & Fixes

- **Central 24-Language Registry & BCP 47 Canonicalization** ([languageRegistry.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/config/languageRegistry.js)):
  - Supports all **24 top-level choices** (`English`, `French`, `Arabic`, `Spanish`, `Portuguese`, `German`, `Berber / Tamazight`, `Swahili`, `Serbo-Croatian`, `Russian`, `Malay`, `Indonesian`, `Italian`, `Chinese (Mandarin)`, `Dutch`, `Persian / Farsi`, `Quechua`, `Tamil`, `Turkish`, `Romanian`, `Greek`, `Hindi`, `Bengali / Bangla`, `Japanese`).
  - Defaults remain **Source: Auto Detect** and **Translate To: Bangla (বাংলা)**.
  - Separates `Malay (ms)` and `Indonesian (id)`, tracks `Berber/Tamazight` (`zgh`, `tzm`, `kab`), `Serbo-Croatian` (`sr-Latn`, `sr-Cyrl`, `hr`, `bs`), `Chinese` (`zh-Hans`, `zh-Hant`), and `Quechua` (`qu`, `quz`, `quy`) variants explicitly, and canonicalizes CLDR/IANA aliases (`in` → `id`, `mo` → `ro`, `sh` → `sr-Latn`, `pes` → `fa`).
- **Multilingual Script & Language Detector** ([scriptDetector.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/language/scriptDetector.js), [languageDetector.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/language/languageDetector.js)):
  - Distinguishes shared-script languages (15 Latin-script languages without defaulting to English, Arabic vs Persian, Russian vs Serbian Cyrillic, Chinese Simplified/Traditional vs Japanese Kana+Kanji) and supports N-language mixed-document segmentation.
- **Capability-Aware Hybrid OCR** ([ocrCapabilityMatrix.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/ocr/ocrCapabilityMatrix.js), [ocrWorker.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/ocr/ocrWorker.js)):
  - Maps each language truthfully to verified Tesseract.js v5.1.1 traineddata (`eng`, `fra`, `ara`, `spa`, `por`, `deu`, `swa`, `srp`, `srp_latn`, `hrv`, `bos`, `rus`, `msa`, `ind`, `ita`, `chi_sim`, `chi_tra`, `nld`, `fas`, `tam`, `tur`, `ron`, `ell`, `hin`, `ben`, `jpn`, `eng+ben`).
  - Explicitly marks `Berber / Tamazight` and `Quechua` as `"Translation supported; local OCR unavailable"`.
- **RTL & Unicode Script Rendering** ([main.css](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/css/main.css), [translationUI.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/ui/translationUI.js), [qualityUI.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/ui/qualityUI.js)):
  - Applies `dir="rtl"`, `unicode-bidi: plaintext`, CSS logical spacing, and script-appropriate font stacks for Arabic (`ar`) and Persian (`fa`).
- **Evidence-Based TQC Scoring (No Fabricated Defaults)** ([qualityScorer.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/quality/qualityScorer.js)):
  - Computes a weighted score (35/25/20/10/10) only when all 5 dimensions have numeric review evidence; otherwise returns `score: null` and lists missing dimensions.
- **Safe v7 → v8 Storage Migration** ([migrationManager.js](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/js/storage/migrationManager.js)):
  - Backs up v7/v6 data before migrating into `boipoka_studio_v8` and `boipoka_v8_prefs` idempotently.

See [V8_AUDIT_AND_CAPABILITIES.md](file:///C:/Users/Mohammad%20Rasid/.gemini/antigravity/scratch/boipoka-studio/V8_AUDIT_AND_CAPABILITIES.md) for the complete 3-state audit and 24-language capability matrix.

---

## Running & Building

### Option A: Standalone HTML (No Build Required)
Open `boipoka-studio-v8-standalone.html` directly in Chrome or Edge (`file://`).
- All local PDF reading, language detection, Instant mode, OCR (online CDN traineddata), glossary, wordbook, flashcards, and TQC UI work directly in the browser.
- For **Book-Grade AI** and `/api/tts` audio proxy, start the backend proxy below (`npm run server`) and keep the Backend API URL at `http://localhost:8787/api` in **AI & Style** settings.

### Option B: Full Modular Project + Secure Backend
1. Install **Node.js >= 18.18.0** and run `npm install`.
2. Copy `.env.example` to `.env` and set `GEMINI_API_KEY`.
3. Start the backend (`npm run server`) and frontend (`npm run dev`), then open `http://localhost:5173`.
4. Production build: `npm run build` followed by `NODE_ENV=production npm start`.
5. Run automated tests: `npm test`.

---

## Troubleshooting & Limitations
- **External Runtime CDNs**: In browser runtime, Tailwind CSS, PDF.js (`3.11.174`), jsPDF (`2.5.1`), Lucide icons, Google Fonts, and Tesseract.js (`5.1.1`) traineddata load from pinned CDNs and require internet connectivity when first fetched.
- **OCR Language Availability**: `Berber / Tamazight` and `Quechua` are supported for AI translation, not local Tesseract.js OCR.
- **Browser TTS Voices**: Non-Bengali TTS depends on OS/browser speech synthesis voices installed on your device.
