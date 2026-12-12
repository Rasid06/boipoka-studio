/**
 * BoiPoka Studio v13 — PDF Text Selection & Mobile 1-Tap Word Extraction
 * Supports both Latin/English and Bengali Unicode script tokens.
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { SELECTION_DEBOUNCE_MS } from '../translation/lookupHistory.js';
import { normalizeWordToken } from '../utils/helpers.js';
import { sanitizeExtractedText } from './textExtractor.js';

const LETTER_MARK_RE = /[\p{L}\p{M}]/u;
const APOSTROPHE_RE = /['\u2018\u2019\u02BC\u2032]/;
const SINGLE_HYPHEN_RE = /[-\u2010\u2011]/;
const CJK_CHAR_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\u31F0-\u31FF]/;
const KANA_RE = /[\u3040-\u30FF\u31F0-\u31FF]/;

function isWordConnectorAt(str, idx) {
  if (idx <= 0 || idx + 1 >= str.length) return false;
  const ch = str[idx];
  if (!APOSTROPHE_RE.test(ch) && !SINGLE_HYPHEN_RE.test(ch)) return false;
  return LETTER_MARK_RE.test(str[idx - 1]) && LETTER_MARK_RE.test(str[idx + 1]);
}

function isWordCharAt(str, idx) {
  if (idx < 0 || idx >= str.length) return false;
  return LETTER_MARK_RE.test(str[idx]) || isWordConnectorAt(str, idx);
}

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
 * Merge contiguous character/span rects on the same visual line into smooth
 * highlight rectangles without extending outside the actual selected bounds.
 */
export function mergeSelectionRects(rects = []) {
  const valid = rects
    .filter((r) => r && Number.isFinite(r.left) && Number.isFinite(r.top) && r.width > 0.4 && r.height > 1)
    .map((r) => ({
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
      right: r.left + r.width,
      bottom: r.top + r.height
    }));
  if (valid.length === 0) return [];

  valid.sort((a, b) => a.top - b.top || a.left - b.left);

  const lines = [];
  for (const r of valid) {
    const lastLine = lines[lines.length - 1];
    if (lastLine) {
      const tolTop = Math.max(4, Math.min(lastLine.height, r.height) * 0.55);
      const tolBottom = Math.max(6, Math.min(lastLine.height, r.height) * 0.75);
      if (Math.abs(r.top - lastLine.top) <= tolTop && Math.abs(r.bottom - lastLine.bottom) <= tolBottom) {
        lastLine.rects.push(r);
        lastLine.top = Math.min(lastLine.top, r.top);
        lastLine.bottom = Math.max(lastLine.bottom, r.bottom);
        lastLine.height = lastLine.bottom - lastLine.top;
        continue;
      }
    }
    lines.push({ top: r.top, bottom: r.bottom, height: r.height, rects: [r] });
  }

  const merged = [];
  for (const line of lines) {
    line.rects.sort((a, b) => a.left - b.left);
    let cur = { ...line.rects[0] };
    for (let i = 1; i < line.rects.length; i++) {
      const next = line.rects[i];
      const maxWordGap = Math.max(10, Math.min(cur.height, next.height) * 0.65);
      if (next.left - cur.right <= maxWordGap) {
        cur.right = Math.max(cur.right, next.right);
        cur.top = Math.min(cur.top, next.top);
        cur.bottom = Math.max(cur.bottom, next.bottom);
        cur.width = cur.right - cur.left;
        cur.height = cur.bottom - cur.top;
      } else {
        merged.push({
          left: Math.round(cur.left * 10) / 10,
          top: Math.round(cur.top * 10) / 10,
          width: Math.round(cur.width * 10) / 10,
          height: Math.round(cur.height * 10) / 10
        });
        cur = { ...next };
      }
    }
    merged.push({
      left: Math.round(cur.left * 10) / 10,
      top: Math.round(cur.top * 10) / 10,
      width: Math.round(cur.width * 10) / 10,
      height: Math.round(cur.height * 10) / 10
    });
  }
  return merged;
}

function getLayerContainer(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  if (!el) return null;
  if (el.closest('.endOfContent') || el.closest('.pdf-page-badge') || el.closest('.bp-selection-layer')) {
    return null;
  }
  return el.closest('.textLayer') || el.closest('.ocrTextOverlay') || null;
}

/**
 * Single source of truth for PDF DOM selection inspection:
 * computes BOTH the geometry-cleaned selected text AND exact page-relative highlight
 * rectangles strictly from the intersecting Range text slices.
 */
export function inspectSelectionRange(selection, containerEl = null) {
  const empty = { valid: false, text: '', rectsByPage: new Map(), anchorRect: null };
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return empty;
  const range = selection.getRangeAt(0);
  if (!range || range.collapsed) return empty;

  const startLayer = getLayerContainer(range.startContainer);
  const endLayer = getLayerContainer(range.endContainer);
  if (containerEl) {
    const startInside = Boolean(startLayer && containerEl.contains(startLayer));
    const endInside = Boolean(endLayer && containerEl.contains(endLayer));
    if (!startInside && !endInside) return empty;
  }

  const root =
    range.commonAncestorContainer?.nodeType === 1
      ? range.commonAncestorContainer
      : range.commonAncestorContainer?.parentElement || (typeof document !== 'undefined' ? document.body : null);
  if (!root || typeof document === 'undefined' || typeof document.createTreeWalker !== 'function') {
    const fallbackText = cleanJoinedSelectionString(selection.toString());
    const valid = fallbackText.length >= 2 && /[\p{L}\p{N}]/u.test(fallbackText);
    return { valid, text: valid ? fallbackText : '', rectsByPage: new Map(), anchorRect: null };
  }

  const collectTextNodes = () => {
    if (range.startContainer === range.endContainer && range.startContainer?.nodeType === 3) {
      return [range.startContainer];
    }
    const list = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) {
      if (typeof range.intersectsNode === 'function' && !range.intersectsNode(n)) continue;
      list.push(n);
    }
    return list;
  };

  const parts = [];
  const rawRectsByPage = new Map();
  const wrapperRectCache = new Map();
  let prevRect = null;
  let lastCharWasSpace = true;

  for (const node of collectTextNodes()) {
    const layerEl = getLayerContainer(node);
    if (!layerEl) continue;
    if (containerEl && !containerEl.contains(layerEl)) continue;

    const fullText = node.nodeValue || '';
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : fullText.length;
    if (end <= start) continue;
    const slice = fullText.slice(start, end);
    if (!slice) continue;

    const parentEl = node.parentElement;
    const pageWrapper = layerEl.closest('.pdf-page-wrapper');
    let sliceBounds = null;
    let clientRects = [];

    try {
      const subRange = document.createRange();
      subRange.setStart(node, start);
      subRange.setEnd(node, end);
      clientRects = Array.from(subRange.getClientRects()).filter((r) => r && r.width > 0.4 && r.height > 1);
      const b = subRange.getBoundingClientRect();
      if (b && (b.width > 0 || b.height > 0)) sliceBounds = b;
    } catch {
      // Fallback below
    }

    if (!sliceBounds) {
      const pr = parentEl?.getBoundingClientRect?.();
      if (pr && (pr.width > 0 || pr.height > 0)) sliceBounds = pr;
    }
    if (clientRects.length === 0 && /\S/.test(slice) && sliceBounds && sliceBounds.width > 0.4 && sliceBounds.height > 1) {
      clientRects = [sliceBounds];
    }

    if (pageWrapper && clientRects.length > 0) {
      let wpRect = wrapperRectCache.get(pageWrapper);
      if (!wpRect) {
        wpRect = pageWrapper.getBoundingClientRect();
        wrapperRectCache.set(pageWrapper, wpRect);
      }
      const borderLeft = pageWrapper.clientLeft || 0;
      const borderTop = pageWrapper.clientTop || 0;
      let pageList = rawRectsByPage.get(pageWrapper);
      if (!pageList) {
        pageList = [];
        rawRectsByPage.set(pageWrapper, pageList);
      }
      for (const r of clientRects) {
        pageList.push({
          left: r.left - wpRect.left - borderLeft,
          top: r.top - wpRect.top - borderTop,
          width: r.width,
          height: Math.max(10, r.height)
        });
      }
    }

    if (parts.length > 0 && sliceBounds && prevRect) {
      const startsWithSpace = /^\s/.test(slice);
      const refH = Math.min(sliceBounds.height || 14, prevRect.height || 14) || 14;
      const lineWrapTol = Math.max(4, refH * 0.35);
      const wordGapTol = Math.max(1.8, Math.min(6.5, refH * 0.16));
      const lineWrapped = Math.abs(sliceBounds.top - prevRect.top) > lineWrapTol;
      const wordGapped = sliceBounds.left - prevRect.right > wordGapTol;
      if (!lastCharWasSpace && !startsWithSpace && (lineWrapped || wordGapped)) {
        parts.push(' ');
      }
    }

    parts.push(slice);
    lastCharWasSpace = /\s$/.test(slice);
    if (sliceBounds) prevRect = sliceBounds;
  }

  const text = cleanJoinedSelectionString(parts.join(''));
  const rectsByPage = new Map();
  for (const [pw, list] of rawRectsByPage.entries()) {
    const merged = mergeSelectionRects(list);
    if (merged.length > 0) rectsByPage.set(pw, merged);
  }

  let anchorRect = null;
  try {
    const r = range.getBoundingClientRect();
    if (r && (r.width > 0 || r.height > 0)) anchorRect = r;
  } catch {
    anchorRect = null;
  }

  const hasSingleScriptWord = CJK_CHAR_RE.test(text) || /[\u0980-\u09FF]/.test(text);
  const hasValidChars = (text.length >= 2 || hasSingleScriptWord) && /[\p{L}\p{N}]/u.test(text);
  const valid = hasValidChars && (!containerEl || rectsByPage.size > 0);
  return { valid, text: valid ? text : '', rectsByPage, anchorRect };
}

/**
 * Geometry-aware DOM Selection reader: walks intersecting text nodes in Range,
 * inserts spaces across visual line wraps (>4px vertical diff) and word gaps (>2px horizontal diff),
 * rejoins hyphenated breaks, and cleans punctuation spacing.
 */
export function getCleanSelectionText(selection, containerEl = null) {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return '';
  if (typeof document === 'undefined' || typeof document.createTreeWalker !== 'function') {
    return cleanJoinedSelectionString(selection.toString());
  }
  const range = selection.getRangeAt(0);
  const layer = getLayerContainer(range?.startContainer) || getLayerContainer(range?.endContainer);
  if (layer) {
    return inspectSelectionRange(selection, containerEl).text;
  }
  return cleanJoinedSelectionString(selection.toString());
}

/**
 * Extract a single word token at a given character offset, using Intl.Segmenter
 * for CJK/Japanese text so tapping does not select an entire clause.
 */
export function extractWordAroundOffset(text, rawOffset = 0, langHint = null) {
  const str = String(text || '');
  if (!str.trim()) return null;

  let offset = Math.max(0, Math.min(Number(rawOffset) || 0, Math.max(0, str.length - 1)));

  if (CJK_CHAR_RE.test(str[offset]) || (offset > 0 && CJK_CHAR_RE.test(str[offset - 1]) && !isWordCharAt(str, offset))) {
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
  if (!isWordCharAt(str, start)) {
    if (start > 0 && isWordCharAt(str, start - 1)) {
      start -= 1;
      end = start;
    } else if (start + 1 < str.length && isWordCharAt(str, start + 1)) {
      start += 1;
      end = start;
    }
  }
  if (!isWordCharAt(str, start)) return null;

  while (start > 0 && isWordCharAt(str, start - 1)) start -= 1;
  while (end < str.length && isWordCharAt(str, end)) end += 1;

  const word = normalizeWordToken(str.slice(start, end));
  if (!word || (word.length < 2 && !/[\u0980-\u09FF]/.test(word))) return null;
  return { word, start, end, isCjk: false };
}

function normalizeForIndexSearch(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
    .replace(/[\u2010\u2011]/g, '-');
}

export class SelectionManager {
  constructor() {
    this.containerEl = null;
    this.selectionDebounceTimer = null;
    this.lastSignature = '';
    this.lastTimestamp = 0;
    this.hasActiveTapHighlight = false;
  }

  bindContainer(containerEl) {
    this.containerEl = containerEl;
  }

  _makeSignature(text, rect) {
    const norm = normalizeWordToken(text)?.toLowerCase() || String(text || '').trim().toLowerCase();
    const lx = Math.round((rect?.left || 0) / 4) * 4;
    const ty = Math.round((rect?.top || 0) / 4) * 4;
    return `${norm}|${lx}|${ty}`;
  }

  recordTapLookup(word, rect) {
    this.lastSignature = this._makeSignature(word, rect);
    this.lastTimestamp = Date.now();
  }

  _buildLayerTextWithGeometry(textLayer) {
    const spans = Array.from(textLayer.querySelectorAll('span')).filter(
      (s) => !s.closest('.endOfContent') && !s.closest('.pdf-page-badge') && !s.closest('.bp-selection-layer')
    );
    if (spans.length === 0) {
      return cleanJoinedSelectionString(textLayer.innerText || textLayer.textContent || '');
    }

    let hasGeometry = false;
    const parts = [];
    let prevRect = null;
    let lastWasSpace = true;

    for (const sp of spans) {
      const txt = sp.textContent || '';
      if (!txt) continue;
      const r = sp.getBoundingClientRect?.();
      if (r && (r.width > 0 || r.height > 0)) {
        hasGeometry = true;
        if (parts.length > 0 && prevRect) {
          const startsWithSpace = /^\s/.test(txt);
          const refH = Math.min(r.height || 14, prevRect.height || 14) || 14;
          const lineWrapped = Math.abs(r.top - prevRect.top) > Math.max(4, refH * 0.35);
          const wordGapped = r.left - prevRect.right > Math.max(1.8, Math.min(6.5, refH * 0.16));
          if (!lastWasSpace && !startsWithSpace && (lineWrapped || wordGapped)) {
            parts.push(' ');
          }
        }
        prevRect = r;
      } else if (parts.length > 0 && !lastWasSpace && !/^\s/.test(txt)) {
        parts.push(' ');
      }
      parts.push(txt);
      lastWasSpace = /\s$/.test(txt);
    }

    if (!hasGeometry) {
      return cleanJoinedSelectionString(spans.map((s) => s.textContent || '').join(' '));
    }
    return cleanJoinedSelectionString(parts.join(''));
  }

  _findContextSentence(textLayer, queryText, maxSideChars = 150, anchorLineText = '') {
    try {
      if (!textLayer || !queryText) return '';
      const fullText = this._buildLayerTextWithGeometry(textLayer);
      if (!fullText) return '';

      const fullSearch = normalizeForIndexSearch(fullText);
      const querySearch = normalizeForIndexSearch(queryText);
      if (!querySearch) return '';

      let searchFrom = 0;
      if (anchorLineText) {
        const cleanAnchor = normalizeForIndexSearch(cleanJoinedSelectionString(anchorLineText));
        if (cleanAnchor.length >= querySearch.length) {
          const anchorIdx = fullSearch.indexOf(cleanAnchor);
          if (anchorIdx !== -1) searchFrom = Math.max(0, anchorIdx - 8);
        }
      }

      let idx = fullSearch.indexOf(querySearch, searchFrom);
      if (idx === -1 && searchFrom > 0) {
        idx = fullSearch.indexOf(querySearch);
      }
      if (idx === -1) return '';

      let s = idx;
      while (s > 0 && !/[।.!?؟。！？]/.test(fullText[s - 1]) && idx - s < maxSideChars) s--;
      let eIdx = idx + querySearch.length;
      while (
        eIdx < fullText.length &&
        !/[।.!?؟。！？]/.test(fullText[eIdx]) &&
        eIdx - (idx + querySearch.length) < maxSideChars
      ) {
        eIdx++;
      }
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
      const selected = getCleanSelectionText(selection, this.containerEl);
      return this._findContextSentence(textLayer, selected, 160);
    } catch {
      return '';
    }
  }

  _findBestCharOffsetInNode(textNode, clientX) {
    const val = textNode?.nodeValue || '';
    if (val.length <= 1 || typeof document === 'undefined') return 0;
    let bestIdx = 0;
    let bestDist = Infinity;
    const probe = document.createRange();
    for (let i = 0; i < val.length; i++) {
      try {
        probe.setStart(textNode, i);
        probe.setEnd(textNode, i + 1);
        const r = probe.getBoundingClientRect();
        if (!r || (r.width === 0 && r.height === 0)) continue;
        if (clientX >= r.left && clientX <= r.right) {
          return i;
        }
        const dist = clientX < r.left ? r.left - clientX : clientX - r.right;
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      } catch {
        // Ignore invalid offset
      }
    }
    return bestIdx;
  }

  _resolveTapTargetAtPoint(clientX, clientY) {
    const hitEl = document.elementFromPoint(clientX, clientY);
    if (!hitEl) return null;
    if (hitEl.closest('button, a, input, select, textarea, .pdf-page-badge')) return null;

    const pageWrapper = hitEl.closest('.pdf-page-wrapper');
    if (!pageWrapper || !this.containerEl.contains(pageWrapper)) return null;

    const layerEl =
      hitEl.closest('.ocrTextOverlay') ||
      hitEl.closest('.textLayer') ||
      pageWrapper.querySelector('.ocrTextOverlay') ||
      pageWrapper.querySelector('.textLayer');
    if (!layerEl || !this.containerEl.contains(layerEl)) return null;

    const isTextNodeNearPoint = (node) => {
      if (!node || node.nodeType !== Node.TEXT_NODE) return false;
      if (getLayerContainer(node) !== layerEl) return false;
      const r = node.parentElement?.getBoundingClientRect?.();
      if (!r || (r.width === 0 && r.height === 0)) return false;
      return clientX >= r.left - 6 && clientX <= r.right + 6 && clientY >= r.top - 7 && clientY <= r.bottom + 7;
    };

    let textNode = null;
    let offset = 0;

    if (typeof document.caretPositionFromPoint === 'function') {
      try {
        const pos = document.caretPositionFromPoint(clientX, clientY);
        if (pos && isTextNodeNearPoint(pos.offsetNode)) {
          textNode = pos.offsetNode;
          offset = pos.offset;
        }
      } catch {
        // Fallback below
      }
    }

    if (!textNode && typeof document.caretRangeFromPoint === 'function') {
      try {
        const cr = document.caretRangeFromPoint(clientX, clientY);
        if (cr && isTextNodeNearPoint(cr.startContainer)) {
          textNode = cr.startContainer;
          offset = cr.startOffset;
        }
      } catch {
        // Fallback below
      }
    }

    if (textNode) {
      const len = (textNode.nodeValue || '').length;
      offset = Math.max(0, Math.min(offset, Math.max(0, len - 1)));
      if (len > 1) {
        try {
          const check = document.createRange();
          check.setStart(textNode, offset);
          check.setEnd(textNode, Math.min(len, offset + 1));
          const cr = check.getBoundingClientRect();
          if (cr && cr.width > 0 && (clientX < cr.left - 6 || clientX > cr.right + 6)) {
            offset = this._findBestCharOffsetInNode(textNode, clientX);
          }
        } catch {
          // Keep caret offset
        }
      }
      return { textNode, offset, layerEl };
    }

    // Geometric scan fallback when caretPositionFromPoint lands on an Element or snaps to a distant line
    if (typeof document.createTreeWalker === 'function') {
      let bestNode = null;
      let bestScore = Infinity;
      const walker = document.createTreeWalker(layerEl, NodeFilter.SHOW_TEXT, null);
      let n;
      while ((n = walker.nextNode())) {
        if (!(n.nodeValue || '').trim()) continue;
        if (getLayerContainer(n) !== layerEl) continue;
        const r = n.parentElement?.getBoundingClientRect?.();
        if (!r || (r.width === 0 && r.height === 0)) continue;
        const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
        const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
        if (dx <= 6 && dy <= 7) {
          const score = dy * 2 + dx;
          if (score < bestScore) {
            bestScore = score;
            bestNode = n;
          }
        }
      }
      if (bestNode) {
        return {
          textNode: bestNode,
          offset: this._findBestCharOffsetInNode(bestNode, clientX),
          layerEl
        };
      }
    }

    return null;
  }

  extractWordAtTapPoint(clientX, clientY) {
    if (!this.containerEl || typeof document === 'undefined') return null;

    const resolved = this._resolveTapTargetAtPoint(clientX, clientY);
    if (!resolved) return null;
    const { textNode, offset, layerEl } = resolved;
    const parentEl = textNode.parentElement;
    if (!parentEl) return null;

    const str = textNode.textContent || '';
    const state = stateManager.getState();
    const langHint =
      state.sourceLanguage !== 'auto'
        ? state.sourceLanguage
        : state.detectedDocLanguage?.perPage?.[state.currentPage]?.language || state.detectedDocLanguage?.language;

    const isPointNearWordRect = (rect) => {
      if (!rect || (rect.width === 0 && rect.height === 0)) return true;
      return (
        clientX >= rect.left - 6 &&
        clientX <= rect.right + 6 &&
        clientY >= rect.top - 7 &&
        clientY <= rect.bottom + 7
      );
    };

    // Merge split kerning spans on the same visual line (e.g. <span>gr</span><span>abbed</span>)
    if (layerEl && typeof document.createTreeWalker === 'function') {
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
        if (getLayerContainer(n) !== layerEl) continue;
        const p = n.parentElement;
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
            const refH = Math.min(item.rect.height || 14, prevRect.height || 14) || 14;
            const gapTol = Math.max(1.8, Math.min(6.5, refH * 0.16));
            const gap = isRtlLine ? prevRect.left - item.rect.right : item.rect.left - prevRect.right;
            if (!prevEndsSpace && !startsSpace && gap > gapTol) {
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

          if (!isPointNearWordRect(rect)) return null;
          const contextSentence = this._findContextSentence(layerEl, word, 150, mergedLine);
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

    if (!isPointNearWordRect(rect)) return null;
    const contextSentence = this._findContextSentence(layerEl, word, 150, str);
    return { word, contextSentence, rect, range };
  }

  clearHighlightOverlay() {
    clearTimeout(this.selectionDebounceTimer);
    this.hasActiveTapHighlight = false;
    this.lastSignature = '';
    if (!this.containerEl) return;
    const layers = this.containerEl.querySelectorAll('.bp-selection-layer');
    layers.forEach((layer) => {
      layer.innerHTML = '';
    });
  }

  renderHighlightOverlay(selection, { preserveTapFlag = false } = {}) {
    if (!this.containerEl) return { valid: false, text: '', rectsByPage: new Map(), anchorRect: null };
    if (!preserveTapFlag) {
      if ((!selection || selection.isCollapsed) && this.hasActiveTapHighlight) {
        return { valid: false, text: '', rectsByPage: new Map(), anchorRect: null };
      }
      if (selection && !selection.isCollapsed) {
        this.hasActiveTapHighlight = false;
      }
    }

    const info = inspectSelectionRange(selection, this.containerEl);

    const existingLayers = this.containerEl.querySelectorAll('.bp-selection-layer');
    existingLayers.forEach((layer) => {
      const pw = layer.closest('.pdf-page-wrapper');
      if (!pw || !info.rectsByPage.has(pw)) {
        layer.innerHTML = '';
      }
    });

    for (const [pageWrapper, rects] of info.rectsByPage.entries()) {
      let layer = pageWrapper.querySelector('.bp-selection-layer');
      if (!layer) {
        layer = document.createElement('div');
        layer.className = 'bp-selection-layer';
        layer.setAttribute('aria-hidden', 'true');
        const textLayer = pageWrapper.querySelector('.textLayer');
        if (textLayer) {
          pageWrapper.insertBefore(layer, textLayer);
        } else {
          pageWrapper.appendChild(layer);
        }
      }
      const frag = document.createDocumentFragment();
      for (const r of rects) {
        const div = document.createElement('div');
        div.className = 'bp-selection-rect';
        div.style.left = `${r.left}px`;
        div.style.top = `${r.top}px`;
        div.style.width = `${r.width}px`;
        div.style.height = `${r.height}px`;
        frag.appendChild(div);
      }
      layer.innerHTML = '';
      layer.appendChild(frag);
    }

    return info;
  }

  renderHighlightForRange(range, { isTap = true } = {}) {
    if (!range || range.collapsed) return null;
    clearTimeout(this.selectionDebounceTimer);
    const pseudoSel = {
      isCollapsed: false,
      rangeCount: 1,
      getRangeAt: () => range,
      anchorNode: range.startContainer,
      focusNode: range.endContainer,
      toString: () => range.toString()
    };
    const info = this.renderHighlightOverlay(pseudoSel, { preserveTapFlag: isTap });
    this.hasActiveTapHighlight = Boolean(isTap && info?.rectsByPage?.size > 0);
    return info;
  }

  handleSelection(fromSelectionChange = false) {
    const state = stateManager.getState();
    if (!state.pdfDoc || !this.containerEl) return;

    const delay = fromSelectionChange ? SELECTION_DEBOUNCE_MS : 35;
    clearTimeout(this.selectionDebounceTimer);

    this.selectionDebounceTimer = setTimeout(() => {
      const selection = typeof window !== 'undefined' ? window.getSelection() : null;
      if ((!selection || selection.isCollapsed) && this.hasActiveTapHighlight) {
        return;
      }
      const info = this.renderHighlightOverlay(selection);
      if (!info.valid || !info.text) {
        eventBus.emit('selection:cleared');
        return;
      }

      const rect = info.anchorRect;
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        eventBus.emit('selection:cleared');
        return;
      }

      const now = Date.now();
      const sig = this._makeSignature(info.text, rect);
      if (sig === this.lastSignature && now - this.lastTimestamp < 650) {
        return;
      }
      this.lastSignature = sig;
      this.lastTimestamp = now;

      const contextSentence = sanitizeExtractedText(this.extractSurroundingContext(selection));
      eventBus.emit('selection:text', { text: info.text, contextSentence, rect });
    }, delay);
  }
}

export const selectionManager = new SelectionManager();
