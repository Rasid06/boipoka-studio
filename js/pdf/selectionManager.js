/**
 * BoiPoka Studio v7 — PDF Text Selection & Mobile 1-Tap Word Extraction
 * Supports both Latin/English and Bengali Unicode script tokens.
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { normalizeWordToken } from '../utils/helpers.js';

const WORD_CHAR_RE = /[\p{L}\p{M}'-]/u;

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
      const fullText = (textLayer.innerText || textLayer.textContent || '').replace(/\s+/g, ' ').trim();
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
    if (!str.trim()) return null;

    let start = Math.min(offset, Math.max(0, str.length - 1));
    let end = start;

    if (!WORD_CHAR_RE.test(str[start]) && start > 0 && WORD_CHAR_RE.test(str[start - 1])) {
      start--;
      end = start;
    }
    if (!WORD_CHAR_RE.test(str[start])) return null;

    while (start > 0 && WORD_CHAR_RE.test(str[start - 1])) start--;
    while (end < str.length && WORD_CHAR_RE.test(str[end])) end++;

    const word = normalizeWordToken(str.slice(start, end));
    if (!word || word.length < 2) return null;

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
      const fullText = (textLayer?.innerText || textLayer?.textContent || '').replace(/\s+/g, ' ').trim();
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

      const contextSentence = this.extractSurroundingContext(selection);
      eventBus.emit('selection:text', { text: selectedText, contextSentence, rect });
    }, delay);
  }
}

export const selectionManager = new SelectionManager();
