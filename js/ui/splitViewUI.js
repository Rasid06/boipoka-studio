/**
 * BoiPoka Studio v13 — Side-by-Side / Split-View Bilingual Reader
 * Desktop/Landscape: Side-by-side Original PDF/EPUB + Synchronized Bangla Translation.
 * Mobile/Portrait: Top/Bottom split layout.
 * Split Pane Header: 1-click Listen (Audiobook), Quiz, Quote Card, Refresh, and Close.
 */

import { LANGUAGE_CODES } from '../config/constants.js';
import { getFontStackForLanguage, getTextDirection } from '../config/languageRegistry.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { sanitizeExtractedText, textExtractor } from '../pdf/textExtractor.js';
import { translationManager } from '../translation/translationManager.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { escapeHtml } from '../utils/helpers.js';

export function splitTranslationSentences(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const parts = raw
    .split(/(?<=[।!?.\n])\s+/u)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [raw];
}

export class SplitViewUI {
  constructor() {
    this.isOpen = false;
    this.renderedPageNum = null;
    this.renderedDocumentId = '';
    this.renderedSentences = [];
    this.activeSentenceIdx = -1;
    this.currentPlainText = '';
    this.currentTitle = '';
    this.callbacks = {};
  }

  init(callbacks = {}) {
    this.callbacks = callbacks;
    this.els = {
      splitPane: document.getElementById('bilingualSplitPane'),
      splitPageLabel: document.getElementById('splitPageLabel'),
      splitStatusBadge: document.getElementById('splitStatusBadge'),
      splitBody: document.getElementById('splitTranslationBody'),
      splitListenBtn: document.getElementById('splitListenBtn'),
      splitQuizBtn: document.getElementById('splitQuizBtn'),
      splitQuoteCardBtn: document.getElementById('splitQuoteCardBtn'),
      splitRefreshBtn: document.getElementById('splitRefreshBtn'),
      splitCloseBtn: document.getElementById('splitCloseBtn'),
      toggleSplitViewBtn: document.getElementById('toggleSplitViewBtn'),
      menuSplitViewBtn: document.getElementById('menuSplitViewBtn')
    };

    this._bindEvents();
  }

  _bindEvents() {
    const toggleFn = () => this.toggle();
    this.els.toggleSplitViewBtn?.addEventListener('click', toggleFn);
    this.els.menuSplitViewBtn?.addEventListener('click', toggleFn);
    this.els.splitCloseBtn?.addEventListener('click', () => this.close());

    this.els.splitRefreshBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      if (!state.pdfDoc && state.activeFormat !== 'EPUB') return;
      translationManager.runPageAi('translate', state.currentPage, { skipCache: true });
    });

    this.els.splitListenBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      if (state.audioState?.isPlaying && state.audioState?.activeId === 'split-audiobook') {
        audioPlayer.stop();
        return;
      }
      // Prefer Phase 6 Streaming Audiobook controller if registered; otherwise speak immediately
      if (typeof this.callbacks.onStartAudiobook === 'function') {
        this.callbacks.onStartAudiobook(state.currentPage);
        return;
      }
      if (!this.currentPlainText) {
        eventBus.emit('toast', 'Translating page first before starting audiobook...');
        translationManager.runPageAi('translate', state.currentPage);
        return;
      }
      audioPlayer.speak(this.currentPlainText, state.targetLanguage || LANGUAGE_CODES.BN, {
        id: 'split-audiobook'
      });
    });

    this.els.splitQuizBtn?.addEventListener('click', () => {
      this.callbacks.onOpenQuizTab?.();
    });

    this.els.splitQuoteCardBtn?.addEventListener('click', async () => {
      const state = stateManager.getState();
      let sourceQuote = '';
      try {
        const ex = await textExtractor.extractPage(
          state.pdfDoc,
          state.documentId || state.pdfName,
          state.currentPage
        );
        sourceQuote = sanitizeExtractedText(ex?.text || '').split(/(?<=[.!?।])\s+/)[0] || '';
      } catch {
        sourceQuote = '';
      }
      const banglaQuote = this.renderedSentences[0] || this.currentPlainText.slice(0, 260);
      eventBus.emit('ui:openQuoteCard', {
        sourceText: sourceQuote.slice(0, 260) || state.pdfName || 'BoiPoka Literary Excerpt',
        banglaText: banglaQuote.slice(0, 280) || 'বইপোকা স্টুডিও দ্বিভাষিক পাঠক',
        bookTitle: state.pdfName || 'BoiPoka Studio',
        pageNum: state.currentPage || 1
      });
    });

    // Click any sentence in Split-View to speak it & highlight it
    this.els.splitBody?.addEventListener('click', (e) => {
      const sentEl = e.target.closest('[data-split-sent-idx]');
      if (!sentEl) return;
      const idx = parseInt(sentEl.dataset.splitSentIdx, 10);
      if (!Number.isInteger(idx) || !this.renderedSentences[idx]) return;
      this.highlightSentence(idx);
      const state = stateManager.getState();
      audioPlayer.speak(this.renderedSentences[idx], state.targetLanguage || LANGUAGE_CODES.BN, {
        id: 'split-sentence'
      });
    });

    // Sync with Page changes & Page AI events
    eventBus.on('page:changed', ({ pageNum }) => {
      if (this.isOpen) {
        this.syncPage(pageNum);
      }
    });

    eventBus.on('pageAi:loading', ({ action, pageNum }) => {
      if (!this.isOpen || action !== 'translate') return;
      if (pageNum !== stateManager.getState().currentPage) return;
      this._renderLoading(pageNum);
    });

    eventBus.on('pageAi:result', ({ action, pageNum, data, targetLanguage }) => {
      if (action !== 'translate') return;
      const state = stateManager.getState();
      if (pageNum !== state.currentPage) return;
      this._renderTranslationData(pageNum, data, targetLanguage || state.targetLanguage || 'bn');
    });

    eventBus.on('pageAi:error', ({ action, pageNum, error }) => {
      if (!this.isOpen || action !== 'translate') return;
      if (pageNum !== stateManager.getState().currentPage) return;
      this._renderError(pageNum, error);
    });

    eventBus.on('audiobook:sentenceActive', ({ pageNum, sentenceIndex, sentences }) => {
      if (!this.isOpen) return;
      if (pageNum === stateManager.getState().currentPage) {
        if (Array.isArray(sentences) && sentences.length > 0 && this.renderedSentences.length === 0) {
          this.renderStreamedSentences(pageNum, sentences, sentenceIndex);
        } else {
          this.highlightSentence(sentenceIndex);
        }
      }
    });

    eventBus.on('audio:stateChanged', () => {
      const state = stateManager.getState();
      const playing =
        state.audioState?.isPlaying &&
        (state.audioState?.activeId === 'split-audiobook' ||
          state.audioState?.activeId === 'streaming-audiobook');
      if (this.els.splitListenBtn) {
        this.els.splitListenBtn.innerHTML = playing ? '⏹ Stop' : '🔊 Listen';
      }
    });
  }

  toggle(forceState = null) {
    const state = stateManager.getState();
    const hasBook = Boolean(state.pdfDoc || state.activeFormat === 'EPUB');
    const next = typeof forceState === 'boolean' ? forceState : !this.isOpen;
    if (next && !hasBook) {
      eventBus.emit('toast', 'Open a PDF or EPUB book first to use Bilingual Split-View');
      return false;
    }
    if (next) this.open();
    else this.close();
    return this.isOpen;
  }

  open() {
    const state = stateManager.getState();
    this.isOpen = true;
    state.ui.splitViewOpen = true;
    this.els.splitPane?.classList.remove('hidden');
    this.els.splitPane?.classList.add('flex');
    this._syncToggleButtonUI();
    this.syncPage(state.currentPage || 1);
    eventBus.emit('splitView:changed', { open: true, pageNum: state.currentPage });
  }

  close() {
    if (!this.isOpen) return;
    const state = stateManager.getState();
    this.isOpen = false;
    state.ui.splitViewOpen = false;
    this.els.splitPane?.classList.add('hidden');
    this.els.splitPane?.classList.remove('flex');
    this._syncToggleButtonUI();
    eventBus.emit('splitView:changed', { open: false, pageNum: state.currentPage });
  }

  _syncToggleButtonUI() {
    const btn = this.els.toggleSplitViewBtn;
    if (!btn) return;
    btn.setAttribute('aria-pressed', this.isOpen ? 'true' : 'false');
    btn.classList.toggle('bg-emerald-500/20', this.isOpen);
    btn.classList.toggle('text-emerald-200', this.isOpen);
    btn.classList.toggle('border-emerald-400/45', this.isOpen);
  }

  syncPage(pageNum) {
    const state = stateManager.getState();
    if (!state.pdfDoc && state.activeFormat !== 'EPUB') return;
    const unit = state.activeFormat === 'EPUB' ? 'Chapter' : 'Page';
    if (this.els.splitPageLabel) {
      this.els.splitPageLabel.textContent = `${unit} ${pageNum} • বাংলা অনুবাদ`;
    }

    if (
      this.renderedDocumentId === state.documentId &&
      this.renderedPageNum === pageNum &&
      this.currentPlainText
    ) {
      return;
    }

    if (
      state.lastPageAiRenderedPage === pageNum &&
      state.pageAiActiveAction === 'translate' &&
      state.lastPageAiPlainText
    ) {
      this._renderTranslationData(
        pageNum,
        {
          title: `${unit} ${pageNum}`,
          paragraphs: state.lastPageAiPlainText.split(/\n{2,}/).filter(Boolean)
        },
        state.targetLanguage || 'bn'
      );
      return;
    }

    translationManager.runPageAi('translate', pageNum);
  }

  _renderLoading(pageNum) {
    const state = stateManager.getState();
    const unit = state.activeFormat === 'EPUB' ? 'Chapter' : 'Page';
    if (this.els.splitPageLabel) {
      this.els.splitPageLabel.textContent = `${unit} ${pageNum} • বাংলা অনুবাদ`;
    }
    if (this.els.splitStatusBadge) {
      this.els.splitStatusBadge.textContent = 'Translating...';
      this.els.splitStatusBadge.className =
        'px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-300';
    }
    if (this.els.splitBody) {
      this.els.splitBody.innerHTML = `
        <div class="py-14 flex flex-col items-center justify-center text-center gap-3">
          <div class="w-6 h-6 border-2 border-[#10B981] border-t-transparent rounded-full animate-spin"></div>
          <p class="font-bn text-xs text-emerald-300">${unit} ${pageNum}-এর সাহিত্যমান বাংলা অনুবাদ তৈরি হচ্ছে...</p>
        </div>
      `;
    }
  }

  _renderError(pageNum, error) {
    if (this.els.splitStatusBadge) {
      this.els.splitStatusBadge.textContent = 'Needs Attention';
      this.els.splitStatusBadge.className =
        'px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/30 text-[10px] font-semibold text-rose-300';
    }
    if (this.els.splitBody) {
      this.els.splitBody.innerHTML = `
        <div class="p-4 rounded-xl bg-rose-950/35 border border-rose-500/30 space-y-2.5 text-left">
          <p class="text-xs font-semibold text-rose-200">${escapeHtml(error?.userMessage || `Could not translate Page ${pageNum}`)}</p>
          ${error?.fixHint ? `<p class="text-[11px] text-zinc-400">${escapeHtml(error.fixHint)}</p>` : ''}
        </div>
      `;
    }
  }

  _renderTranslationData(pageNum, data, targetLanguage = 'bn') {
    const state = stateManager.getState();
    const paragraphs = Array.isArray(data?.paragraphs) ? data.paragraphs.filter(Boolean) : [];
    const plain = paragraphs.join('\n\n');
    this.renderedPageNum = pageNum;
    this.renderedDocumentId = state.documentId;
    this.currentPlainText = plain;
    this.currentTitle = data?.title || '';

    const allSentences = [];
    const paraSentenceGroups = paragraphs.map((p) => {
      const sents = splitTranslationSentences(p);
      return sents.map((s) => {
        const idx = allSentences.length;
        allSentences.push(s);
        return { idx, text: s };
      });
    });
    this.renderedSentences = allSentences;
    this.activeSentenceIdx = -1;

    if (!this.isOpen || !this.els.splitBody) return;

    const dir = getTextDirection(targetLanguage);
    const fontClass = getFontStackForLanguage(targetLanguage);
    const fontSize = Math.max(14, Math.min(26, state.bnFontSize || 17));
    const lineHeight = state.bnLineHeight || 1.85;

    if (this.els.splitStatusBadge) {
      this.els.splitStatusBadge.textContent = 'Synced';
      this.els.splitStatusBadge.className =
        'px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300';
    }

    const headingHtml = data?.title
      ? `<h3 class="${fontClass} text-base sm:text-lg font-bold text-emerald-300 pb-2 border-b border-white/10" dir="${dir}">${escapeHtml(data.title)}</h3>`
      : '';

    const bodyHtml = paraSentenceGroups
      .map(
        (group) =>
          `<p class="${fontClass} text-zinc-100 select-text" dir="${dir}" style="font-size:${fontSize}px; line-height:${lineHeight};">${group
            .map(
              (s) =>
                `<span data-split-sent-idx="${s.idx}" class="split-sentence rounded px-0.5 cursor-pointer hover:bg-emerald-500/15 transition">${escapeHtml(s.text)}</span>`
            )
            .join(' ')}</p>`
      )
      .join('');

    this.els.splitBody.innerHTML = `
      <div class="max-w-2xl mx-auto space-y-4">
        ${headingHtml}
        ${bodyHtml || '<p class="text-xs text-zinc-500">No translated text on this page.</p>'}
      </div>
    `;
  }

  renderStreamedSentences(pageNum, sentences = [], activeIdx = -1) {
    this.renderedPageNum = pageNum;
    this.renderedSentences = [...sentences];
    this.currentPlainText = sentences.join(' ');
    if (!this.isOpen || !this.els.splitBody) return;

    const state = stateManager.getState();
    const targetLanguage = state.targetLanguage || 'bn';
    const dir = getTextDirection(targetLanguage);
    const fontClass = getFontStackForLanguage(targetLanguage);
    const fontSize = Math.max(14, Math.min(26, state.bnFontSize || 17));

    if (this.els.splitStatusBadge) {
      this.els.splitStatusBadge.textContent = 'Streaming Audio';
      this.els.splitStatusBadge.className =
        'px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-semibold text-emerald-200';
    }

    this.els.splitBody.innerHTML = `
      <div class="max-w-2xl mx-auto">
        <p class="${fontClass} text-zinc-100 leading-[1.9] select-text" dir="${dir}" style="font-size:${fontSize}px;">
          ${sentences
            .map(
              (s, i) =>
                `<span data-split-sent-idx="${i}" class="split-sentence rounded px-1 py-0.5 transition ${
                  i === activeIdx ? 'bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400/40' : 'hover:bg-white/[0.06]'
                }">${escapeHtml(s)}</span>`
            )
            .join(' ')}
        </p>
      </div>
    `;
    this.highlightSentence(activeIdx);
  }

  highlightSentence(idx) {
    this.activeSentenceIdx = idx;
    if (!this.els.splitBody) return;
    this.els.splitBody.querySelectorAll('[data-split-sent-idx]').forEach((el) => {
      const isMatch = parseInt(el.dataset.splitSentIdx, 10) === idx;
      el.classList.toggle('bg-emerald-500/25', isMatch);
      el.classList.toggle('text-emerald-100', isMatch);
      el.classList.toggle('ring-1', isMatch);
      el.classList.toggle('ring-emerald-400/40', isMatch);
      if (isMatch) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  }
}

export const splitViewUI = new SplitViewUI();
