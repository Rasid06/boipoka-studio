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

export function cleanJoinedSelectionString(raw) {
  let text = sanitizeExtractedText(String(raw || ''));
  if (!text) return '';
  // Rejoin hyphenated line breaks across wrapped lines (keep compound hyphens without whitespace)
  text = text.replace(/(\p{L})-\s+(\p{Ll})/gu, '$1$2');
  text = text.replace(/([A-Za-z])-\s+([a-z])/g, '$1$2');
  // Normalize whitespace
  text = text.replace(/\s+/g, ' ').trim();
  // Ensure space after sentence/clause punctuation if merged across spans (e.g., "eyes,both" -> "eyes, both")
  text = text.replace(/([.,!?;:])([A-Za-z])/g, '$1 $2');
  return text;
}

/**
 * Geometry-aware DOM Selection reader: walks intersecting text nodes in Range,
 * inserts spaces across visual line wraps (>4px vertical diff) and word gaps (>2px horizontal diff),
 * rejoins hyphenated breaks, and cleans punctuation spacing.
 */
export function getCleanSelectionText(selection) {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return '';
  const range = selection.getRangeAt(0);
  if (!range || range.collapsed) return '';

  if (
    range.startContainer === range.endContainer &&
    range.startContainer?.nodeType === 3
  ) {
    const raw = (range.startContainer.nodeValue || '').slice(range.startOffset, range.endOffset);
    return cleanJoinedSelectionString(raw);
  }

  const root =
    range.commonAncestorContainer?.nodeType === 1
      ? range.commonAncestorContainer
      : range.commonAncestorContainer?.parentElement || (typeof document !== 'undefined' ? document.body : null);
  if (!root || typeof document === 'undefined' || typeof document.createTreeWalker !== 'function') {
    return cleanJoinedSelectionString(selection.toString());
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  const parts = [];
  let prevRect = null;
  let lastCharWasSpace = true;

  let node;
  while ((node = walker.nextNode())) {
    if (typeof range.intersectsNode === 'function' && !range.intersectsNode(node)) {
      continue;
    }
    const parentEl = node.parentElement;
    if (parentEl && (parentEl.closest('.endOfContent') || parentEl.closest('.pdf-page-badge'))) {
      continue;
    }

    const fullText = node.nodeValue || '';
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : fullText.length;
    const slice = fullText.slice(start, end);
    if (!slice) continue;

    let rect = null;
    try {
      const subRange = document.createRange();
      subRange.setStart(node, start);
      subRange.setEnd(node, end);
      const r = subRange.getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) rect = r;
    } catch {
      // Fallback to parent rect
    }
    if (!rect) {
      const pr = parentEl?.getBoundingClientRect?.();
      if (pr && (pr.width > 0 || pr.height > 0)) rect = pr;
    }

    if (parts.length > 0 && rect && prevRect) {
      const startsWithSpace = /^\s/.test(slice);
      const lineWrapped = Math.abs(rect.top - prevRect.top) > 4;
      const wordGapped = rect.left - prevRect.right > 2;
      if (!lastCharWasSpace && !startsWithSpace && (lineWrapped || wordGapped)) {
        parts.push(' ');
      }
    }

    parts.push(slice);
    lastCharWasSpace = /\s$/.test(slice);
    if (rect) prevRect = rect;
  }

  const joined = parts.join('');
  return joined ? cleanJoinedSelectionString(joined) : cleanJoinedSelectionString(selection.toString());
}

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

  _findContextSentence(textLayer, queryText, maxSideChars = 150) {
    try {
      if (!textLayer || !queryText) return '';
      const spans = textLayer.querySelectorAll('span');
      const rawLayerText = spans && spans.length > 0
        ? Array.from(spans).map((s) => s.textContent || '').join(' ')
        : (textLayer.innerText || textLayer.textContent || '');
      const fullText = sanitizeExtractedText(rawLayerText).replace(/\s+/g, ' ').trim();
      if (!fullText) return '';

      const idx = fullText.toLowerCase().indexOf(queryText.toLowerCase());
      if (idx === -1) return '';

      let s = idx;
      while (s > 0 && !/[।.!?؟。！？]/.test(fullText[s - 1]) && idx - s < maxSideChars) s--;
      let eIdx = idx + queryText.length;
      while (eIdx < fullText.length && !/[।.!?؟。！？]/.test(fullText[eIdx]) && eIdx - (idx + queryText.length) < maxSideChars) eIdx++;
      if (eIdx < fullText.length && /[।.!?؟。！？]/.test(fullText[eIdx])) eIdx++;
      return fullText.slice(s, eIdx).trim();
    } catch {
      return '';
    }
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
      const selected = getCleanSelectionText(selection);
      return this._findContextSentence(textLayer, selected, 160);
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

    // Merge split kerning spans on the same visual line (e.g. <span>gr</span><span>abbed</span>)
    const layerEl = parentEl.closest('.textLayer') || parentEl.closest('.ocrTextOverlay');
    if (layerEl && layerEl.classList.contains('textLayer') && typeof document.createTreeWalker === 'function') {
      let hitRect = parentEl.getBoundingClientRect();
      try {
        const caretRange = document.createRange();
        caretRange.setStart(textNode, Math.min(offset, str.length));
        caretRange.setEnd(textNode, Math.min(str.length, Math.max(offset + 1, Math.min(offset, str.length))));
        const cr = caretRange.getBoundingClientRect();
        if (cr && (cr.width > 0 || cr.height > 0)) hitRect = cr;
      } catch {
        // Use parent rect
      }

      const lineTol = Math.max(4, (hitRect.height || 14) * 0.6);
      const lineNodes = [];
      const walker = document.createTreeWalker(layerEl, NodeFilter.SHOW_TEXT, null);
      let n;
      while ((n = walker.nextNode())) {
        const val = n.nodeValue || '';
        if (!val) continue;
        const p = n.parentElement;
        if (p && (p.closest('.endOfContent') || p.closest('.pdf-page-badge'))) continue;
        const r = p?.getBoundingClientRect?.();
        if (!r || (r.width === 0 && r.height === 0)) continue;
        if (Math.abs(r.top - hitRect.top) <= lineTol) {
          lineNodes.push({ node: n, text: val, rect: r, rtl: p?.dir === 'rtl' });
        }
      }

      if (lineNodes.length > 0 && lineNodes.some((x) => x.node === textNode)) {
        const isRtlLine = lineNodes.filter((x) => x.rtl).length > lineNodes.length / 2;
        lineNodes.sort((a, b) => (isRtlLine ? b.rect.left - a.rect.left : a.rect.left - b.rect.left));

        let mergedLine = '';
        const segments = [];
        let mergedOffset = -1;
        let prevRect = null;
        let prevEndsSpace = true;

        for (const item of lineNodes) {
          if (mergedLine.length > 0 && prevRect) {
            const startsSpace = /^\s/.test(item.text);
            const gap = isRtlLine ? prevRect.left - item.rect.right : item.rect.left - prevRect.right;
            if (!prevEndsSpace && !startsSpace && gap > 2.2) {
              mergedLine += ' ';
            }
          }
          const segStart = mergedLine.length;
          if (item.node === textNode) {
            mergedOffset = segStart + Math.max(0, Math.min(offset, item.text.length));
          }
          mergedLine += item.text;
          const segEnd = mergedLine.length;
          segments.push({ node: item.node, start: segStart, end: segEnd });
          prevRect = item.rect;
          prevEndsSpace = /\s$/.test(item.text);
        }

        if (mergedOffset >= 0) {
          const hitToken = extractWordAroundOffset(mergedLine, mergedOffset, langHint);
          if (!hitToken) return null;
          const { word, start, end } = hitToken;

          let range = null;
          let rect = hitRect;
          const startSeg = segments.find((s) => start >= s.start && start < s.end) || segments[0];
          const endSeg = segments.find((s) => end > s.start && end <= s.end) || segments[segments.length - 1];
          if (startSeg && endSeg) {
            try {
              range = document.createRange();
              range.setStart(startSeg.node, Math.max(0, start - startSeg.start));
              range.setEnd(endSeg.node, Math.max(0, end - endSeg.start));
              const r = range.getBoundingClientRect();
              if (r && (r.width > 0 || r.height > 0)) rect = r;
            } catch {
              range = null;
            }
          }

          const contextSentence = this._findContextSentence(layerEl, word, 150);
          return { word, contextSentence, rect, range };
        }
      }
    }

    const hitToken = extractWordAroundOffset(str, offset, langHint);
    if (!hitToken) return null;
    const { word, start, end } = hitToken;

    let rect = parentEl.getBoundingClientRect();
    let range = null;
    try {
      const wordRange = document.createRange();
      wordRange.setStart(textNode, start);
      wordRange.setEnd(textNode, end);
      range = wordRange;
      const r = wordRange.getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) rect = r;
    } catch {
      // Fallback to parent rect
    }

    const contextSentence = this._findContextSentence(layerEl, word, 150);
    return { word, contextSentence, rect, range };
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

      const selectedText = getCleanSelectionText(selection);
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
      eventBus.emit('selection:text', { text: selectedText, contextSentence, rect });
    }, delay);
  }
}

export const selectionManager = new SelectionManager();
