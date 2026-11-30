/**
 * BoiPoka Studio v7 — Hybrid PDF Text Extractor & Usability Evaluator
 * Preserves reading order, detects scanned/empty pages, and merges OCR results cleanly.
 */

import { detectTextLanguage } from '../language/languageDetector.js';
import { ocrCache } from '../ocr/ocrCache.js';
import { perfMonitor } from '../utils/performance.js';

/**
 * Evaluate whether native PDF.js text is meaningful or indicates a scanned/image page.
 * @param {string} text
 * @returns {{ isUsable: boolean, meaningfulChars: number, reason: string }}
 */
export function evaluateTextUsability(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) {
    return { isUsable: false, meaningfulChars: 0, reason: 'empty' };
  }

  // Count meaningful Unicode letters/digits across all scripts (ignoring artifacts/replacement chars)
  const meaningfulMatches = cleaned.match(/[\p{L}\p{N}]/gu) || [];
  const meaningfulChars = meaningfulMatches.length;

  // Detect PDF font encoding garbage (high ratio of replacement chars or isolated symbols)
  const garbageMatches = cleaned.match(/[\uFFFD\u0000-\u001F]/g) || [];
  if (garbageMatches.length > meaningfulChars * 0.25) {
    return { isUsable: false, meaningfulChars, reason: 'corrupted-encoding' };
  }

  if (meaningfulChars < 18) {
    return { isUsable: false, meaningfulChars, reason: 'insufficient-text' };
  }

  return { isUsable: true, meaningfulChars, reason: 'ok' };
}

/**
 * Reconstruct readable lines & paragraph boundaries from PDF.js textContent items.
 * @param {Array} items
 * @returns {string}
 */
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

  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export class TextExtractor {
  constructor() {
    this.pageTextCache = new Map();
  }

  clear() {
    this.pageTextCache.clear();
  }

  evictFarPages(centerPage, radius = 20) {
    if (this.pageTextCache.size <= 30) return;
    for (const pageNum of Array.from(this.pageTextCache.keys())) {
      if (Math.abs(pageNum - centerPage) > radius) {
        this.pageTextCache.delete(pageNum);
      }
    }
  }

  async extractPage(pdfDoc, pdfName, pageNum, options = {}) {
    const { skipOcrFallback = false, ocrLangConfig = 'auto' } = options;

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
      const ocrRecord = await ocrCache.get(pdfName, pageNum, ocrLangConfig);
      if (ocrRecord && ocrRecord.text && evaluateTextUsability(ocrRecord.text).isUsable) {
        const detection = detectTextLanguage(ocrRecord.text, { level: 'page' });
        const merged = {
          pageNum,
          text: ocrRecord.text,
          isUsable: true,
          needsOcr: false,
          source: 'ocr-cache',
          ocrMetadata: ocrRecord,
          detection
        };
        this.pageTextCache.set(pageNum, merged);
        return merged;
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
