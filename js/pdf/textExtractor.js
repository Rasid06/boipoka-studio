/**
 * BoiPoka Studio v13 — Hybrid PDF Text Extractor & Usability Evaluator
 * Preserves reading order, detects scanned/empty pages, and shares one canonical OCR cache contract.
 */

import { stateManager } from '../core/stateManager.js';
import { detectTextLanguage } from '../language/languageDetector.js';
import { ocrCache } from '../ocr/ocrCache.js';
import { resolveOcrModel } from '../ocr/ocrCapabilityMatrix.js';
import { perfMonitor } from '../utils/performance.js';

/**
 * Deterministic Pre-Translation Text Sanitizer (`cleanExtractedText`):
 * Strips invisible zero-width chars, normalizes smart quotes & italic span boundaries,
 * repairs PDF/OCR ligature glitches, broken apostrophe/punctuation spacing,
 * stray line-break hyphens, and collapsed whitespace before lookup or AI prompts.
 */
export function sanitizeExtractedText(rawText) {
  let text = String(rawText || '');
  if (!text) return '';

  // 1. Strip zero-width characters & soft hyphens; normalize NBSP & smart quotes
  text = text
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");

  // 2. Expand common Unicode PDF ligatures
  text = text
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/\uFB06/g, 'st');

  // 3. Separate adjacent italic/markdown tokens glued to plain words (e.g., "the*kolba,*" -> "the kolba,")
  text = text
    .replace(/(\p{L})\*([^\s*]+)\*/gu, '$1 $2')
    .replace(/\*([^\s*]+)\*/g, '$1');

  // 4. Fix common PDF/OCR cedilla & diacritic encoding glitches (e.g., fa9ade -> façade)
  text = text
    .replace(/\bfa9ade\b/gi, (m) => (m[0] === 'F' ? 'Façade' : 'façade'))
    .replace(/\bfa[¸,]ade\b/gi, (m) => (m[0] === 'F' ? 'Façade' : 'façade'))
    .replace(/\bna9ve\b/gi, (m) => (m[0] === 'N' ? 'Naïve' : 'naïve'));

  // 5. Rejoin hyphenated word breaks across line endings
  text = text.replace(/(\p{L}{2,})-\s*\n\s*(\p{Ll}{2,})/gu, '$1$2');

  // 6. Repair broken apostrophe spacing inside/around words:
  // e.g. "Jali l' s" -> "Jalil's", "kolba 's" -> "kolba's", "didn ' t" -> "didn't"
  text = text
    .replace(/\b([A-Za-z]{2,})[ \t]+([bcdfghjklmnpqrstvwxyz])[ \t]*[''][ \t]*(s|t|d|m|re|ve|ll)\b/gi, "$1$2'$3")
    .replace(/\b([A-Za-z]{2,})[ \t]*[''][ \t]+(s|t|d|m|re|ve|ll)\b/gi, "$1'$2")
    .replace(/\b([A-Za-z]{2,})[ \t]+[''](s|t|d|m|re|ve|ll)\b/gi, "$1'$2")
    .replace(/([A-Za-z])'([a-z]{1,2})\b/g, "$1'$2");

  // 7. Remove stray whitespace immediately before punctuation (e.g., "Didi ?" -> "Didi?")
  text = text
    .replace(/(\S)[ \t]+([?!,;:])/g, '$1$2')
    .replace(/(\p{L})[ \t]+\.(?=\s|$|["')\]]+)/gu, '$1.');

  // 8. Collapse redundant horizontal whitespace while keeping paragraph newlines clean
  text = text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}

export const cleanExtractedText = sanitizeExtractedText;

export function evaluateTextUsability(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) {
    return { isUsable: false, meaningfulChars: 0, reason: 'empty' };
  }

  const meaningfulMatches = cleaned.match(/[\p{L}\p{N}]/gu) || [];
  const meaningfulChars = meaningfulMatches.length;

  const garbageMatches = cleaned.match(/[\uFFFD\u0000-\u001F]/g) || [];
  if (garbageMatches.length > meaningfulChars * 0.25) {
    return { isUsable: false, meaningfulChars, reason: 'corrupted-encoding' };
  }

  if (meaningfulChars < 18) {
    return { isUsable: false, meaningfulChars, reason: 'insufficient-text' };
  }

  return { isUsable: true, meaningfulChars, reason: 'ok' };
}

export function reconstructTextOrder(items = []) {
  if (!Array.isArray(items) || items.length === 0) return '';
  const parts = [];
  let lastY = null;

  for (const item of items) {
    const str = item?.str ?? '';
    if (!str) continue;
    const y = Array.isArray(item.transform) ? item.transform[5] : null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 18) {
      parts.push('\n');
    } else if (parts.length > 0 && !parts[parts.length - 1].endsWith(' ') && !parts[parts.length - 1].endsWith('\n') && !str.startsWith(' ')) {
      parts.push(' ');
    }
    parts.push(str);
    if (y !== null) lastY = y;
    if (item.hasEOL) parts.push('\n');
  }

  return sanitizeExtractedText(parts.join(''));
}

function applyViewportToItemTransform(vpTransform, itemTransform) {
  const m = Array.isArray(vpTransform) && vpTransform.length >= 6 ? vpTransform : [1, 0, 0, -1, 0, 800];
  const t = Array.isArray(itemTransform) && itemTransform.length >= 6 ? itemTransform : [1, 0, 0, 1, 0, 0];
  const x = m[0] * t[4] + m[2] * t[5] + m[4];
  const y = m[1] * t[4] + m[3] * t[5] + m[5];
  const fontH = Math.max(6, Math.hypot(m[0] * t[2] + m[2] * t[3], m[1] * t[2] + m[3] * t[3]));
  return { x, y, fontH };
}

/**
 * Reorder out-of-reading-order PDF text items (common in OCR/re-typeset novels)
 * into clean visual line bands (top-to-bottom, left-to-right) so browser DOM
 * text selection never jumps erratically across unrelated paragraphs.
 */
export function normalizeTextContentForSelection(textContent, viewport = null) {
  const items = textContent?.items;
  if (!Array.isArray(items) || items.length < 2) return textContent;
  if (items.some((it) => !it || it.str === undefined)) {
    return textContent;
  }

  const vpTransform = viewport?.transform || null;
  const pageScale = Math.max(0.25, Number(viewport?.scale) || 1);
  const entries = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it.str) continue;
    const { x, y, fontH } = applyViewportToItemTransform(vpTransform, it.transform);
    const w = Math.max(0, (Number(it.width) || 0) * pageScale);
    entries.push({ item: it, idx: i, x, y, w, fontH });
  }
  if (entries.length < 2) return textContent;

  let backwardY = 0;
  let backwardXSameLine = 0;
  for (let i = 1; i < entries.length; i++) {
    const prev = entries[i - 1];
    const curr = entries[i];
    const tol = Math.max(4, Math.min(prev.fontH, curr.fontH) * 0.55);
    if (curr.y < prev.y - tol) {
      backwardY += 1;
    } else if (
      Math.abs(curr.y - prev.y) <= tol &&
      curr.item.dir !== 'rtl' &&
      curr.x < prev.x - 6
    ) {
      backwardXSameLine += 1;
    }
  }

  if (backwardY === 0 && backwardXSameLine === 0) {
    return textContent;
  }

  const groupIntoLines = (bucket) => {
    const byY = [...bucket].sort((a, b) => a.y - b.y || a.x - b.x || a.idx - b.idx);
    const lines = [];
    for (const entry of byY) {
      const lastLine = lines[lines.length - 1];
      const tol = lastLine ? Math.max(4, Math.min(lastLine.fontH, entry.fontH) * 0.55) : 0;
      if (lastLine && Math.abs(entry.y - lastLine.y) <= tol) {
        lastLine.items.push(entry);
        const n = lastLine.items.length;
        lastLine.y = (lastLine.y * (n - 1) + entry.y) / n;
      } else {
        lines.push({ y: entry.y, fontH: entry.fontH, items: [entry] });
      }
    }
    return lines;
  };

  const pageWidth = Number(viewport?.width) || Math.max(...entries.map((e) => e.x + e.w), 600);
  const midX = pageWidth * 0.5;
  const fullLines = groupIntoLines(entries);
  let bridgingMidLines = 0;
  let splitGutterLines = 0;
  for (const line of fullLines) {
    const nonSpace = line.items.filter((e) => e.item.str.trim()).sort((a, b) => a.x - b.x);
    if (nonSpace.length === 0) continue;
    const minGutter = Math.max(22, line.fontH * 1.8);
    let spansMid = nonSpace.some((e) => e.x < midX - 6 && e.x + e.w > midX + 6);
    if (!spansMid) {
      for (let k = 1; k < nonSpace.length; k++) {
        const prev = nonSpace[k - 1];
        const next = nonSpace[k];
        const prevRight = prev.x + prev.w;
        if (prevRight <= midX + 6 && next.x >= midX - 6) {
          if (next.x - prevRight <= minGutter) {
            spansMid = true;
          } else {
            splitGutterLines += 1;
          }
          break;
        }
      }
    }
    if (spansMid) bridgingMidLines += 1;
  }

  const isTwoColumn = splitGutterLines >= 4 && bridgingMidLines <= 1;

  const sortBucketIntoLines = (bucket) => {
    const lines = groupIntoLines(bucket);
    const out = [];
    for (const line of lines) {
      const rtlCount = line.items.filter((e) => e.item.dir === 'rtl').length;
      const isRtlLine = rtlCount > line.items.length / 2;
      line.items.sort((a, b) => (isRtlLine ? b.x - a.x : a.x - b.x) || a.idx - b.idx);
      const lineHadEol = line.items.some((e) => e.item.hasEOL);
      for (let i = 0; i < line.items.length; i++) {
        const orig = line.items[i].item;
        out.push({
          ...orig,
          hasEOL: i === line.items.length - 1 ? lineHadEol : false
        });
      }
    }
    return out;
  };

  const sortedItems = isTwoColumn
    ? [
        ...sortBucketIntoLines(entries.filter((e) => e.x + e.w * 0.5 <= midX)),
        ...sortBucketIntoLines(entries.filter((e) => e.x + e.w * 0.5 > midX))
      ]
    : sortBucketIntoLines(entries);

  return {
    ...textContent,
    items: sortedItems
  };
}

export class TextExtractor {
  constructor() {
    this.pageTextCache = new Map();
  }

  clear() {
    this.pageTextCache.clear();
  }

  invalidatePage(pageNum) {
    this.pageTextCache.delete(pageNum);
  }

  setOcrResult(pageNum, ocrRecord, precomputedDetection = null) {
    const cleanText = sanitizeExtractedText(ocrRecord?.text || '');
    if (!cleanText || !evaluateTextUsability(cleanText).isUsable) return null;
    const detection = precomputedDetection || detectTextLanguage(cleanText, { level: 'page' });
    const cleanRecord = { ...ocrRecord, text: cleanText };
    const merged = {
      pageNum,
      text: cleanText,
      isUsable: true,
      needsOcr: false,
      source: 'ocr-cache',
      ocrMetadata: cleanRecord,
      detection
    };
    this.pageTextCache.set(pageNum, merged);
    return merged;
  }

  evictFarPages(centerPage, radius = 20) {
    if (stateManager.getState().activeFormat === 'EPUB') return;
    if (this.pageTextCache.size <= 30) return;
    for (const pageNum of Array.from(this.pageTextCache.keys())) {
      if (Math.abs(pageNum - centerPage) > radius) {
        this.pageTextCache.delete(pageNum);
      }
    }
  }

  async extractPage(pdfDoc, documentIdOrName, pageNum, options = {}) {
    const { skipOcrFallback = false, ocrLangConfig = null } = options;

    if (this.pageTextCache.has(pageNum)) {
      const cached = this.pageTextCache.get(pageNum);
      if (!skipOcrFallback || cached.source === 'native') {
        return cached;
      }
    }

    if (!pdfDoc) {
      return { pageNum, text: '', isUsable: false, needsOcr: true, source: 'none', detection: null };
    }

    const startTs = performance.now();
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    perfMonitor.recordTextExtract(performance.now() - startTs);

    if (typeof page.cleanup === 'function') {
      try {
        page.cleanup();
      } catch {
        // Ignore
      }
    }

    const nativeText = reconstructTextOrder(textContent.items);
    const usability = evaluateTextUsability(nativeText);

    if (usability.isUsable) {
      const detection = detectTextLanguage(nativeText, { level: 'page' });
      const record = {
        pageNum,
        text: nativeText,
        isUsable: true,
        needsOcr: false,
        source: 'native',
        detection
      };
      this.pageTextCache.set(pageNum, record);
      return record;
    }

    if (!skipOcrFallback) {
      const state = stateManager.getState();
      const docKey = documentIdOrName || state.documentId || state.pdfName || 'doc';
      const pref = ocrLangConfig || state.ocr?.languageConfig || state.ocrLanguage || 'auto';
      const resolved = resolveOcrModel(pref, {
        sourceLanguage: state.sourceLanguage,
        detectedPageLanguage: state.detectedDocLanguage?.perPage?.[pageNum] || (state.detectedDocLanguage?.isMixed ? null : state.detectedDocLanguage)
      });

      const pageMetaLang = state.ocr?.pageMetadata?.[pageNum]?.languageConfig;
      let ocrRecord = null;
      if (pref === 'auto') {
        ocrRecord =
          (pageMetaLang && (await ocrCache.get(docKey, pageNum, pageMetaLang, state.pdfName))) ||
          (resolved.traineddata && !resolved.uncertainDefault && (await ocrCache.get(docKey, pageNum, resolved.traineddata, state.pdfName))) ||
          (await ocrCache.get(docKey, pageNum, 'auto', state.pdfName)) ||
          (resolved.traineddata && (await ocrCache.get(docKey, pageNum, resolved.traineddata, state.pdfName)));
      } else if (resolved.traineddata) {
        ocrRecord = await ocrCache.get(docKey, pageNum, resolved.traineddata, state.pdfName);
      }

      if (ocrRecord && ocrRecord.text && evaluateTextUsability(ocrRecord.text).isUsable) {
        return this.setOcrResult(pageNum, ocrRecord);
      }
    }

    return {
      pageNum,
      text: nativeText,
      isUsable: false,
      needsOcr: true,
      source: 'none',
      reason: usability.reason,
      detection: null
    };
  }
}

export const textExtractor = new TextExtractor();
