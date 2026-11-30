# BoiPoka Studio v7 — E2E & Manual Test Matrix

Run these scenarios in a desktop and mobile browser after starting the backend (`npm run server`) and frontend (`npm run dev`).

## PDF Document Scenarios
1. **Normal English PDF**: Verify `Auto Detect` reports `Detected: English`, default target translates to `Bangla`, and word/passage/page translations work smoothly.
2. **Normal Bangla PDF**: Verify `Auto Detect` reports `Detected: Bangla`, default target `Bangla` short-circuits redundant AI calls, and switching `Translate To` -> `English` translates Bangla into English.
3. **Scanned English PDF**: Verify `textExtractor` detects insufficient native text, `OCR` button processes with `eng` worker reuse, extracts confidence, and enables text selection & translation.
4. **Scanned Bangla PDF**: Verify `OCR` with `ben` / `eng+ben` extracts Bengali text, flags low-confidence pages as uncertain, and allows retry.
5. **Mixed English-Bangla PDF**: Verify `Mixed-language document` status, per-page detection differences, and preserved language boundaries during translation.
6. **Large Multi-Page PDF**: Verify lazy skeletons, visible-page-first rendering, canvas eviction outside window radius, and smooth scrolling without UI freeze.
7. **Complex Layout PDF**: Verify `reconstructTextOrder` preserves readable paragraph breaks.
8. **Selectable Text PDF**: Verify desktop drag-selection tooltip, mobile selection pill, and 1-tap `Tap Word` mode.
9. **Poor Image Quality Scanned PDF**: Verify `imagePreprocessor` contrast stretching / Otsu binarization and uncertain OCR indicator.
10. **Technical / Literary Content PDF**: Verify `High Accuracy` vs `Literary` vs `Standard` profiles, TQC weighted score + disclaimer, and document glossary enforcement.

## Reliability & Responsive Scenarios
- Desktop & Mobile viewport (<640px bottom-sheet tooltip, pinch-zoom, orientation refit).
- Slow network / interrupted OCR (Pause / Resume / Cancel) & interrupted translation (AbortController).
- Browser refresh persistence (IndexedDB wordbook, reading progress, glossary, non-secret preferences).
- Missing backend configuration (clear setup guidance banner, Instant fallback still usable).
- Rate limit / HTTP 429 handling with retry & safe sanitized error display.
