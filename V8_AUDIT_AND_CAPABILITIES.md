# BoiPoka Studio v7 → v8 Audit, Feature Preservation Checklist & Capability Matrix

## 1. Pre-Upgrade v7 Audit (`boipoka-studio-v7-standalone.html` & modular source)

Inspected the v7 codebase (`index.html`, `css/*.css`, `js/**/*.js`, `backend/**`, `boipoka-studio-v7-standalone.html` using `__def(...)` / `__req(...)` module registry):

### Feature-Preservation Checklist (3-State Audit)

| Feature Area | v7 Audit State | v8 Upgrade Action |
|---|---|---|
| PDF.js v3.11.174 upload, drag-drop, sample 3-page book (`jsPDF`) | **Present and working** | Preserved in `pdfManager.js` + `readerUI.js` |
| Lazy skeletons, prioritized render queue, canvas pool, eviction | **Present and working** | Preserved in `pdfRenderer.js` |
| Page navigation, zoom, fit-width, pinch-zoom, progress bar | **Present and working** | Preserved in `pageManager.js` + `readerUI.js` |
| Light / Sepia / Dark themes, reduced-motion, low-end device tuning | **Present and working** | Preserved in `appConfig.js`, `main.css`, `responsive.css` |
| 1-Tap Word lookup, desktop/mobile text selection & mobile pill | **Present and working** | Preserved & extended for all Unicode scripts + RTL |
| Floating tooltip (scrollable body, pinned header/footer) | **Present and working** | Preserved + RTL `dir` & language-pair badge |
| Language registry & source/target selectors | **Present but defective** | Hardcoded EN/BN only → Replaced with central 24-language BCP 47 registry |
| Script & automatic source-language detection | **Present but defective** | EN/BN-only → Replaced with 11-script Unicode + n-gram/lexical multilingual detector |
| Mixed-language segmentation & document aggregation | **Present but defective** | Bilingual EN/BN only → Generalized to N-language segment & page map |
| Translation pipeline (Book-Grade AI + Instant + Page AI) | **Present but defective** | Enforced canonical language-pair contract, capability check, target-change refresh |
| Hybrid PDF extraction & Tesseract.js v5 OCR | **Present but defective** | Whitelisted only `eng`/`ben` → Replaced with explicit OCR capability matrix & lazy model loader |
| Translation Quality Control (TQC) weighted scoring | **Present but defective** | Substituted arbitrary `80`/`82`/`85` fallbacks → Fixed to return incomplete/uncertain with no numeric score when dimensions are missing |
| Document glossary & consistency checker | **Present and working** | Extended to arbitrary `sourceLanguage -> targetLanguage` pairs with script/variant metadata |
| Saved Wordbook, CSV export, 3D Flashcards | **Present and working** | Preserved + language-pair tags & RTL display support |
| Multi-tier TTS audio (Browser voices + `/api/tts` + Cloud fallback) | **Present and working** | Preserved + generalized BCP 47 voice resolution for non-Bengali target languages |
| IndexedDB persistence & migration (`boipoka_studio_v7`) | **Present and working** | Upgraded to `boipoka_studio_v8` with idempotent v7 → v8 migration & backup |
| Secure Express AI proxy (`backend/server.js`) | **Present and working** | Preserved + multilingual `/api/ai/detect-language` & `/api/tts` support |
| Performance diagnostics (`Perf` modal) | **Present and working** | Extended with script/detection latency, registry version, and OCR capability status |
| Built-in language search/filter & variant picker | **Not present** | Implemented in v8 language controls (`languageUI.js`) |
| RTL rendering (`dir="rtl"`, CSS logical properties, script fonts) | **Not present** | Implemented for Arabic (`ar`) and Persian (`fa`) + script font fallbacks |

---

## 2. Language Capability Matrix (Detection, Translation, OCR, TTS)

| # | Choice | Canonical Tag(s) | Script(s) | Dir | Local Detection | AI Translation | Local OCR (Tesseract v5) | Browser TTS |
|---:|---|---|---|:---:|---|---|---|---|
| 1 | English | `en` | `Latn` | LTR | Script + n-gram/lexical | Supported (AI + Instant) | `eng` | `en-*` voices |
| 2 | French | `fr` | `Latn` | LTR | Script + n-gram/lexical | Supported (AI + Instant) | `fra` | `fr-*` voices |
| 3 | Arabic | `ar` | `Arab` | RTL | Arab script + lexical | Supported (AI + Instant) | `ara` | `ar-*` voices |
| 4 | Spanish | `es` | `Latn` | LTR | Script + n-gram/lexical | Supported (AI + Instant) | `spa` | `es-*` voices |
| 5 | Portuguese | `pt` | `Latn` | LTR | Script + n-gram/lexical | Supported (AI + Instant) | `por` | `pt-*` voices |
| 6 | German | `de` | `Latn` | LTR | Script + n-gram/lexical | Supported (AI + Instant) | `deu` | `de-*` voices |
| 7 | Berber / Tamazight | `zgh`, `tzm`, `kab` | `Tfng`, `Latn`, `Arab` | LTR | `Tfng` script + Kabyle lexical (uncertain on short Latin/Arab) | Supported via AI (pair-dependent); Instant cloud limited | **Unavailable** (no verified Tifinagh/Tamazight traineddata in Tesseract.js v5) | OS-dependent (often unavailable) |
| 8 | Swahili | `sw` | `Latn` | LTR | Script + lexical | Supported (AI + Instant) | `swa` | `sw-*` voices |
| 9 | Serbo-Croatian | `sr-Latn`, `sr-Cyrl`, `hr`, `bs` | `Latn`, `Cyrl` | LTR | Script + South Slavic lexical | Supported (AI + Instant) | `srp`, `srp_latn`, `hrv`, `bos` | `sr-*` / `hr-*` / `bs-*` |
| 10 | Russian | `ru` | `Cyrl` | LTR | Cyrillic + lexical | Supported (AI + Instant) | `rus` | `ru-*` voices |
| 11 | Malay | `ms` | `Latn` (alt `Arab`) | LTR | Script + Malay lexical markers | Supported (AI + Instant) | `msa` | `ms-*` voices |
| 12 | Indonesian | `id` | `Latn` | LTR | Script + Indonesian lexical markers | Supported (AI + Instant) | `ind` | `id-*` voices |
| 13 | Italian | `it` | `Latn` | LTR | Script + n-gram/lexical | Supported (AI + Instant) | `ita` | `it-*` voices |
| 14 | Chinese (Mandarin) | `zh`, `zh-Hans`, `zh-Hant` | `Hans`, `Hant` | LTR | Han script (minus Kana) + Simp/Trad markers | Supported (AI + Instant) | `chi_sim`, `chi_tra` | `zh-*` voices |
| 15 | Dutch | `nl` | `Latn` | LTR | Script + n-gram/lexical | Supported (AI + Instant) | `nld` | `nl-*` voices |
| 16 | Persian / Farsi | `fa` | `Arab` | RTL | Arab script + Persian-only chars (`پ চ/چ ژ গ/گ`) & lexical | Supported (AI + Instant) | `fas` | `fa-*` voices |
| 17 | Quechua | `qu`, `quz`, `quy` | `Latn` | LTR | Quechua lexical/suffix markers (uncertain on short text) | Supported via AI; Instant cloud limited | **Unavailable** (not in verified `@tesseract.js-data` fast bundle) | OS-dependent (often unavailable) |
| 18 | Tamil | `ta` | `Taml` | LTR | Tamil script (`\u0B80-\u0BFF`) | Supported (AI + Instant) | `tam` | `ta-*` voices |
| 19 | Turkish | `tr` | `Latn` | LTR | Turkish chars (`ğ ı ş ç ö ü İ`) + lexical | Supported (AI + Instant) | `tur` | `tr-*` voices |
| 20 | Romanian | `ro` | `Latn` | LTR | Romanian diacritics (`ă â î ș ț`) + lexical | Supported (AI + Instant) | `ron` | `ro-*` voices |
| 21 | Greek | `el` | `Grek` | LTR | Greek script (`\u0370-\u03FF`) | Supported (AI + Instant) | `ell` | `el-*` voices |
| 22 | Hindi | `hi` | `Deva` | LTR | Devanagari + Hindi lexical markers | Supported (AI + Instant) | `hin` | `hi-*` voices |
| 23 | Bengali / Bangla | `bn` | `Beng` | LTR | Bengali script + lexical | Supported (AI + Instant) | `ben` | `bn-BD` / `bn-IN` + `/api/tts` |
| 24 | Japanese | `ja` | `Jpan` (`Hira`, `Kana`, `Hani`) | LTR | Hiragana/Katakana + Han disambiguation | Supported (AI + Instant) | `jpn` | `ja-*` voices |
