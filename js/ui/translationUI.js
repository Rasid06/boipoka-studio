/**
 * BoiPoka Studio v13 — Translation Lookup, Floating Tooltip & Page AI Studio UI
 */

import { aiProvider } from '../api/aiProvider.js';
import { LANGUAGE_CODES } from '../config/constants.js';
import { getFontStackForLanguage, getRegistryEntry, getTextDirection, canonicalizeLanguageTag } from '../config/languageRegistry.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { getLanguageDisplayName } from '../language/languageConfig.js';
import { ocrManager } from '../ocr/ocrManager.js';
import { pageManager } from '../pdf/pageManager.js';
import { database } from '../storage/database.js';
import { settingsManager } from '../storage/settingsManager.js';
import { translationManager } from '../translation/translationManager.js';
import { splitTranslationSentences } from './splitViewUI.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { copyTextToClipboard, escapeHtml } from '../utils/helpers.js';

export class TranslationUI {
  init({ onSaveWord, onOpenSettings, onSwitchTab, onRefreshIcons }) {
    this.callbacks = { onSaveWord, onOpenSettings, onSwitchTab, onRefreshIcons };
    this.errorCallbacks = {};
    this.expandedHistoryIds = new Set();

    this.els = {
      // Manual Search & Lookup Tab
      manualSearchForm: document.getElementById('manualSearchForm'),
      manualSearchInput: document.getElementById('manualSearchInput'),
      lookupSourceBadge: document.getElementById('lookupSourceBadge'),
      sidebarLookupEmpty: document.getElementById('sidebarLookupEmpty'),
      sidebarLookupLoading: document.getElementById('sidebarLookupLoading'),
      sidebarLookupLoadingText: document.getElementById('sidebarLookupLoadingText'),
      sidebarLookupError: document.getElementById('sidebarLookupError'),
      sidebarLookupContent: document.getElementById('sidebarLookupContent'),
      sbWordTitle: document.getElementById('sbWordTitle'),
      sbSelectionExpandBtn: document.getElementById('sbSelectionExpandBtn'),
      sbPhonetic: document.getElementById('sbPhonetic'),
      sbPos: document.getElementById('sbPos'),
      sbSpeakBtn: document.getElementById('sbSpeakBtn'),
      sbSpeakBnBtn: document.getElementById('sbSpeakBnBtn'),
      sbCopyBtn: document.getElementById('sbCopyBtn'),
      sbQuoteCardBtn: document.getElementById('sbQuoteCardBtn'),
      sbSaveBtn: document.getElementById('sbSaveBtn'),
      sbBanglaLabel: document.getElementById('sbBanglaLabel'),
      sbQcBadge: document.getElementById('sbQcBadge'),
      sbBanglaMeaning: document.getElementById('sbBanglaMeaning'),
      sbCoreMeaningsWrapper: document.getElementById('sbCoreMeaningsWrapper'),
      sbCoreMeanings: document.getElementById('sbCoreMeanings'),
      sbNuanceWrapper: document.getElementById('sbNuanceWrapper'),
      sbNuanceText: document.getElementById('sbNuanceText'),
      sbBookContextWrapper: document.getElementById('sbBookContextWrapper'),
      sbBookContextText: document.getElementById('sbBookContextText'),
      sbEnglishDetails: document.getElementById('sbEnglishDetails'),
      sbDefinition: document.getElementById('sbDefinition'),
      sbExampleWrapper: document.getElementById('sbExampleWrapper'),
      sbExample: document.getElementById('sbExample'),
      recentHistoryList: document.getElementById('recentHistoryList'),
      clearHistoryBtn: document.getElementById('clearHistoryBtn'),

      // Compact Desktop Mini Selection Bar
      selectionMiniBar: document.getElementById('selectionMiniBar'),
      miniTranslateBtn: document.getElementById('miniTranslateBtn'),
      miniSpeakBtn: document.getElementById('miniSpeakBtn'),
      miniCopyBtn: document.getElementById('miniCopyBtn'),
      miniSaveBtn: document.getElementById('miniSaveBtn'),
      miniQuoteBtn: document.getElementById('miniQuoteBtn'),
      miniCloseBtn: document.getElementById('miniCloseBtn'),

      // Floating Tooltip
      floatingTooltip: document.getElementById('floatingTooltip'),
      ttModeBadge: document.getElementById('ttModeBadge'),
      ttPos: document.getElementById('ttPos'),
      ttEnglishText: document.getElementById('ttEnglishText'),
      ttSpeakBtn: document.getElementById('ttSpeakBtn'),
      ttSpeakBnBtn: document.getElementById('ttSpeakBnBtn'),
      ttQcBadge: document.getElementById('ttQcBadge'),
      ttCopyBtn: document.getElementById('ttCopyBtn'),
      ttQuoteCardBtn: document.getElementById('ttQuoteCardBtn'),
      ttSaveBtn: document.getElementById('ttSaveBtn'),
      ttCloseBtn: document.getElementById('ttCloseBtn'),
      ttLoadingBox: document.getElementById('ttLoadingBox'),
      ttLoadingLabel: document.getElementById('ttLoadingLabel'),
      ttErrorCard: document.getElementById('ttErrorCard'),
      ttResultBox: document.getElementById('ttResultBox'),
      ttBanglaText: document.getElementById('ttBanglaText'),
      ttExtraMeta: document.getElementById('ttExtraMeta'),
      ttCoreMeanings: document.getElementById('ttCoreMeanings'),
      ttNuanceNote: document.getElementById('ttNuanceNote'),
      ttEnglishDef: document.getElementById('ttEnglishDef'),
      ttSimplifyBtn: document.getElementById('ttSimplifyBtn'),
      ttToggleLiteralBtn: document.getElementById('ttToggleLiteralBtn'),
      ttToggleLiteralLabel: document.getElementById('ttToggleLiteralLabel'),

      // Page AI Tab
      pageAiCurrentLabel: document.getElementById('pageAiCurrentLabel'),
      pageAiTargetPageInput: document.getElementById('pageAiTargetPageInput'),
      bnFontDecBtn: document.getElementById('bnFontDecBtn'),
      bnFontIncBtn: document.getElementById('bnFontIncBtn'),
      pageAiFontToggleBtn: document.getElementById('pageAiFontToggleBtn'),
      pageAiLineHeightBtn: document.getElementById('pageAiLineHeightBtn'),
      pageAiQuoteCardBtn: document.getElementById('pageAiQuoteCardBtn'),
      pageAiToneBar: document.getElementById('pageAiToneBar'),
      copyPageAiBtn: document.getElementById('copyPageAiBtn'),
      summaryDepthBar: document.getElementById('summaryDepthBar'),
      summaryDepthConciseBtn: document.getElementById('summaryDepthConciseBtn'),
      summaryDepthDetailedBtn: document.getElementById('summaryDepthDetailedBtn'),
      pageAiPageMismatchBar: document.getElementById('pageAiPageMismatchBar'),
      pageAiMismatchText: document.getElementById('pageAiMismatchText'),
      pageAiMismatchRefreshBtn: document.getElementById('pageAiMismatchRefreshBtn'),
      pageAiEmptyState: document.getElementById('pageAiEmptyState'),
      pageAiStartSummaryBtn: document.getElementById('pageAiStartSummaryBtn'),
      pageAiStartTranslateBtn: document.getElementById('pageAiStartTranslateBtn'),
      pageAiLoading: document.getElementById('pageAiLoading'),
      pageAiLoadingTitle: document.getElementById('pageAiLoadingTitle'),
      pageAiLoadingSub: document.getElementById('pageAiLoadingSub'),
      pageAiOutputContainer: document.getElementById('pageAiOutputContainer'),
      subTranslatePageBtn: document.getElementById('subTranslatePageBtn'),
      subSummarizePageBtn: document.getElementById('subSummarizePageBtn'),
      vocabSidebar: document.getElementById('vocabSidebar')
    };

    this._bindEvents();
  }

  _bindEvents() {
    this.els.manualSearchForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.els.manualSearchInput?.value.trim();
      if (text) translationManager.lookup(text);
    });

    this.els.sbSelectionExpandBtn?.addEventListener('click', () => {
      if (!this.els.sbWordTitle || !this.els.sbSelectionExpandBtn) return;
      const expanded = !this.els.sbWordTitle.classList.contains('line-clamp-3');
      this.els.sbWordTitle.classList.toggle('line-clamp-3', expanded);
      this.els.sbSelectionExpandBtn.textContent = expanded ? 'Show more' : 'Show less';
    });

    this.els.sbSpeakBtn?.addEventListener('click', () => {
      const cur = stateManager.getState().currentLookup;
      if (cur?.english) audioPlayer.speak(cur.english, cur.sourceLanguage || 'en', { id: 'sidebar-source' });
    });
    this.els.sbSpeakBnBtn?.addEventListener('click', () => {
      const cur = stateManager.getState().currentLookup;
      if (!cur?.bangla) return;
      audioPlayer.speak(cur.bangla, cur.targetLanguage || LANGUAGE_CODES.BN, { id: 'sidebar-lookup' });
    });
    this.els.sbCopyBtn?.addEventListener('click', () => {
      const text = stateManager.getState().currentLookup?.bangla;
      if (text) {
        copyTextToClipboard(text);
        eventBus.emit('toast', 'Copied translation');
      }
    });
    const emitLookupQuoteCard = () => {
      const cur = stateManager.getState().currentLookup;
      if (!cur?.english && !cur?.bangla) {
        eventBus.emit('toast', 'Select or translate a phrase first to create a Quote Card');
        return;
      }
      const state = stateManager.getState();
      eventBus.emit('ui:openQuoteCard', {
        sourceText: cur.english || '',
        banglaText: cur.bangla || '',
        bookTitle: state.pdfName || 'BoiPoka Studio v13',
        pageNum: state.currentPage || 1
      });
    };
    this.els.sbQuoteCardBtn?.addEventListener('click', emitLookupQuoteCard);
    this.els.miniQuoteBtn?.addEventListener('click', emitLookupQuoteCard);
    this.els.ttQuoteCardBtn?.addEventListener('click', emitLookupQuoteCard);

    this.els.sbSaveBtn?.addEventListener('click', () => {
      const cur = stateManager.getState().currentLookup;
      if (cur) this.callbacks.onSaveWord?.(cur);
    });
    this.els.clearHistoryBtn?.addEventListener('click', () => {
      stateManager.getState().history = [];
      this.expandedHistoryIds.clear();
      database.saveHistory([]).catch(() => {});
      this.renderRecentHistory();
      eventBus.emit('history:updated', []);
    });
    this.els.recentHistoryList?.addEventListener('click', (e) => {
      const actionBtn = e.target.closest('[data-history-action]');
      if (actionBtn) {
        e.stopPropagation();
        const idx = parseInt(actionBtn.dataset.historyIdx, 10);
        const state = stateManager.getState();
        const item = state.history[idx];
        if (!item) return;
        const act = actionBtn.dataset.historyAction;
        if (act === 'save') {
          this.callbacks.onSaveWord?.(item);
          this.renderRecentHistory();
        } else if (act === 'delete') {
          state.history = state.history.filter((_, i) => i !== idx);
          database.saveHistory(state.history).catch(() => {});
          this.renderRecentHistory();
          eventBus.emit('history:updated', state.history);
        } else if (act === 'expand') {
          const key = item.id || `${idx}:${item.english}`;
          if (this.expandedHistoryIds.has(key)) this.expandedHistoryIds.delete(key);
          else this.expandedHistoryIds.add(key);
          this.renderRecentHistory();
        }
        return;
      }

      const btn = e.target.closest('.history-item-btn');
      if (!btn) return;
      const idx = parseInt(btn.dataset.historyIdx, 10);
      const item = stateManager.getState().history[idx];
      if (item) {
        const key = item.id || `${idx}:${item.english}`;
        if (String(item.english || '').length > 75 || String(item.bangla || '').length > 75) {
          if (this.expandedHistoryIds.has(key)) this.expandedHistoryIds.delete(key);
          else this.expandedHistoryIds.add(key);
        }
        stateManager.getState().currentLookup = item;
        this.renderLookupResult(item, false);
      }
    });

    // Mini Selection Bar actions (desktop split-view)
    document.getElementById('readerViewport')?.addEventListener(
      'scroll',
      () => {
        if (this.els.selectionMiniBar && !this.els.selectionMiniBar.classList.contains('hidden')) {
          const cur = document.getElementById('readerViewport')?.scrollTop || 0;
          if (Math.abs(cur - (this._miniBarAnchorScrollTop || 0)) > 48) {
            this.hideMiniBar();
          }
        }
      },
      { passive: true }
    );
    this.els.miniTranslateBtn?.addEventListener('click', () => {
      const last = stateManager.getState().lastLookupRequest;
      this.callbacks.onSwitchTab?.('lookup');
      if (last?.rawText) {
        translationManager.lookup(last.rawText, {
          contextSentence: last.contextSentence,
          rect: stateManager.getState().lastSelectionRect,
          simplify: last.simplify,
          targetLanguage: last.targetLanguage,
          skipCache: true
        });
      }
    });
    this.els.miniSpeakBtn?.addEventListener('click', () => {
      const cur = stateManager.getState().currentLookup;
      if (cur?.bangla) {
        audioPlayer.speak(cur.bangla, cur.targetLanguage || LANGUAGE_CODES.BN, { id: 'sidebar-lookup' });
      }
    });
    this.els.miniCopyBtn?.addEventListener('click', () => {
      const text = stateManager.getState().currentLookup?.bangla;
      if (text) {
        copyTextToClipboard(text);
        eventBus.emit('toast', 'Copied translation');
      }
    });
    this.els.miniSaveBtn?.addEventListener('click', () => {
      const cur = stateManager.getState().currentLookup;
      if (cur) this.callbacks.onSaveWord?.(cur);
    });
    this.els.miniCloseBtn?.addEventListener('click', () => this.hideTooltip());

    // Tooltip actions
    this.els.ttCloseBtn?.addEventListener('click', () => this.hideTooltip());
    this.els.ttSpeakBtn?.addEventListener('click', () => {
      const cur = stateManager.getState().currentLookup;
      const text = cur?.english || this.els.ttEnglishText?.textContent;
      if (text) audioPlayer.speak(text, cur?.sourceLanguage || 'en', { id: 'tooltip-source' });
    });
    this.els.ttSpeakBnBtn?.addEventListener('click', () => {
      const cur = stateManager.getState().currentLookup;
      const text = cur?.bangla || this.els.ttBanglaText?.textContent;
      if (!text) return;
      audioPlayer.speak(text, cur?.targetLanguage || LANGUAGE_CODES.BN, { id: 'tooltip-lookup' });
    });
    this.els.ttCopyBtn?.addEventListener('click', () => {
      const text = stateManager.getState().currentLookup?.bangla;
      if (text) {
        copyTextToClipboard(text);
        eventBus.emit('toast', 'Copied translation');
      }
    });
    this.els.ttSaveBtn?.addEventListener('click', () => {
      const cur = stateManager.getState().currentLookup;
      if (cur) this.callbacks.onSaveWord?.(cur);
    });
    this.els.ttSimplifyBtn?.addEventListener('click', () => {
      const last = stateManager.getState().lastLookupRequest;
      if (!last) return;
      translationManager.lookup(last.rawText, {
        contextSentence: last.contextSentence,
        forceMode: 'book-ai',
        simplify: true,
        rect: stateManager.getState().lastSelectionRect
      });
    });
    this.els.ttToggleLiteralBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      const last = state.lastLookupRequest;
      if (!last) return;
      const nextMode = state.currentLookup?.modeUsed === 'book-ai' ? 'basic' : 'book-ai';
      translationManager.lookup(last.rawText, {
        contextSentence: last.contextSentence,
        forceMode: nextMode,
        rect: state.lastSelectionRect
      });
    });

    // Delegated error card handlers
    const bindErr = (el, scope) => {
      el?.addEventListener('click', (e) => {
        const btn = e.target.closest('.err-card-btn');
        if (!btn) return;
        const act = btn.dataset.errAction;
        const cbs = this.errorCallbacks[scope] || {};
        if (act === 'settings') this.callbacks.onOpenSettings?.();
        else if (act === 'retry') cbs.onRetry?.();
        else if (act === 'fallback') cbs.onFallback?.();
      });
    };
    bindErr(this.els.sidebarLookupError, 'sidebar');
    bindErr(this.els.ttErrorCard, 'tooltip');

    // Page AI Studio bindings
    this.els.subTranslatePageBtn?.addEventListener('click', () => {
      this.els.vocabSidebar?.classList.remove('hidden');
      this.els.vocabSidebar?.classList.add('flex');
      this.callbacks.onSwitchTab?.('pageai');
      translationManager.runPageAi('translate', stateManager.getState().currentPage);
    });
    this.els.subSummarizePageBtn?.addEventListener('click', () => {
      this.els.vocabSidebar?.classList.remove('hidden');
      this.els.vocabSidebar?.classList.add('flex');
      this.callbacks.onSwitchTab?.('pageai');
      translationManager.runPageAi('summary', stateManager.getState().currentPage);
    });
    this.els.pageAiStartSummaryBtn?.addEventListener('click', () =>
      translationManager.runPageAi('summary', stateManager.getState().currentPage)
    );
    this.els.pageAiStartTranslateBtn?.addEventListener('click', () =>
      translationManager.runPageAi('translate', stateManager.getState().currentPage)
    );
    this.els.pageAiTargetPageInput?.addEventListener('change', () => {
      const state = stateManager.getState();
      if (!state.pdfDoc && state.activeFormat !== 'EPUB') return;
      const target = Math.max(1, Math.min(state.totalPages, parseInt(this.els.pageAiTargetPageInput.value, 10) || state.currentPage));
      this.els.pageAiTargetPageInput.value = target;
      translationManager.runPageAi(state.pageAiActiveAction, target);
    });
    this.els.pageAiMismatchRefreshBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      translationManager.runPageAi(state.pageAiActiveAction, state.currentPage);
    });
    this.els.summaryDepthConciseBtn?.addEventListener('click', () => {
      this.setSummaryDepth('concise');
      const state = stateManager.getState();
      if ((state.pdfDoc || state.activeFormat === 'EPUB') && state.pageAiActiveAction === 'summary') translationManager.runPageAi('summary');
    });
    this.els.summaryDepthDetailedBtn?.addEventListener('click', () => {
      this.setSummaryDepth('detailed');
      const state = stateManager.getState();
      if ((state.pdfDoc || state.activeFormat === 'EPUB') && state.pageAiActiveAction === 'summary') translationManager.runPageAi('summary');
    });
    this.els.pageAiToneBar?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pageai-tone]');
      if (!btn) return;
      const tone = btn.dataset.pageaiTone || 'literary';
      const state = stateManager.getState();
      state.literaryStyle = tone;
      state.translationProfile = tone === 'academic' ? 'high_accuracy' : tone === 'accessible' ? 'standard' : 'literary';
      settingsManager.save(state);
      this.els.pageAiToneBar.querySelectorAll('[data-pageai-tone]').forEach((b) => {
        const active = b.dataset.pageaiTone === tone;
        b.className = active
          ? 'px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
          : 'px-2 py-0.5 rounded-md text-[10px] font-medium text-zinc-400 hover:text-zinc-200 border border-transparent';
      });
      if ((state.pdfDoc || state.activeFormat === 'EPUB') && state.lastPageAiRenderedPage) {
        translationManager.runPageAi(state.pageAiActiveAction, state.currentPage, { skipCache: true });
      }
    });
    this.els.pageAiFontToggleBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      state.bnFontFamily = state.bnFontFamily === 'sans' ? 'serif' : 'sans';
      settingsManager.save(state);
      if (this.els.pageAiFontToggleBtn) {
        this.els.pageAiFontToggleBtn.textContent = state.bnFontFamily === 'sans' ? 'Sans' : 'Serif';
      }
      this._applyLivePageAiTypography();
    });
    this.els.pageAiLineHeightBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      const steps = [1.55, 1.75, 1.95];
      const cur = Number(state.bnLineHeight) || 1.85;
      const nextIdx = (steps.findIndex((s) => Math.abs(s - cur) < 0.08) + 1) % steps.length;
      state.bnLineHeight = steps[nextIdx];
      settingsManager.save(state);
      if (this.els.pageAiLineHeightBtn) {
        this.els.pageAiLineHeightBtn.textContent = String(state.bnLineHeight);
      }
      this._applyLivePageAiTypography();
    });
    this.els.pageAiQuoteCardBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      const bn = (state.lastPageAiPlainText || '').split(/(?<=[।!?.])\s+/)[0] || state.lastPageAiPlainText.slice(0, 260);
      if (!bn) {
        eventBus.emit('toast', 'Run Page Translation first to create a Page Quote Card');
        return;
      }
      eventBus.emit('ui:openQuoteCard', {
        sourceText: `Page ${state.lastPageAiRenderedPage || state.currentPage} • ${state.pdfName || 'BoiPoka Studio'}`,
        banglaText: bn.slice(0, 280),
        bookTitle: state.pdfName || 'BoiPoka Studio v13',
        pageNum: state.lastPageAiRenderedPage || state.currentPage || 1
      });
    });
    document.querySelectorAll('.page-ai-action-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setActivePageAiButton(btn.dataset.pageAction);
        translationManager.runPageAi(btn.dataset.pageAction);
      });
    });
    this.els.bnFontDecBtn?.addEventListener('click', () => this.updateBnFontSize(-1));
    this.els.bnFontIncBtn?.addEventListener('click', () => this.updateBnFontSize(1));
    this.els.copyPageAiBtn?.addEventListener('click', () => {
      const txt = stateManager.getState().lastPageAiPlainText;
      if (!txt) {
        eventBus.emit('toast', 'Nothing to copy yet');
        return;
      }
      copyTextToClipboard(txt);
      eventBus.emit('toast', 'Copied Page AI output');
    });

    this.els.pageAiOutputContainer?.addEventListener('click', (e) => {
      const errBtn = e.target.closest('.err-card-btn');
      if (errBtn) {
        const act = errBtn.dataset.errAction;
        const cbs = this.errorCallbacks.pageai || {};
        if (act === 'settings') this.callbacks.onOpenSettings?.();
        else if (act === 'retry') cbs.onRetry?.();
        else if (act === 'fallback') cbs.onFallback?.();
        return;
      }
      const uiBtn = e.target.closest('[data-page-ui-action]');
      if (!uiBtn) return;
      const act = uiBtn.dataset.pageUiAction;
      const state = stateManager.getState();

      if (act === 'run-ocr') {
        ocrManager.enqueue(parseInt(uiBtn.dataset.pageNum, 10) || state.currentPage, { includeNeighbors: false });
      } else if (act === 'toggle-page-audio') {
        audioPlayer.speak(state.lastPageAiPlainText, state.targetLanguage || LANGUAGE_CODES.BN, { id: 'page-translate' });
      } else if (act === 'pause-page-audio') {
        audioPlayer.togglePauseResume();
      } else if (act === 'stop-page-audio') {
        audioPlayer.stop();
      } else if (act === 'skip-prev-audio') {
        audioPlayer.skipPrev();
      } else if (act === 'skip-next-audio') {
        audioPlayer.skipNext();
      } else if (act === 'open-hands-free') {
        eventBus.emit('ui:openHandsFree');
      } else if (act === 'audio-speed') {
        const sp = Number(uiBtn.dataset.audioSpeed) || 0.94;
        state.bnSpeed = sp;
        settingsManager.save(state);
        this.els.pageAiOutputContainer?.querySelectorAll('[data-page-ui-action="audio-speed"]').forEach((b) => {
          const active = Math.abs(Number(b.dataset.audioSpeed) - sp) < 0.01;
          b.className = active
            ? 'px-1.5 py-0.5 rounded bg-emerald-500/20 text-[#34D399] border border-emerald-500/40 text-[10px] font-mono font-semibold'
            : 'px-1.5 py-0.5 rounded text-zinc-400 hover:text-zinc-200 border border-transparent text-[10px] font-mono';
        });
        eventBus.emit('toast', `Audio speed: ${sp}x`);
        if (state.audioState.isPlaying && (state.audioState.activeId === 'page-translate' || state.audioState.activeId === 'page-summary')) {
          const replayText =
            state.audioState.activeId === 'page-summary'
              ? state.lastRenderedSummaryMeta?.summarySpeech
              : state.lastPageAiPlainText;
          if (replayText) {
            audioPlayer.speak(replayText, state.targetLanguage || LANGUAGE_CODES.BN, { id: state.audioState.activeId, rateOverride: sp });
          }
        }
      } else if (act === 'speak-en') {
        audioPlayer.speak(uiBtn.dataset.speakWord, uiBtn.dataset.lang || state.lastRenderedPageSourceLang || 'en', { id: 'page-vocab-item' });
      } else if (act === 'speak-bn') {
        audioPlayer.speak(uiBtn.dataset.speakBn, state.targetLanguage || LANGUAGE_CODES.BN, { id: uiBtn.dataset.bnAudioId });
      } else if (act === 'save-vocab') {
        const item = state.lastRenderedPageVocab[parseInt(uiBtn.dataset.saveIdx, 10)];
        const pNum = parseInt(uiBtn.dataset.pageNum, 10) || state.currentPage;
        if (item) {
          this.callbacks.onSaveWord?.({
            english: item.word,
            bangla: item.meaning || item.bangla,
            pos: item.pos || 'word',
            def: item.note || '',
            sourceLanguage: state.lastRenderedPageSourceLang || state.sourceLanguage || 'en',
            targetLanguage: state.targetLanguage || 'bn',
            contextSentence: `Page ${pNum} of ${state.pdfName}`
          });
        }
      } else if (act === 'speak-gist') {
        if (state.lastRenderedSummaryMeta?.englishGist) {
          audioPlayer.speak(state.lastRenderedSummaryMeta.englishGist, 'en', { id: 'page-summary-gist' });
        }
      } else if (act === 'speak-summary-bn') {
        if (state.lastRenderedSummaryMeta?.summarySpeech) {
          audioPlayer.speak(state.lastRenderedSummaryMeta.summarySpeech, state.targetLanguage || LANGUAGE_CODES.BN, { id: 'page-summary' });
        }
      } else if (act === 'summary-prev' || act === 'summary-next') {
        const target = parseInt(uiBtn.dataset.targetPage, 10);
        if (target) {
          pageManager.scrollToPage(target);
          translationManager.runPageAi('summary', target);
        }
      }
    });

    // EventBus subscriptions
    eventBus.on('lookup:loading', (p) => this.renderLookupLoading(p));
    eventBus.on('lookup:partial', (p) => this.renderPartialLookup(p));
    eventBus.on('lookup:result', ({ result, showTooltip }) => this.renderLookupResult(result, showTooltip));
    eventBus.on('lookup:error', (p) => this.renderLookupError(p));
    eventBus.on('history:updated', () => this.renderRecentHistory());
    eventBus.on('saved:updated', () => this.syncSaveButtonsState());
    eventBus.on('quality:updated', ({ lookupResult }) => {
      const cur = stateManager.getState().currentLookup;
      const isMatch =
        cur &&
        lookupResult &&
        ((cur.id && lookupResult.id && cur.id === lookupResult.id) ||
          cur.english === lookupResult.english);
      if (isMatch) {
        this.updateQcBadges(lookupResult.qcStatus);
        if (this.els.sbBanglaMeaning) this.els.sbBanglaMeaning.textContent = lookupResult.bangla;
        if (this.els.sbNuanceText && this.els.sbNuanceWrapper) {
          this.els.sbNuanceText.textContent = lookupResult.nuance || '';
          this.els.sbNuanceWrapper.classList.toggle('hidden', !lookupResult.nuance);
        }
        this.syncSaveButtonsState(lookupResult);
        if (!this.els.floatingTooltip?.classList.contains('hidden')) {
          if (this.els.ttBanglaText) this.els.ttBanglaText.textContent = lookupResult.bangla;
          if (this.els.ttNuanceNote && this.els.ttExtraMeta) {
            const hasNuance = Boolean(lookupResult.nuance);
            const hasCore = Boolean(lookupResult.coreMeanings && lookupResult.coreMeanings !== lookupResult.bangla);
            this.els.ttNuanceNote.textContent = hasNuance ? `💡 ${lookupResult.nuance}` : '';
            this.els.ttNuanceNote.classList.toggle('hidden', !hasNuance);
            this.els.ttExtraMeta.classList.toggle('hidden', !hasNuance && !hasCore);
          }
          const rect = stateManager.getState().lastSelectionRect;
          if (rect) this.positionTooltip(rect);
        }
      }
      this.renderRecentHistory();
    });
    eventBus.on('pageAi:loading', (p) => this.renderPageAiLoading(p));
    eventBus.on('pageAi:result', (p) => this.renderPageAiResult(p));
    eventBus.on('pageAi:error', (p) => this.renderPageAiError(p));
    eventBus.on('page:changed', () => this.syncPageAiHeader());
    eventBus.on('audiobook:sentenceActive', ({ pageNum, sentenceIndex }) => {
      const state = stateManager.getState();
      if (pageNum !== state.lastPageAiRenderedPage) return;
      this.els.pageAiOutputContainer?.querySelectorAll('[data-pageai-sent-idx]').forEach((el) => {
        const match = parseInt(el.dataset.pageaiSentIdx, 10) === sentenceIndex;
        el.classList.toggle('bg-emerald-500/25', match);
        el.classList.toggle('text-emerald-100', match);
        el.classList.toggle('rounded', match);
        el.classList.toggle('px-0.5', match);
        if (match) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
  }

  _isDesktopSplitView() {
    if (typeof window === 'undefined' || window.innerWidth < 1024 || !this.els.vocabSidebar) return false;
    const style = window.getComputedStyle?.(this.els.vocabSidebar);
    return style ? style.display !== 'none' : this.els.vocabSidebar.getBoundingClientRect().width > 0;
  }

  syncSaveButtonsState(entry = null) {
    const cur = entry || stateManager.getState().currentLookup;
    const savedWords = stateManager.getState().savedWords || [];
    const curEng = String(cur?.english || '').trim().toLowerCase();
    const curTgt = canonicalizeLanguageTag(cur?.targetLanguage || stateManager.getState().targetLanguage || 'bn');
    const isSaved =
      Boolean(curEng) &&
      savedWords.some(
        (w) =>
          String(w.english || '').trim().toLowerCase() === curEng &&
          canonicalizeLanguageTag(w.targetLanguage || 'bn') === curTgt
      );

    const applyBtn = (btn, baseHover = 'hover:bg-white/[0.07]') => {
      if (!btn) return;
      btn.setAttribute('aria-pressed', isSaved ? 'true' : 'false');
      btn.title = isSaved ? 'Saved in Wordbook (click to remove)' : 'Save to Wordbook';
      btn.classList.toggle('text-amber-400', isSaved);
      btn.classList.toggle('[&>svg]:fill-amber-400', isSaved);
      btn.classList.toggle('text-zinc-400', !isSaved);
      btn.classList.toggle('hover:text-amber-300', !isSaved);
      if (baseHover && !btn.classList.contains(baseHover)) {
        // Preserve button styling cleanly
      }
    };
    applyBtn(this.els.sbSaveBtn);
    applyBtn(this.els.ttSaveBtn);
    applyBtn(this.els.miniSaveBtn);
  }

  renderErrorCardHtml(err, scope) {
    const badge = err.httpStatus ? `⚠️ AI Error (HTTP ${err.httpStatus})` : `⚠️ ${err.code || 'AI Notice'}`;
    return `
      <div class="rounded-xl bg-rose-950/45 border border-rose-500/40 p-3 space-y-2 text-left select-text">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <span class="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-200 border border-rose-500/35 text-[10px] font-semibold">${escapeHtml(badge)}</span>
          <span class="text-[10px] font-mono text-rose-300/80">${escapeHtml(aiProvider.getActiveModel())}</span>
        </div>
        <p class="text-[11px] text-rose-100 leading-relaxed break-words">${escapeHtml(err.userMessage || err.message)}</p>
        ${err.fixHint ? `<p class="text-[11px] text-amber-200 bg-zinc-950/60 border border-amber-500/20 rounded-lg px-2.5 py-1.5"><span class="font-semibold text-amber-300">How to fix:</span> ${escapeHtml(err.fixHint)}</p>` : ''}
        <div class="flex flex-wrap items-center gap-1.5">
          <button data-err-action="settings" data-err-scope="${escapeHtml(scope)}" class="err-card-btn px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold transition">⚙️ Settings</button>
          <button data-err-action="retry" data-err-scope="${escapeHtml(scope)}" class="err-card-btn px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700 text-[11px] font-medium transition">🔄 Retry</button>
          <button data-err-action="fallback" data-err-scope="${escapeHtml(scope)}" class="err-card-btn px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/30 text-[11px] font-medium transition">⚡ Use Instant</button>
        </div>
      </div>
    `;
  }

  renderLookupLoading({ text, rect, mode, simplify, offlinePreview, targetLanguage }) {
    const tgtLabel = getLanguageDisplayName(targetLanguage);
    const desktopSplit = this._isDesktopSplitView();

    if (desktopSplit) {
      this.callbacks.onSwitchTab?.('lookup');
      this.els.floatingTooltip?.classList.add('hidden');
      if (rect) this.showMiniBar(rect);
    } else if (rect) {
      this.hideMiniBar();
      if (offlinePreview && mode === 'book-ai') {
        this.renderTooltip({
          english: text,
          bangla: offlinePreview.translated,
          nuance: `📖 Translating in context to ${tgtLabel}...`,
          pos: offlinePreview.pos,
          def: offlinePreview.def,
          source: '⚡ Preview • AI Loading...',
          modeUsed: 'book-ai',
          isSimplified: simplify
        });
      } else {
        this.els.ttEnglishText.textContent = text;
        this.els.ttPos.textContent = '';
        this.els.ttModeBadge.textContent = mode === 'book-ai' ? `📖 Book-Grade AI → ${tgtLabel}` : `⚡ Instant → ${tgtLabel}`;
        this.els.ttLoadingLabel.textContent = `Translating to ${tgtLabel} (${aiProvider.getActiveModel()})...`;
        this.els.ttLoadingBox.classList.remove('hidden');
        this.els.ttErrorCard.classList.add('hidden');
        this.els.ttResultBox.classList.add('hidden');
        this.els.floatingTooltip.classList.remove('hidden');
        this.positionTooltip(rect);
      }
    }

    if (this.els.lookupSourceBadge) {
      this.els.lookupSourceBadge.textContent = mode === 'book-ai' ? '📖 Translating...' : '⚡ Translating...';
    }
    if (this.els.sbWordTitle && text) {
      this.els.sbWordTitle.textContent = text;
    }
    this.els.sidebarLookupEmpty?.classList.add('hidden');
    this.els.sidebarLookupContent?.classList.add('hidden');
    this.els.sidebarLookupError?.classList.add('hidden');
    this.els.sidebarLookupLoading?.classList.remove('hidden');
    if (this.els.sidebarLookupLoadingText) {
      this.els.sidebarLookupLoadingText.textContent = `Translating to ${tgtLabel}...`;
    }
  }

  renderPartialLookup({ text, partialText, rect }) {
    this.els.sidebarLookupLoading?.classList.add('hidden');
    this.els.sidebarLookupContent?.classList.remove('hidden');
    if (this.els.sbWordTitle) {
      this.els.sbWordTitle.textContent = text;
      this.els.sbWordTitle.classList.add('line-clamp-3');
    }
    if (this.els.sbBanglaMeaning) this.els.sbBanglaMeaning.textContent = partialText;
    if (this.els.sbQcBadge) {
      this.els.sbQcBadge.className = 'px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] text-emerald-300 animate-pulse';
      this.els.sbQcBadge.textContent = '✨ Streaming...';
      this.els.sbQcBadge.classList.remove('hidden');
    }
    if (rect && !this._isDesktopSplitView()) {
      this.els.ttLoadingBox?.classList.add('hidden');
      this.els.ttResultBox?.classList.remove('hidden');
      if (this.els.ttBanglaText) this.els.ttBanglaText.textContent = partialText;
      this.positionTooltip(rect);
    }
  }

  renderLookupResult(result, showTooltip = false) {
    this.els.sidebarLookupLoading?.classList.add('hidden');
    this.els.sidebarLookupEmpty?.classList.add('hidden');
    this.els.sidebarLookupError?.classList.add('hidden');
    this.els.sidebarLookupContent?.classList.remove('hidden');

    if (this.els.lookupSourceBadge) this.els.lookupSourceBadge.textContent = result.source;
    if (this.els.sbPhonetic) {
      this.els.sbPhonetic.textContent = result.phonetic || '';
      this.els.sbPhonetic.classList.toggle('hidden', !result.phonetic);
    }
    if (this.els.sbPos) this.els.sbPos.textContent = result.pos || (result.isWord ? 'word' : 'passage');

    const tgtLabel = getLanguageDisplayName(result.targetLanguage || LANGUAGE_CODES.BN);
    const srcLabel = result.sourceLanguage ? getLanguageDisplayName(result.sourceLanguage) : '';
    const srcDir = getTextDirection(result.sourceLanguage);
    const tgtDir = result.direction || getTextDirection(result.targetLanguage);
    const tgtFont = result.fontStack || getFontStackForLanguage(result.targetLanguage);

    if (this.els.sbWordTitle) {
      this.els.sbWordTitle.textContent = result.english;
      this.els.sbWordTitle.classList.add('line-clamp-3');
      this.els.sbWordTitle.dir = srcDir;
      this.els.sbWordTitle.style.fontFamily = getFontStackForLanguage(result.sourceLanguage);
      if (this.els.sbSelectionExpandBtn) {
        this.els.sbSelectionExpandBtn.textContent = 'Show more';
        const fallbackOverflow = String(result.english || '').length > 125;
        this.els.sbSelectionExpandBtn.classList.toggle('hidden', !fallbackOverflow);
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            if (!this.els.sbWordTitle || !this.els.sbSelectionExpandBtn) return;
            const overflows =
              this.els.sbWordTitle.scrollHeight > this.els.sbWordTitle.clientHeight + 2 ||
              String(result.english || '').length > 125;
            this.els.sbSelectionExpandBtn.classList.toggle('hidden', !overflows);
          });
        }
      }
    }
    if (this.els.sbBanglaLabel) {
      this.els.sbBanglaLabel.textContent = `${result.modeUsed === 'book-ai' ? '📖' : '⚡'} ${srcLabel ? `${srcLabel} → ` : ''}${tgtLabel}`;
    }
    if (this.els.sbBanglaMeaning) {
      this.els.sbBanglaMeaning.textContent = result.bangla;
      this.els.sbBanglaMeaning.dir = tgtDir;
      this.els.sbBanglaMeaning.style.fontFamily = tgtFont;
    }

    this.updateQcBadges(result.qcStatus || null);

    if (result.coreMeanings && result.coreMeanings !== result.bangla) {
      this.els.sbCoreMeanings.textContent = result.coreMeanings;
      this.els.sbCoreMeaningsWrapper.classList.remove('hidden');
    } else {
      this.els.sbCoreMeaningsWrapper.classList.add('hidden');
    }

    if (result.nuance) {
      this.els.sbNuanceText.textContent = result.nuance;
      this.els.sbNuanceWrapper.classList.remove('hidden');
    } else {
      this.els.sbNuanceWrapper.classList.add('hidden');
    }

    if (result.contextSentence && result.isWord) {
      this.els.sbBookContextText.textContent = `"${result.contextSentence}"`;
      this.els.sbBookContextWrapper.classList.remove('hidden');
    } else {
      this.els.sbBookContextWrapper.classList.add('hidden');
    }

    if (result.def) {
      this.els.sbDefinition.textContent = result.def;
      this.els.sbEnglishDetails.classList.remove('hidden');
    } else {
      this.els.sbEnglishDetails.classList.add('hidden');
    }

    if (result.example) {
      this.els.sbExample.textContent = `"${result.example}"`;
      this.els.sbExampleWrapper.classList.remove('hidden');
    } else {
      this.els.sbExampleWrapper.classList.add('hidden');
    }

    if (this.els.sbSpeakBtn) {
      const srcTtsOk = getRegistryEntry(result.sourceLanguage || 'en')?.tts?.supported !== false;
      this.els.sbSpeakBtn.disabled = !srcTtsOk;
      this.els.sbSpeakBtn.title = srcTtsOk ? 'Listen Source Pronunciation' : 'TTS unavailable for this language';
    }
    if (this.els.sbSpeakBnBtn) {
      const tgtTtsOk = getRegistryEntry(result.targetLanguage || 'bn')?.tts?.supported !== false;
      this.els.sbSpeakBnBtn.disabled = !tgtTtsOk;
      this.els.sbSpeakBnBtn.title = tgtTtsOk ? 'Listen Translation' : 'TTS unavailable for this language';
    }

    this.renderRecentHistory();
    this.syncSaveButtonsState(result);

    const desktopSplit = this._isDesktopSplitView();
    if (desktopSplit) {
      this.els.floatingTooltip?.classList.add('hidden');
      stateManager.getState().ui.tooltipVisible = false;
      const rect = stateManager.getState().lastSelectionRect;
      if (showTooltip && rect) {
        this.showMiniBar(rect);
      }
    } else if (showTooltip || !this.els.floatingTooltip?.classList.contains('hidden')) {
      this.hideMiniBar();
      this.renderTooltip(result);
    }

    if (stateManager.getState().bnAutoPlay && result.bangla && !result.sameLanguageSkipped) {
      audioPlayer.speak(result.bangla, result.targetLanguage || LANGUAGE_CODES.BN, {
        id: showTooltip ? 'tooltip-lookup' : 'sidebar-lookup'
      });
    }
  }

  renderTooltip(result) {
    stateManager.getState().ui.tooltipVisible = true;
    this.els.ttLoadingBox?.classList.add('hidden');
    this.els.ttErrorCard?.classList.add('hidden');
    this.els.ttResultBox?.classList.remove('hidden');
    this.els.floatingTooltip?.classList.remove('hidden');

    if (this.els.ttSpeakBtn) {
      const srcTtsOk = getRegistryEntry(result.sourceLanguage || 'en')?.tts?.supported !== false;
      this.els.ttSpeakBtn.disabled = !srcTtsOk;
      this.els.ttSpeakBtn.title = srcTtsOk ? 'Listen Source' : 'TTS unavailable for this language';
    }
    if (this.els.ttSpeakBnBtn) {
      const tgtTtsOk = getRegistryEntry(result.targetLanguage || 'bn')?.tts?.supported !== false;
      this.els.ttSpeakBnBtn.disabled = !tgtTtsOk;
      this.els.ttSpeakBnBtn.title = tgtTtsOk ? 'Listen Translation' : 'TTS unavailable for this language';
    }
    if (this.els.ttToggleLiteralBtn) {
      const instantOk = aiProvider.checkPairCapability(result.sourceLanguage, result.targetLanguage, 'basic').supported;
      this.els.ttToggleLiteralBtn.disabled = result.modeUsed === 'book-ai' && !instantOk;
      this.els.ttToggleLiteralBtn.title =
        result.modeUsed === 'book-ai' && !instantOk
          ? 'Instant mode is unavailable for this language pair'
          : '';
    }

    const srcDir = getTextDirection(result.sourceLanguage);
    const tgtDir = result.direction || getTextDirection(result.targetLanguage);
    const tgtFont = result.fontStack || getFontStackForLanguage(result.targetLanguage);

    this.els.ttEnglishText.textContent = result.english;
    this.els.ttEnglishText.dir = srcDir;
    this.els.ttPos.textContent = result.pos ? `(${result.pos})` : '';
    this.els.ttModeBadge.textContent = result.source;
    this.els.ttBanglaText.textContent = result.bangla;
    this.els.ttBanglaText.dir = tgtDir;
    this.els.ttBanglaText.style.fontFamily = tgtFont;
    this.updateQcBadges(result.qcStatus || null);

    const hasCore = Boolean(result.coreMeanings && result.coreMeanings !== result.bangla);
    const hasNuance = Boolean(result.nuance);
    if (hasCore || hasNuance) {
      this.els.ttCoreMeanings.textContent = hasCore ? `Core: ${result.coreMeanings}` : '';
      this.els.ttCoreMeanings.classList.toggle('hidden', !hasCore);
      this.els.ttNuanceNote.textContent = hasNuance ? `💡 ${result.nuance}` : '';
      this.els.ttNuanceNote.classList.toggle('hidden', !hasNuance);
      this.els.ttExtraMeta.classList.remove('hidden');
    } else {
      this.els.ttExtraMeta.classList.add('hidden');
    }

    this.els.ttEnglishDef.textContent = result.def || '';
    this.els.ttEnglishDef.classList.toggle('hidden', !result.def);
    if (this.els.ttToggleLiteralLabel) {
      this.els.ttToggleLiteralLabel.textContent = result.modeUsed === 'book-ai' ? 'Switch to Instant' : 'Try Book-Grade AI';
    }

    const rect = stateManager.getState().lastSelectionRect;
    if (rect) this.positionTooltip(rect);
    this.syncSaveButtonsState(result);
  }

  showMiniBar(rect) {
    const bar = this.els.selectionMiniBar;
    if (!bar || !rect || typeof window === 'undefined') return;
    this._miniBarAnchorScrollTop = document.getElementById('readerViewport')?.scrollTop || 0;
    bar.classList.remove('hidden');
    bar.classList.add('flex');
    const barWidth = Math.min(250, bar.offsetWidth || 215);
    const barHeight = bar.offsetHeight || 38;
    const pad = 12;
    let left = rect.left + rect.width / 2 - barWidth / 2;
    left = Math.max(pad, Math.min(window.innerWidth - barWidth - pad, left));
    let top = rect.top - barHeight - 8;
    if (top < 60) {
      top = Math.min(window.innerHeight - 96 - barHeight, rect.bottom + 8);
    }
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.max(56, Math.round(top))}px`;
  }

  hideMiniBar() {
    if (!this.els.selectionMiniBar) return;
    this.els.selectionMiniBar.classList.add('hidden');
    this.els.selectionMiniBar.classList.remove('flex');
  }

  positionTooltip(rect) {
    const tooltip = this.els.floatingTooltip;
    if (!tooltip || window.innerWidth < 640) return;
    const padding = 12;
    const ttWidth = Math.min(390, window.innerWidth - padding * 2);
    const maxAllowedHeight = Math.max(220, Math.min(540, window.innerHeight - padding * 2));
    tooltip.style.maxHeight = `${maxAllowedHeight}px`;

    const ttHeight = Math.min(tooltip.offsetHeight || 260, maxAllowedHeight);
    let left = rect.left + rect.width / 2 - ttWidth / 2;
    left = Math.max(padding, Math.min(window.innerWidth - ttWidth - padding, left));

    let top = rect.bottom + 10;
    if (top + ttHeight > window.innerHeight - padding) {
      const aboveTop = rect.top - ttHeight - 10;
      if (aboveTop >= padding) {
        top = aboveTop;
      } else {
        // Clamp cleanly inside viewport so header and close button remain reachable
        top = Math.max(padding, window.innerHeight - ttHeight - padding);
      }
    }
    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
  }

  hideTooltip({ emitCleared = true } = {}) {
    stateManager.getState().ui.tooltipVisible = false;
    if (stateManager.getState().audioState.activeId === 'tooltip-lookup') {
      audioPlayer.stop();
    }
    this.els.floatingTooltip?.classList.add('hidden');
    this.hideMiniBar();
    if (emitCleared) {
      const sel = typeof window !== 'undefined' ? window.getSelection?.() : null;
      if (!sel || sel.isCollapsed) {
        eventBus.emit('selection:cleared');
      }
    }
  }

  renderLookupError({ error, lookupText, showInTooltip }) {
    const last = stateManager.getState().lastLookupRequest;
    const onRetry = () => {
      if (!last) return;
      translationManager.lookup(last.rawText, {
        contextSentence: last.contextSentence,
        forceMode: 'book-ai',
        simplify: last.simplify,
        rect: showInTooltip ? stateManager.getState().lastSelectionRect : null,
        skipCache: true
      });
    };
    const onFallback = () => {
      if (!last) return;
      translationManager.lookup(last.rawText, {
        contextSentence: last.contextSentence,
        forceMode: 'basic',
        rect: showInTooltip ? stateManager.getState().lastSelectionRect : null
      });
    };

    this.errorCallbacks.sidebar = { onRetry, onFallback };
    if (this.els.lookupSourceBadge) {
      this.els.lookupSourceBadge.textContent = '⚠️ Error';
    }
    this.els.sidebarLookupLoading?.classList.add('hidden');
    this.els.sidebarLookupEmpty?.classList.add('hidden');
    this.els.sidebarLookupContent?.classList.add('hidden');
    this.els.sidebarLookupError.innerHTML = this.renderErrorCardHtml(error, 'sidebar');
    this.els.sidebarLookupError.classList.remove('hidden');

    if (showInTooltip && !this._isDesktopSplitView()) {
      this.errorCallbacks.tooltip = { onRetry, onFallback };
      this.els.ttEnglishText.textContent = lookupText;
      this.els.ttLoadingBox?.classList.add('hidden');
      this.els.ttResultBox?.classList.add('hidden');
      this.els.ttErrorCard.innerHTML = this.renderErrorCardHtml(error, 'tooltip');
      this.els.ttErrorCard.classList.remove('hidden');
      this.els.floatingTooltip?.classList.remove('hidden');
      if (stateManager.getState().lastSelectionRect) this.positionTooltip(stateManager.getState().lastSelectionRect);
    }
  }

  updateQcBadges(status) {
    const apply = (el) => {
      if (!el) return;
      if (!status || status === 'disabled') {
        el.classList.add('hidden');
        return;
      }
      el.classList.remove('hidden');
      if (status === 'pending') {
        el.className = 'px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-[10px] text-violet-300 animate-pulse';
        el.textContent = '✨ QC reviewing...';
      } else if (status === 'corrected') {
        el.className = 'px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] text-emerald-300';
        el.textContent = '✓ QC Corrected';
      } else if (status === 'human-review') {
        el.className = 'px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] text-amber-300';
        el.textContent = '⚠ Review Suggested';
      } else {
        el.className = 'px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] text-sky-300';
        el.textContent = '✓ QC Verified';
      }
    };
    apply(this.els.sbQcBadge);
    apply(this.els.ttQcBadge);
  }

  renderRecentHistory() {
    const state = stateManager.getState();
    const history = state.history || [];
    if (!this.els.recentHistoryList) return;
    if (history.length === 0) {
      this.els.recentHistoryList.innerHTML = '<p class="text-xs text-zinc-600 italic py-3 text-center">Words you highlight in the book will appear here.</p>';
      return;
    }
    const savedWords = state.savedWords || [];

    this.els.recentHistoryList.innerHTML = history
      .map((item, idx) => {
        const pairLabel = `${item.sourceLanguage || '?'} → ${item.targetLanguage || 'bn'}`;
        const srcDir = getTextDirection(item.sourceLanguage);
        const tgtDir = item.direction || getTextDirection(item.targetLanguage);
        const key = item.id || `${idx}:${item.english}`;
        const expanded = this.expandedHistoryIds.has(key);
        const clampCls = expanded ? '' : 'line-clamp-2';
        const isSaved = savedWords.some(
          (w) =>
            String(w.english || '').trim().toLowerCase() === String(item.english || '').trim().toLowerCase() &&
            canonicalizeLanguageTag(w.targetLanguage || 'bn') === canonicalizeLanguageTag(item.targetLanguage || 'bn')
        );

        return `
        <div data-history-idx="${idx}" class="history-item-btn group relative w-full text-start p-2.5 rounded-xl bg-white/[0.025] hover:bg-white/[0.06] border border-white/[0.08] flex items-start justify-between gap-2 transition cursor-pointer">
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-1.5">
              <div dir="${srcDir}" class="text-xs font-semibold text-zinc-100 break-words ${clampCls}">${escapeHtml(item.english)}</div>
              <span class="px-1.5 py-0.5 rounded bg-[#0B0F14] border border-white/10 text-[9px] font-mono text-zinc-400 shrink-0">${escapeHtml(pairLabel)}</span>
            </div>
            <div dir="${tgtDir}" class="font-bn text-xs text-emerald-300/95 break-words ${clampCls} mt-0.5 leading-relaxed">${escapeHtml(item.bangla)}</div>
          </div>
          <div class="flex items-center gap-0.5 shrink-0 opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition">
            <button type="button" data-history-action="save" data-history-idx="${idx}" title="${isSaved ? 'Saved in Wordbook' : 'Save to Wordbook'}" class="p-1 rounded-md hover:bg-white/[0.1] ${isSaved ? 'text-amber-400' : 'text-zinc-400 hover:text-amber-300'} transition">
              <i data-lucide="bookmark" class="w-3.5 h-3.5"></i>
            </button>
            <button type="button" data-history-action="delete" data-history-idx="${idx}" title="Remove from Recent Lookups" class="px-1.5 py-0.5 rounded-md hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 text-xs font-semibold transition">×</button>
          </div>
        </div>
      `;
      })
      .join('');
    this.callbacks.onRefreshIcons?.(this.els.recentHistoryList);
  }

  setActivePageAiButton(action) {
    stateManager.getState().pageAiActiveAction = action;
    this.els.summaryDepthBar?.classList.toggle('hidden', action !== 'summary');
    document.querySelectorAll('.page-ai-action-btn').forEach((btn) => {
      const isActive = btn.dataset.pageAction === action;
      btn.className = isActive
        ? 'page-ai-action-btn py-2 px-2 rounded-xl bg-emerald-600/20 text-emerald-300 border border-emerald-500/35 text-[11px] font-bn font-semibold transition flex flex-col items-center gap-1'
        : 'page-ai-action-btn py-2 px-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 text-[11px] font-bn font-medium transition flex flex-col items-center gap-1';
    });
  }

  setSummaryDepth(depth) {
    stateManager.getState().summaryDepth = depth;
    const isConcise = depth === 'concise';
    if (this.els.summaryDepthConciseBtn) {
      this.els.summaryDepthConciseBtn.className = isConcise
        ? 'px-2 py-0.5 rounded-md text-[10px] font-bn font-semibold bg-sky-500/20 text-sky-300 border border-sky-500/30 transition'
        : 'px-2 py-0.5 rounded-md text-[10px] font-bn font-medium text-zinc-400 hover:text-zinc-200 transition';
    }
    if (this.els.summaryDepthDetailedBtn) {
      this.els.summaryDepthDetailedBtn.className = !isConcise
        ? 'px-2 py-0.5 rounded-md text-[10px] font-bn font-semibold bg-sky-500/20 text-sky-300 border border-sky-500/30 transition'
        : 'px-2 py-0.5 rounded-md text-[10px] font-bn font-medium text-zinc-400 hover:text-zinc-200 transition';
    }
  }

  syncPageAiHeader() {
    const state = stateManager.getState();
    if (this.els.pageAiTargetPageInput) {
      this.els.pageAiTargetPageInput.max = state.totalPages || 1;
      this.els.pageAiTargetPageInput.value = state.currentPage;
    }
    if (this.els.pageAiCurrentLabel) {
      this.els.pageAiCurrentLabel.textContent = state.totalPages > 0
        ? `Page ${state.currentPage} of ${state.totalPages}`
        : 'Page AI Studio';
    }
    const hasOutput = !this.els.pageAiOutputContainer?.classList.contains('hidden');
    if (hasOutput && state.lastPageAiRenderedPage && state.lastPageAiRenderedPage !== state.currentPage) {
      this.els.pageAiMismatchText.textContent = `You moved to Page ${state.currentPage}`;
      this.els.pageAiMismatchBar?.classList.remove('hidden');
    } else {
      this.els.pageAiMismatchBar?.classList.add('hidden');
    }
  }

  renderPageAiLoading({ action, pageNum, targetLanguage }) {
    this.setActivePageAiButton(action);
    this.els.pageAiPageMismatchBar?.classList.add('hidden');
    this.els.pageAiEmptyState?.classList.add('hidden');
    this.els.pageAiOutputContainer?.classList.add('hidden');
    this.els.pageAiLoading?.classList.remove('hidden');
    if (this.els.pageAiLoadingTitle) {
      this.els.pageAiLoadingTitle.textContent = `Page ${pageNum} → ${getLanguageDisplayName(targetLanguage)} (${action})...`;
    }
    if (this.els.pageAiLoadingSub) {
      this.els.pageAiLoadingSub.textContent = `Using ${aiProvider.getActiveModel()}`;
    }
  }

  _buildAudioTransportHtml(audioId, actionName, ttsSupported, curSpeed = 0.94) {
    const speeds = [0.85, 0.94, 1.0, 1.15, 1.25];
    return `
      <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div class="flex items-center gap-1.5">
          <button data-page-ui-action="${actionName}" data-bn-audio-id="${audioId}" data-idle-label="▶ Listen" data-stop-label="⏹ Stop" ${ttsSupported ? '' : 'disabled title="TTS unavailable for target language"'} class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-200 border border-emerald-500/40 text-[11px] font-semibold transition disabled:opacity-35 disabled:cursor-not-allowed">
            <span class="bn-audio-spinner hidden w-3 h-3 border-2 border-emerald-300 border-t-transparent rounded-full animate-spin shrink-0"></span>
            <span class="bn-audio-label">▶ Listen</span>
          </button>
          <button type="button" data-page-ui-action="open-hands-free" title="Open Full-Screen AMOLED Hands-Free Audiobook Mode" class="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[10px] font-semibold text-zinc-200">Hands-Free</button>
          <div data-audio-transport="${audioId}" class="hidden inline-flex items-center gap-1 bg-[#141517] border border-emerald-500/35 rounded-lg px-1.5 py-0.5">
            <button data-page-ui-action="skip-prev-audio" title="Previous Sentence" class="px-1 py-0.5 rounded hover:bg-white/[0.08] text-zinc-300 text-xs">‹</button>
            <button data-page-ui-action="pause-page-audio" data-audio-pause-btn="${audioId}" title="Pause / Resume" class="px-1.5 py-0.5 rounded hover:bg-white/[0.08] text-emerald-300 text-[10px] font-semibold">⏸ Pause</button>
            <button data-page-ui-action="skip-next-audio" title="Next Sentence" class="px-1 py-0.5 rounded hover:bg-white/[0.08] text-zinc-300 text-xs">›</button>
            <span data-audio-chunk-label="${audioId}" class="text-[10px] font-mono text-zinc-400 px-1">1/1</span>
          </div>
        </div>
        <div class="flex items-center gap-0.5 bg-[#141517] border border-white/[0.08] rounded-lg p-0.5">
          ${speeds
            .map((sp) => {
              const active = Math.abs(Number(curSpeed) - sp) < 0.01;
              return `<button type="button" data-page-ui-action="audio-speed" data-audio-speed="${sp}" class="${
                active
                  ? 'px-1.5 py-0.5 rounded bg-emerald-500/20 text-[#34D399] border border-emerald-500/40 text-[10px] font-mono font-semibold'
                  : 'px-1.5 py-0.5 rounded text-zinc-400 hover:text-zinc-200 border border-transparent text-[10px] font-mono'
              }">${sp}x</button>`;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  renderPageAiResult({ action, pageNum, sourceLanguage, targetLanguage, data }) {
    const state = stateManager.getState();
    state.lastRenderedPageSourceLang = sourceLanguage || state.sourceLanguage || 'en';
    this.els.pageAiLoading?.classList.add('hidden');
    this.els.pageAiOutputContainer?.classList.remove('hidden');

    const tgtDir = getTextDirection(targetLanguage);
    const tgtFont = getFontStackForLanguage(targetLanguage);
    const pairTag = sourceLanguage ? `${sourceLanguage} → ${targetLanguage}` : targetLanguage;
    const tgtTtsOk = getRegistryEntry(targetLanguage)?.tts?.supported !== false;
    const srcTtsOk = getRegistryEntry(sourceLanguage || 'en')?.tts?.supported !== false;

    if (action === 'translate') {
      const paragraphs = data?.paragraphs || [];
      state.lastPageAiRenderedPage = pageNum;
      state.lastPageAiPlainText = [data?.title || '', ...paragraphs].filter(Boolean).join('\n\n');
      let globalSentIdx = 0;
      const paraHtml = paragraphs
        .map((p) => {
          const sents = splitTranslationSentences(p);
          return `<p>${sents
            .map((s) => `<span data-pageai-sent-idx="${globalSentIdx++}" class="transition">${escapeHtml(s)}</span>`)
            .join(' ')}</p>`;
        })
        .join('');
      const resolvedFont =
        state.bnFontFamily === 'sans'
          ? "'Noto Sans Bengali', 'Hind Siliguri', sans-serif"
          : tgtFont;
      const lineHeight = Number(state.bnLineHeight) || 1.85;

      this.els.pageAiOutputContainer.innerHTML = `
        <div class="bg-gradient-to-b from-zinc-950 to-zinc-900/80 border border-emerald-500/25 rounded-2xl p-4 space-y-3">
          <div class="pb-2 border-b border-zinc-800/80 space-y-1.5">
            <span class="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold block">📖 Page ${pageNum} (${escapeHtml(pairTag)})</span>
            ${this._buildAudioTransportHtml('page-translate', 'toggle-page-audio', tgtTtsOk, state.bnSpeed)}
          </div>
          ${data?.sameLanguageNotice ? '<p class="text-[11px] text-amber-300">Source matches target language; showing original text.</p>' : ''}
          ${data?.chunkCount > 1 ? `<p class="text-[11px] text-sky-300">Long page translated cleanly across ${data.chunkCount} sentence chunks.</p>` : ''}
          ${data?.title ? `<h4 dir="${tgtDir}" style="font-family: ${escapeHtml(resolvedFont)}" class="text-base font-bold text-white">${escapeHtml(data.title)}</h4>` : ''}
          <div dir="${tgtDir}" style="--bn-font-size: ${state.bnFontSize}px; line-height: ${lineHeight}; font-family: ${escapeHtml(resolvedFont)}" class="bn-book-prose logical-prose text-zinc-100">
            ${paraHtml}
          </div>
        </div>
      `;
    } else if (action === 'vocab') {
      const words = data?.words || [];
      state.lastRenderedPageVocab = words;
      state.lastPageAiPlainText = words.map((w) => `${w.word}: ${w.meaning || w.bangla}`).join('\n');
      this.els.pageAiOutputContainer.innerHTML = `
        <div class="space-y-2">
          ${words
            .map(
              (w, idx) => `
            <div class="bg-zinc-950 border border-zinc-800 rounded-xl p-3 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <span dir="${getTextDirection(sourceLanguage)}" class="text-sm font-bold text-white">${escapeHtml(w.word)}</span>
                <div class="flex items-center gap-1">
                  <button data-page-ui-action="speak-en" data-speak-word="${escapeHtml(w.word)}" data-lang="${escapeHtml(sourceLanguage || 'en')}" ${srcTtsOk ? '' : 'disabled title="TTS unavailable for source language"'} class="p-1 rounded bg-zinc-900 text-sky-400 disabled:opacity-35 disabled:cursor-not-allowed"><i data-lucide="volume-2" class="w-3.5 h-3.5"></i></button>
                  <button data-page-ui-action="save-vocab" data-save-idx="${idx}" data-page-num="${pageNum}" class="p-1 rounded bg-zinc-900 text-amber-400"><i data-lucide="bookmark-plus" class="w-3.5 h-3.5"></i></button>
                </div>
              </div>
              <p dir="${tgtDir}" style="font-family: ${escapeHtml(tgtFont)}" class="text-sm text-emerald-300">${escapeHtml(w.meaning || w.bangla)}</p>
              ${w.note ? `<p dir="${tgtDir}" class="text-[11px] text-zinc-400">${escapeHtml(w.note)}</p>` : ''}
            </div>
          `
            )
            .join('')}
        </div>
      `;
    } else {
      const bullets = data?.bullets || [];
      const summarySpeech = [data?.headline || '', data?.overview || '', ...bullets].filter(Boolean).join('. ');
      state.lastRenderedSummaryMeta = { pageNum, englishGist: data?.englishGist || '', summarySpeech };
      state.lastPageAiPlainText = summarySpeech;
      this.els.pageAiOutputContainer.innerHTML = `
        <div class="bg-zinc-950 border border-sky-500/25 rounded-2xl p-4 space-y-3">
          <div class="pb-2 border-b border-zinc-800/80 space-y-1.5">
            <span class="text-[10px] uppercase tracking-wider text-sky-400 font-semibold block">📝 Page ${pageNum} Summary (${escapeHtml(pairTag)})</span>
            ${this._buildAudioTransportHtml('page-summary', 'speak-summary-bn', tgtTtsOk, state.bnSpeed)}
          </div>
          ${data?.headline ? `<h4 dir="${tgtDir}" style="font-family: ${escapeHtml(tgtFont)}" class="text-base font-bold text-white">${escapeHtml(data.headline)}</h4>` : ''}
          ${data?.overview ? `<p dir="${tgtDir}" style="--bn-font-size: ${state.bnFontSize}px; font-family: ${escapeHtml(tgtFont)}" class="bn-book-prose text-zinc-100">${escapeHtml(data.overview)}</p>` : ''}
          <ul dir="${tgtDir}" style="font-family: ${escapeHtml(tgtFont)}" class="space-y-1.5 text-xs text-zinc-200 list-disc ps-4">${bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>
          <div class="pt-2 border-t border-zinc-800 flex justify-between">
            <button data-page-ui-action="summary-prev" data-target-page="${Math.max(1, pageNum - 1)}" ${pageNum <= 1 ? 'disabled' : ''} class="px-2.5 py-1 rounded bg-zinc-900 text-[11px] text-zinc-300 disabled:opacity-40">← Page ${Math.max(1, pageNum - 1)}</button>
            <button data-page-ui-action="summary-next" data-target-page="${Math.min(state.totalPages, pageNum + 1)}" ${pageNum >= state.totalPages ? 'disabled' : ''} class="px-2.5 py-1 rounded bg-sky-600/20 text-[11px] text-sky-300 disabled:opacity-40">Page ${Math.min(state.totalPages, pageNum + 1)} →</button>
          </div>
        </div>
      `;
    }
    this.callbacks.onRefreshIcons?.(this.els.pageAiOutputContainer);
  }

  renderPageAiError({ action, pageNum, error }) {
    this.els.pageAiLoading?.classList.add('hidden');
    this.els.pageAiOutputContainer?.classList.remove('hidden');

    if (error.code === 'NO_TEXT_ON_PAGE') {
      this.els.pageAiOutputContainer.innerHTML = `
        <div class="p-4 rounded-2xl bg-zinc-950 border border-zinc-800 text-center space-y-2.5">
          <p class="text-xs text-amber-300 font-medium">${escapeHtml(error.userMessage)}</p>
          <p class="text-[11px] text-zinc-400">${escapeHtml(error.fixHint)}</p>
          <button data-page-ui-action="run-ocr" data-page-num="${pageNum}" class="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold">🔍 Run OCR on Page ${pageNum}</button>
        </div>
      `;
      return;
    }

    this.errorCallbacks.pageai = {
      onRetry: () => translationManager.runPageAi(action, pageNum, { skipCache: true }),
      onFallback: () => translationManager.runPageAi(action, pageNum, { forceInstant: true, skipCache: true })
    };
    this.els.pageAiOutputContainer.innerHTML = this.renderErrorCardHtml(error, 'pageai');
  }

  updateBnFontSize(delta) {
    const state = stateManager.getState();
    state.bnFontSize = Math.max(13, Math.min(24, state.bnFontSize + delta));
    settingsManager.save(state);
    this._applyLivePageAiTypography();
  }

  _applyLivePageAiTypography() {
    const state = stateManager.getState();
    const fam =
      state.bnFontFamily === 'sans'
        ? "'Noto Sans Bengali', 'Hind Siliguri', sans-serif"
        : "'Noto Serif Bengali', 'Hind Siliguri', serif";
    const lh = Number(state.bnLineHeight) || 1.85;
    this.els.pageAiOutputContainer?.querySelectorAll('.bn-book-prose').forEach((el) => {
      el.style.setProperty('--bn-font-size', `${state.bnFontSize}px`);
      el.style.lineHeight = String(lh);
      el.style.fontFamily = fam;
    });
  }
}

export const translationUI = new TranslationUI();
