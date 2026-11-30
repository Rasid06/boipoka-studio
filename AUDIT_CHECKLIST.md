# BoiPoka Studio v6 → v7 Source Code Audit & Feature Preservation Checklist

## 1. Pre-Upgrade Audit Summary (v6 / v5.0 Single-File Source)

### Identified Architecture & Issues in v6
1. **Monolithic Inline Source**: All HTML, CSS (`<style>`), data (`OFFLINE_E2B_DICT`, `STARTER_FLASHCARDS`), IndexedDB wrapper, PDF.js renderer, Tesseract OCR, Gemini API calls, audio engine, and UI DOM bindings lived in a single ~1,800-line HTML file.
2. **Critical Security Risk**: `boipoka_settings_v3` stored the Gemini `apiKey` in `localStorage` and called `generativelanguage.googleapis.com` directly from the browser.
   - **v7 Fix**: Replaced direct browser key storage with a secure Express backend proxy (`backend/server.js`), server-side `GEMINI_API_KEY`, CORS allowlisting, Helmet headers, request size/schema validation, rate limiting, and sanitized error messages. Legacy v6 keys in `localStorage` are scrubbed during migration while preserving non-secret preferences.
3. **Hardcoded Language Direction**: v6 assumed English source and Bangla target (`en -> bn`) across prompts, `translate.googleapis.com` fallback, and OCR (`createWorker('eng')`).
   - **v7 Fix**: Added automatic source language detection (`auto` default, `en`, `bn`, `mixed`, `unknown`) at document, page, block, and selection levels; separate target language control (`bn` default, `en` alternative); same-language short-circuiting; and bilingual OCR (`eng`, `ben`, `eng+ben`).
4. **Translation Quality & Terminology Gaps**: v6's async QC silently overwrote `result.bangla` without preserving initial vs reviewed versions, without weighted quality scoring, without human accept/reject/lock controls, and without document glossaries.
   - **v7 Fix**: Added full TQC (`qualityController.js`, `translationValidator.js`, `consistencyChecker.js`, `glossaryManager.js`, `qualityScorer.js`, `correctionService.js`) with 0–100 weighted scoring, explicit disclaimer, max 1 automatic correction pass, side-by-side comparison, user lock protection, and CSV/JSON glossary import/export.
5. **Storage & Migration**: v6 used `localStorage` keys (`boipoka_saved_words_v3`, `boipoka_settings_v3`, `boipoka_reading_progress_v3`, `boipoka_fetched_models_v4`) and IndexedDB (`boipoka_studio_perf_db_v1`).
   - **v7 Fix**: Versioned IndexedDB `boipoka_studio_v7` with 10 structured object stores, TTL/LRU bounded eviction, automatic backup prior to migration, schema validation, deduplication, and rollback/recovery safeguards.
6. **Rendering & Selection Refinements**: Fixed desktop `mouseup` vs `selectionchange` race, improved skeleton dimension handling per page, added adaptive device memory/CPU throttling, and enhanced OCR image preprocessing & confidence reporting.

---

## 2. Feature Preservation Checklist (v6 → v7)

| v6 Feature | Status in v7 | Module / Location |
|---|---|---|
| Custom SVG Mascot Logo & Favicon | Preserved | `index.html`, `assets/icons/boipoka-logo.svg` |
| Upload Local PDF & Drag-and-Drop Overlay | Preserved & Modularized | `js/pdf/pdfManager.js`, `js/ui/readerUI.js` |
| Sample 3-Page Literary Book Generator (`jsPDF`) | Preserved | `js/pdf/pdfManager.js` |
| Light / Warm Sepia / Dark Paper Themes | Preserved | `css/main.css`, `js/ui/appUI.js` |
| Book-Grade AI vs Instant Engine Mode Switcher | Preserved | `js/translation/translationManager.js`, `js/ui/appUI.js` |
| Translation Profiles (Standard / High Accuracy / Literary) | Upgraded | `js/config/constants.js`, `js/translation/translationService.js` |
| Page Navigation, Zoom, Fit Width, Ctrl+Wheel & Pinch-Zoom | Preserved | `js/pdf/pageManager.js`, `js/ui/readerUI.js` |
| Reading Progress Bar & Per-Document Resume | Preserved + IndexedDB | `js/storage/indexedDBManager.js`, `js/pdf/pageManager.js` |
| Virtualized Lazy PDF Rendering, Canvas Pool & Eviction | Preserved & Tuned | `js/pdf/pdfRenderer.js` |
| 1-Tap Word Lookup (`Tap Word`) & Mobile Translate Pill | Preserved | `js/pdf/selectionManager.js` |
| Floating Selection Tooltip (Desktop Popover / Mobile Sheet) | Preserved + Enhanced | `js/ui/translationUI.js`, `css/responsive.css` |
| Offline E2B Dictionary (80+ Words) + Free Dict Metadata | Preserved | `js/config/constants.js`, `js/translation/translationService.js` |
| Page AI Studio (Full Page Translate, Hard Words, Single-Page Summary) | Preserved + Bilingual | `js/translation/translationManager.js`, `js/ui/translationUI.js` |
| Bengali Audiobook Player (Multi-chunk Neural/Browser + Cloud Fallback) | Preserved | `js/utils/audioPlayer.js` |
| Saved Wordbook (Filter, Copy All, UTF-8 BOM CSV Export, Delete) | Preserved + IndexedDB | `js/storage/database.js`, `js/ui/appUI.js` |
| 3D Flip Flashcards (Starter Deck + Saved Wordbook, Shuffle) | Preserved | `js/ui/appUI.js` |
| Web Worker OCR with Pause / Resume / Cancel & Queue Priority | Upgraded (`eng`, `ben`, `eng+ben`) | `js/ocr/ocrManager.js`, `js/ocr/ocrWorker.js` |
| Live Performance & Resource Monitor + Memory Sweep | Preserved & Expanded | `js/utils/performance.js`, `js/ui/appUI.js` |
| About Modal & Keyboard Shortcuts | Preserved (Updated v7.0) | `index.html`, `js/ui/appUI.js` |
