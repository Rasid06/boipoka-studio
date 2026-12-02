/**
 * BoiPoka Studio v7 — PDF Text Selection & Mobile 1-Tap Word Extraction
 * Supports both Latin/English and Bengali Unicode script tokens.
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { normalizeWordToken } from '../utils/helpers.js';
import { sanitizeExtractedText } from './textExtractor.js';

const WORD_CHAR_RE = /[\p{L}\p{M}'-]/u;
const CJK_CHAR_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\u31F0-\u31FF]/;
const KANA_RE = /[\u3040-\u30FF\u31F0-\u31FF]/;

/**
 * Extract a single word token at a given character offset, using Intl.Segmenter
 * for CJK/Japanese text so tapping does not select an entire clause.
 */
export function extractWordAroundOffset(text, rawOffset = 0, langHint = null) {
  const str = String(text || '');
  if (!str.trim()) return null;

  let offset = Math.max(0, Math.min(Number(rawOffset) || 0, Math.max(0, str.length - 1)));

  if (CJK_CHAR_RE.test(str[offset]) || (offset > 0 && CJK_CHAR_RE.test(str[offset - 1]) && !WORD_CHAR_RE.test(str[offset]))) {
    if (!CJK_CHAR_RE.test(str[offset]) && offset > 0) offset -= 1;
    const isJa = langHint === 'ja' || KANA_RE.test(str);
    const segLang = isJa ? 'ja' : 'zh';

    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      try {
        const segmenter = new Intl.Segmenter(segLang, { granularity: 'word' });
        for (const seg of segmenter.segment(str)) {
          const segStart = seg.index;
          const segEnd = segStart + seg.segment.length;
          if (offset >= segStart && offset < segEnd) {
            if (!seg.isWordLike && !CJK_CHAR_RE.test(seg.segment)) return null;
            const cleaned = normalizeWordToken(seg.segment) || seg.segment.trim();
            if (!cleaned) return null;
            return { word: cleaned, start: segStart, end: segEnd, isCjk: true };
          }
        }
      } catch {
        // Fallback below
      }
    }

    // Minimal safe fallback when Intl.Segmenter is unavailable
    const ch = str[offset];
    if (!ch || !CJK_CHAR_RE.test(ch)) return null;
    return { word: ch, start: offset, end: offset + 1, isCjk: true };
  }

  let start = offset;
  let end = start;
  if (!WORD_CHAR_RE.test(str[start])) {
    if (start > 0 && WORD_CHAR_RE.test(str[start - 1])) {
      start -= 1;
      end = start;
    } else if (start + 1 < str.length && WORD_CHAR_RE.test(str[start + 1])) {
      start += 1;
      end = start;
    }
  }
  if (!WORD_CHAR_RE.test(str[start])) return null;

  while (start > 0 && WORD_CHAR_RE.test(str[start - 1])) start -= 1;
  while (end < str.length && WORD_CHAR_RE.test(str[end])) end += 1;

  const word = normalizeWordToken(str.slice(start, end));
  if (!word || word.length < 2) return null;
  return { word, start, end, isCjk: false };
}

export class SelectionManager {
  constructor() {
    this.containerEl = null;
    this.selectionDebounceTimer = null;
    this.lastSignature = '';
    this.lastTimestamp = 0;
  }

  bindContainer(containerEl) {
    this.containerEl = containerEl;
  }

  extractSurroundingContext(selection) {
    try {
      const anchorNode = selection.anchorNode;
      if (!anchorNode) return '';
      const pageWrapper = anchorNode.nodeType === 1
        ? anchorNode.closest('.pdf-page-wrapper')
        : anchorNode.parentElement?.closest('.pdf-page-wrapper');
      if (!pageWrapper) return '';

      const textLayer = pageWrapper.querySelector('.textLayer') || pageWrapper.querySelector('.ocrTextOverlay');
      if (!textLayer) return '';
      const spans = textLayer.querySelectorAll('span');
      const rawLayerText = spans.length > 0
        ? Array.from(spans).map((s) => s.textContent || '').join(' ')
        : (textLayer.innerText || textLayer.textContent || '');
      const fullText = sanitizeExtractedText(rawLayerText).replace(/\s+/g, ' ').trim();
      const selected = selection.toString().trim();
      if (!fullText || !selected) return '';

      const idx = fullText.toLowerCase().indexOf(selected.toLowerCase());
      if (idx === -1) return '';

      let start = idx;
      while (start > 0 && !/[।.!?؟。！？]/.test(fullText[start - 1]) && idx - start < 160) start--;
      let end = idx + selected.length;
      while (end < fullText.length && !/[।.!?؟。！？]/.test(fullText[end]) && end - (idx + selected.length) < 160) end++;
      if (end < fullText.length && /[।.!?؟。！？]/.test(fullText[end])) end++;
      return fullText.slice(start, end).trim();
    } catch {
      return '';
    }
  }

  extractWordAtTapPoint(clientX, clientY) {
    if (!this.containerEl || typeof document === 'undefined') return null;

    let textNode = null;
    let offset = 0;

    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(clientX, clientY);
      if (pos && pos.offsetNode && pos.offsetNode.nodeType === Node.TEXT_NODE) {
        textNode = pos.offsetNode;
        offset = pos.offset;
      }
    } else if (document.caretRangeFromPoint) {
      const range = document.caretRangeFromPoint(clientX, clientY);
      if (range && range.startContainer && range.startContainer.nodeType === Node.TEXT_NODE) {
        textNode = range.startContainer;
        offset = range.startOffset;
      }
    }

    if (!textNode) {
      const hitEl = document.elementFromPoint(clientX, clientY);
      if (
        hitEl &&
        (hitEl.closest('.textLayer') || hitEl.closest('.ocrTextOverlay')) &&
        hitEl.firstChild?.nodeType === Node.TEXT_NODE
      ) {
        textNode = hitEl.firstChild;
        offset = Math.floor((textNode.textContent || '').length / 2);
      }
    }

    if (!textNode) return null;
    const parentEl = textNode.parentElement;
    if (
      !parentEl ||
      (!parentEl.closest('.textLayer') && !parentEl.closest('.ocrTextOverlay')) ||
      !this.containerEl.contains(parentEl)
    ) {
      return null;
    }

    const str = textNode.textContent || '';
    const state = stateManager.getState();
    const langHint =
      state.sourceLanguage !== 'auto'
        ? state.sourceLanguage
        : state.detectedDocLanguage?.perPage?.[state.currentPage]?.language || state.detectedDocLanguage?.language;
    const hitToken = extractWordAroundOffset(str, offset, langHint);
    if (!hitToken) return null;
    const { word, start, end } = hitToken;

    let rect = parentEl.getBoundingClientRect();
    try {
      const wordRange = document.createRange();
      wordRange.setStart(textNode, start);
      wordRange.setEnd(textNode, end);
      const r = wordRange.getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) rect = r;
    } catch {
      // Fallback to parent rect
    }

    let contextSentence = '';
    try {
      const textLayer = parentEl.closest('.textLayer') || parentEl.closest('.ocrTextOverlay');
      const spans = textLayer?.querySelectorAll('span');
      const rawLayerText = spans && spans.length > 0
        ? Array.from(spans).map((s) => s.textContent || '').join(' ')
        : (textLayer?.innerText || textLayer?.textContent || '');
      const fullText = sanitizeExtractedText(rawLayerText).replace(/\s+/g, ' ').trim();
      const idx = fullText.toLowerCase().indexOf(word.toLowerCase());
      if (idx !== -1) {
        let s = idx;
        while (s > 0 && !/[।.!?؟。！？]/.test(fullText[s - 1]) && idx - s < 150) s--;
        let eIdx = idx + word.length;
        while (eIdx < fullText.length && !/[।.!?؟。！？]/.test(fullText[eIdx]) && eIdx - (idx + word.length) < 150) eIdx++;
        if (eIdx < fullText.length && /[।.!?؟。！？]/.test(fullText[eIdx])) eIdx++;
        contextSentence = fullText.slice(s, eIdx).trim();
      }
    } catch {
      contextSentence = '';
    }

    return { word, contextSentence, rect };
  }

  handleSelection(fromSelectionChange = false) {
    const state = stateManager.getState();
    if (!state.pdfDoc || !this.containerEl) return;

    const delay = fromSelectionChange ? 420 : 35;
    clearTimeout(this.selectionDebounceTimer);

    this.selectionDebounceTimer = setTimeout(() => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        eventBus.emit('selection:cleared');
        return;
      }

      const selectedText = selection.toString().trim();
      if (!selectedText || selectedText.length < 2) {
        eventBus.emit('selection:cleared');
        return;
      }

      const anchorEl =
        selection.anchorNode?.nodeType === 1
          ? selection.anchorNode
          : selection.anchorNode?.parentElement;
      if (!anchorEl || !this.containerEl.contains(anchorEl)) return;

      let rect = null;
      try {
        rect = selection.getRangeAt(0).getBoundingClientRect();
      } catch {
        return;
      }
      if (!rect || (rect.width === 0 && rect.height === 0)) return;

      const now = Date.now();
      const sig = `${selectedText}|${Math.round(rect.left)}|${Math.round(rect.top)}`;
      if (sig === this.lastSignature && now - this.lastTimestamp < 650) {
        return;
      }
      this.lastSignature = sig;
      this.lastTimestamp = now;

      const contextSentence = sanitizeExtractedText(this.extractSurroundingContext(selection));
      const cleanSelected = sanitizeExtractedText(selectedText) || selectedText;
      eventBus.emit('selection:text', { text: cleanSelected, contextSentence, rect });
    }, delay);
  }
}

export const selectionManager = new SelectionManager();
