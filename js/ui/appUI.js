/**
 * BoiPoka Studio v7 — Master UI Shell Coordinator
 * Manages Tabs, Themes, Wordbook, 3D Flashcards, Performance Monitor, About Modal & Shortcuts.
 */

import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkPlus,
  BookOpen,
  BookOpenText,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  FileUp,
  FolderOpen,
  Info,
  Languages,
  Layers,
  ListChecks,
  Moon,
  ScanText,
  ScrollText,
  Search,
  Settings2,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
  createIcons
} from 'lucide';
import { LANGUAGE_REGISTRY_VERSION, STARTER_FLASHCARDS } from '../config/constants.js';

const BUNDLED_LUCIDE_ICONS = {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkPlus,
  BookOpen,
  BookOpenText,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  FileUp,
  FolderOpen,
  Info,
  Languages,
  Layers,
  ListChecks,
  Moon,
  ScanText,
  ScrollText,
  Search,
  Settings2,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Volume2,
  X,
  ZoomIn,
  ZoomOut
};
import { canonicalizeLanguageTag, getRegistryEntry, getTextDirection } from '../config/languageRegistry.js';
import { errorHandler } from '../core/errorHandler.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { ocrManager } from '../ocr/ocrManager.js';
import { pageManager } from '../pdf/pageManager.js';
import { pdfRenderer } from '../pdf/pdfRenderer.js';
import { textExtractor } from '../pdf/textExtractor.js';
import { database } from '../storage/database.js';
import { settingsManager } from '../storage/settingsManager.js';
import { translationCache } from '../translation/translationCache.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { copyTextToClipboard, escapeHtml } from '../utils/helpers.js';
import { perfMonitor } from '../utils/performance.js';
import { languageUI } from './languageUI.js';
import { qualityUI } from './qualityUI.js';
import { readerUI } from './readerUI.js';
import { settingsUI } from './settingsUI.js';
import { translationUI } from './translationUI.js';

export class AppUI {
  init() {
    this.toastTimer = null;
    this.savedSearchTimer = null;

    this.els = {
      openPdfMenuBtn: document.getElementById('openPdfMenuBtn'),
      openPdfMenu: document.getElementById('openPdfMenu'),
      workspaceMenuBtn: document.getElementById('workspaceMenuBtn'),
      desktopWorkspaceMenuBtn: document.getElementById('desktopWorkspaceMenuBtn'),
      mobileStudioBtn: document.getElementById('mobileStudioBtn'),
      workspaceMenuPopover: document.getElementById('workspaceMenuPopover'),
      sidebarResizer: document.getElementById('sidebarResizer'),
      dividerCollapseBtn: document.getElementById('dividerCollapseBtn'),

      modeBookAiBtn: document.getElementById('modeBookAiBtn'),
      modeBasicBtn: document.getElementById('modeBasicBtn'),
      toggleSidebarBtn: document.getElementById('toggleSidebarBtn'),
      closeSidebarMobileBtn: document.getElementById('closeSidebarMobileBtn'),
      vocabSidebar: document.getElementById('vocabSidebar'),
      savedCountBadge: document.getElementById('savedCountBadge'),
      tabSavedCount: document.getElementById('tabSavedCount'),
      savedWordsHeaderCount: document.getElementById('savedWordsHeaderCount'),
      savedSearchInput: document.getElementById('savedSearchInput'),
      savedWordsList: document.getElementById('savedWordsList'),
      copyAllWordsBtn: document.getElementById('copyAllWordsBtn'),
      exportCsvBtn: document.getElementById('exportCsvBtn'),

      // Tabs
      tabPanelLookup: document.getElementById('tabPanelLookup'),
      tabPanelPageAi: document.getElementById('tabPanelPageAi'),
      tabPanelQuality: document.getElementById('tabPanelQuality'),
      tabPanelSaved: document.getElementById('tabPanelSaved'),
      tabPanelFlashcards: document.getElementById('tabPanelFlashcards'),

      // Flashcards
      fcDeckBadge: document.getElementById('fcDeckBadge'),
      fcIndexLabel: document.getElementById('fcIndexLabel'),
      fcTotalLabel: document.getElementById('fcTotalLabel'),
      fcProgressBar: document.getElementById('fcProgressBar'),
      flashcardBox: document.getElementById('flashcardBox'),
      flashcardInner: document.getElementById('flashcardInner'),
      fcPosBadge: document.getElementById('fcPosBadge'),
      fcFrontWord: document.getElementById('fcFrontWord'),
      fcBackBangla: document.getElementById('fcBackBangla'),
      fcBackDef: document.getElementById('fcBackDef'),
      fcSpeakBtn: document.getElementById('fcSpeakBtn'),
      fcSpeakBnBtn: document.getElementById('fcSpeakBnBtn'),
      fcSaveStarterBtn: document.getElementById('fcSaveStarterBtn'),
      fcShuffleBtn: document.getElementById('fcShuffleBtn'),
      fcPrevBtn: document.getElementById('fcPrevBtn'),
      fcNextBtn: document.getElementById('fcNextBtn'),

      // About Modal
      aboutModal: document.getElementById('aboutModal'),
      openAboutBtn: document.getElementById('openAboutBtn'),
      emptyOpenAboutBtn: document.getElementById('emptyOpenAboutBtn'),
      closeAboutBtn: document.getElementById('closeAboutBtn'),
      aboutDoneBtn: document.getElementById('aboutDoneBtn'),
      copyOwnerEmailBtn: document.getElementById('copyOwnerEmailBtn'),

      // Perf Modal
      perfModal: document.getElementById('perfModal'),
      openPerfBtn: document.getElementById('openPerfBtn'),
      closePerfBtn: document.getElementById('closePerfBtn'),
      perfDoneBtn: document.getElementById('perfDoneBtn'),
      perfRefreshBtn: document.getElementById('perfRefreshBtn'),
      perfSweepMemBtn: document.getElementById('perfSweepMemBtn'),
      perfClearDbBtn: document.getElementById('perfClearDbBtn'),
      perfModalBody: document.getElementById('perfModalBody'),

      toastNotification: document.getElementById('toastNotification'),
      toastIcon: document.getElementById('toastIcon'),
      toastMessage: document.getElementById('toastMessage')
    };

    readerUI.init({ onHideTooltip: () => translationUI.hideTooltip() });
    translationUI.init({
      onSaveWord: (entry) => this.saveWordToWordbook(entry),
      onOpenSettings: () => settingsUI.open(),
      onSwitchTab: (tab) => this.switchSidebarTab(tab),
      onRefreshIcons: (root) => this.refreshIcons(root)
    });
    languageUI.init();
    qualityUI.init();
    settingsUI.init();

    this._bindEvents();
    this.applyTheme(stateManager.getState().theme);
    this.applyTranslationMode(stateManager.getState().translationMode);
    this.resetFlashcardOrder();
    this.renderSavedWords();
    this.renderFlashcards();
    this.refreshIcons();
  }

  refreshIcons(rootEl = null) {
    if (typeof document === 'undefined') return;
    try {
      createIcons({
        icons: BUNDLED_LUCIDE_ICONS,
        ...(rootEl ? { root: rootEl } : {})
      });
    } catch {
      createIcons({ icons: BUNDLED_LUCIDE_ICONS });
    }
  }

  showToast(payload, type = 'success') {
    if (!this.els.toastNotification || !this.els.toastMessage) return;
    const msg = typeof payload === 'string' ? payload : payload?.message || '';
    const kind = typeof payload === 'object' && payload?.type ? payload.type : type;
    this.els.toastMessage.textContent = msg;
    if (this.els.toastIcon) {
      if (kind === 'error' || kind === 'warning') {
        this.els.toastIcon.textContent = '⚠';
        this.els.toastIcon.className = 'text-amber-400 shrink-0 font-bold';
      } else {
        this.els.toastIcon.textContent = '✓';
        this.els.toastIcon.className = 'text-emerald-400 shrink-0 font-bold';
      }
    }
    this.els.toastNotification.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.els.toastNotification.classList.add('hidden'), 3200);
  }

  _bindEvents() {
    eventBus.on('toast', (msg) => this.showToast(msg));
    eventBus.on('audio:stateChanged', () => this.updateAudioButtonsUI());
    eventBus.on('mode:forceBookAi', (reason) => {
      this.applyTranslationMode('book-ai');
      if (reason) this.showToast({ message: reason, type: 'warning' });
    });

    this.els.modeBookAiBtn?.addEventListener('click', () => {
      this.applyTranslationMode('book-ai');
      this.showToast('Book-Grade AI mode active');
    });
    this.els.modeBasicBtn?.addEventListener('click', () => {
      this.applyTranslationMode('basic');
      this.showToast('Instant translation mode active');
    });
    document.querySelectorAll('.theme-btn').forEach((btn) => {
      btn.addEventListener('click', () => this.applyTheme(btn.dataset.theme));
    });

    const togglePortalMenu = (btn, menu, otherMenus = []) => {
      if (!btn || !menu) return;
      otherMenus.forEach((m) => m?.classList.add('hidden'));
      const willOpen = menu.classList.contains('hidden');
      menu.classList.toggle('hidden', !willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (willOpen && typeof window !== 'undefined') {
        const r = btn.getBoundingClientRect();
        const mw = menu.offsetWidth || 210;
        const left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw));
        menu.style.top = `${Math.round(r.bottom + 8)}px`;
        menu.style.left = `${Math.round(left)}px`;
      }
    };
    const closeHeaderMenus = () => {
      this.els.openPdfMenu?.classList.add('hidden');
      this.els.openPdfMenuBtn?.setAttribute('aria-expanded', 'false');
      this.els.workspaceMenuPopover?.classList.add('hidden');
      this.els.workspaceMenuBtn?.setAttribute('aria-expanded', 'false');
      this.els.desktopWorkspaceMenuBtn?.setAttribute('aria-expanded', 'false');
    };

    this.els.openPdfMenuBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePortalMenu(this.els.openPdfMenuBtn, this.els.openPdfMenu, [this.els.workspaceMenuPopover]);
    });
    this.els.workspaceMenuBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePortalMenu(this.els.workspaceMenuBtn, this.els.workspaceMenuPopover, [this.els.openPdfMenu]);
    });
    this.els.desktopWorkspaceMenuBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePortalMenu(this.els.desktopWorkspaceMenuBtn, this.els.workspaceMenuPopover, [this.els.openPdfMenu]);
    });
    this.els.openPdfMenu?.addEventListener('click', () => closeHeaderMenus());
    this.els.workspaceMenuPopover?.addEventListener('click', (e) => {
      if (e.target.closest('button')) closeHeaderMenus();
    });
    document.querySelectorAll('[data-mode-mirror]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.modeMirror;
        this.applyTranslationMode(mode);
        this.showToast(mode === 'book-ai' ? 'Book-Grade AI mode active' : 'Instant translation mode active');
      });
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('click', (e) => {
        if (!this.els.openPdfMenu?.contains(e.target) && !this.els.openPdfMenuBtn?.contains(e.target)) {
          this.els.openPdfMenu?.classList.add('hidden');
          this.els.openPdfMenuBtn?.setAttribute('aria-expanded', 'false');
        }
        if (
          !this.els.workspaceMenuPopover?.contains(e.target) &&
          !this.els.workspaceMenuBtn?.contains(e.target) &&
          !this.els.desktopWorkspaceMenuBtn?.contains(e.target)
        ) {
          this.els.workspaceMenuPopover?.classList.add('hidden');
          this.els.workspaceMenuBtn?.setAttribute('aria-expanded', 'false');
          this.els.desktopWorkspaceMenuBtn?.setAttribute('aria-expanded', 'false');
        }
      });
    }

    const setSidebarVisible = (visible) => {
      if (!this.els.vocabSidebar) return;
      this.els.vocabSidebar.classList.toggle('hidden', !visible);
      this.els.vocabSidebar.classList.toggle('flex', visible);
      this.els.vocabSidebar.classList.toggle('sm:flex', visible);
      stateManager.getState().ui.sidebarOpen = visible;
      if (this.els.dividerCollapseBtn) {
        this.els.dividerCollapseBtn.style.transform = visible ? 'translateY(-50%)' : 'translateY(-50%) rotate(180deg)';
      }
    };

    this.els.toggleSidebarBtn?.addEventListener('click', () => {
      const isHidden = this.els.vocabSidebar.classList.contains('hidden');
      setSidebarVisible(isHidden);
    });
    this.els.mobileStudioBtn?.addEventListener('click', () => {
      const isHidden = this.els.vocabSidebar.classList.contains('hidden');
      setSidebarVisible(isHidden);
    });
    this.els.closeSidebarMobileBtn?.addEventListener('click', () => {
      setSidebarVisible(false);
    });
    this.els.dividerCollapseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = this.els.vocabSidebar?.classList.contains('hidden');
      setSidebarVisible(isHidden);
    });

    // Drag-resize divider on desktop viewports (>=640px)
    if (this.els.sidebarResizer && this.els.vocabSidebar && typeof window !== 'undefined') {
      let dragging = false;
      this.els.sidebarResizer.addEventListener('pointerdown', (e) => {
        if (e.target.closest('#dividerCollapseBtn') || window.innerWidth < 640) return;
        dragging = true;
        this.els.sidebarResizer.classList.add('resizing');
        this.els.sidebarResizer.setPointerCapture?.(e.pointerId);
        document.body.style.cursor = 'col-resize';
      });
      window.addEventListener('pointermove', (e) => {
        if (!dragging || !this.els.vocabSidebar) return;
        if (this.els.vocabSidebar.classList.contains('hidden')) setSidebarVisible(true);
        const width = Math.max(300, Math.min(600, window.innerWidth - e.clientX));
        this.els.vocabSidebar.style.width = `${width}px`;
      });
      const stopResize = () => {
        if (!dragging) return;
        dragging = false;
        this.els.sidebarResizer?.classList.remove('resizing');
        document.body.style.cursor = '';
      };
      window.addEventListener('pointerup', stopResize);
      window.addEventListener('pointercancel', stopResize);
    }

    document.querySelectorAll('.sidebar-tab').forEach((btn) => {
      btn.addEventListener('click', () => this.switchSidebarTab(btn.dataset.tab));
    });

    // Wordbook
    this.els.savedSearchInput?.addEventListener('input', (e) => {
      const val = e.target.value;
      clearTimeout(this.savedSearchTimer);
      this.savedSearchTimer = setTimeout(() => {
        stateManager.getState().savedFilterQuery = val;
        this.renderSavedWords();
      }, 110);
    });
    this.els.savedWordsList?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-saved-action]');
      if (!btn) return;
      const action = btn.dataset.savedAction;
      if (action === 'speak-src') audioPlayer.speak(btn.dataset.speak, btn.dataset.lang || 'en', { id: btn.dataset.audioId || 'saved-src' });
      else if (action === 'speak-tgt') audioPlayer.speak(btn.dataset.speak, btn.dataset.lang || 'bn', { id: btn.dataset.bnAudioId || 'saved-tgt' });
      else if (action === 'delete') this.deleteSavedWord(btn.dataset.deleteId);
    });
    this.els.copyAllWordsBtn?.addEventListener('click', () => {
      const list = stateManager.getState().savedWords;
      if (!list.length) return this.showToast('Wordbook is empty');
      copyTextToClipboard(list.map((w) => `${w.english} — ${w.bangla}`).join('\n'));
      this.showToast('Copied all saved words');
    });
    this.els.exportCsvBtn?.addEventListener('click', () => this.exportWordbookCsv());

    // Flashcards
    this.els.flashcardBox?.addEventListener('click', () => {
      const state = stateManager.getState();
      state.isFlashcardFlipped = !state.isFlashcardFlipped;
      this.els.flashcardInner?.classList.toggle('rotate-y-180', state.isFlashcardFlipped);
    });
    this.els.fcSpeakBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const card = this._getCurrentFlashcard();
      if (card) audioPlayer.speak(card.english, card.sourceLanguage || 'en', { id: 'flashcard-front' });
    });
    this.els.fcSpeakBnBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const card = this._getCurrentFlashcard();
      if (card?.bangla) audioPlayer.speak(card.bangla, card.targetLanguage || 'bn', { id: 'flashcard-back' });
    });
    this.els.fcSaveStarterBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const card = this._getCurrentFlashcard();
      if (card) this.saveWordToWordbook(card);
    });
    this.els.fcShuffleBtn?.addEventListener('click', () => this.shuffleFlashcards());
    this.els.fcPrevBtn?.addEventListener('click', () => this.stepFlashcard(-1));
    this.els.fcNextBtn?.addEventListener('click', () => this.stepFlashcard(1));

    // About & Perf Modals
    this.els.openAboutBtn?.addEventListener('click', () => this.els.aboutModal?.classList.remove('hidden'));
    this.els.emptyOpenAboutBtn?.addEventListener('click', () => this.els.aboutModal?.classList.remove('hidden'));
    this.els.closeAboutBtn?.addEventListener('click', () => this.els.aboutModal?.classList.add('hidden'));
    this.els.aboutDoneBtn?.addEventListener('click', () => this.els.aboutModal?.classList.add('hidden'));
    this.els.copyOwnerEmailBtn?.addEventListener('click', () => {
      copyTextToClipboard('mohammadrasid2006@gmail.com');
      this.showToast('Copied mohammadrasid2006@gmail.com');
    });

    this.els.openPerfBtn?.addEventListener('click', () => this.openPerfModal());
    this.els.closePerfBtn?.addEventListener('click', () => this.els.perfModal?.classList.add('hidden'));
    this.els.perfDoneBtn?.addEventListener('click', () => this.els.perfModal?.classList.add('hidden'));
    this.els.perfRefreshBtn?.addEventListener('click', () => this.renderPerfModal());
    this.els.perfSweepMemBtn?.addEventListener('click', async () => {
      pdfRenderer.evictDistantCanvases(stateManager.getState().currentPage, 1);
      translationCache.trimMemory(true);
      await this.renderPerfModal();
      this.showToast('Swept off-screen canvases & caches');
    });
    this.els.perfClearDbBtn?.addEventListener('click', async () => {
      await database.clearCaches();
      await this.renderPerfModal();
      this.showToast('Cleared IndexedDB caches');
    });

    // Global Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const state = stateManager.getState();

      if (e.key === 'Escape') {
        audioPlayer.stop();
        translationUI.hideTooltip();
        settingsUI.close();
        closeHeaderMenus();
        this.els.aboutModal?.classList.add('hidden');
        this.els.perfModal?.classList.add('hidden');
      } else if (state.pdfDoc && e.key === 'ArrowRight') {
        pageManager.scrollToPage(state.currentPage + 1);
      } else if (state.pdfDoc && e.key === 'ArrowLeft') {
        pageManager.scrollToPage(state.currentPage - 1);
      } else if (state.pdfDoc && (e.key === '+' || e.key === '=')) {
        pageManager.setZoom(state.scale + 0.15);
      } else if (state.pdfDoc && e.key === '-') {
        pageManager.setZoom(state.scale - 0.15);
      }
    });
  }

  switchSidebarTab(tabName) {
    stateManager.getState().ui.activeTab = tabName;
    document.querySelectorAll('.sidebar-tab').forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.className = active
        ? 'sidebar-tab py-1.5 px-1 rounded-lg text-[10px] sm:text-[11px] font-semibold bg-white/[0.08] text-white transition flex items-center justify-center gap-1 whitespace-nowrap'
        : 'sidebar-tab py-1.5 px-1 rounded-lg text-[10px] sm:text-[11px] font-medium text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04] transition flex items-center justify-center gap-1 whitespace-nowrap';
    });

    this.els.tabPanelLookup?.classList.toggle('hidden', tabName !== 'lookup');
    this.els.tabPanelPageAi?.classList.toggle('hidden', tabName !== 'pageai');
    this.els.tabPanelQuality?.classList.toggle('hidden', tabName !== 'quality');
    this.els.tabPanelSaved?.classList.toggle('hidden', tabName !== 'saved');
    this.els.tabPanelFlashcards?.classList.toggle('hidden', tabName !== 'flashcards');
    if (tabName === 'flashcards') this.renderFlashcards();
  }

  applyTheme(theme) {
    const state = stateManager.getState();
    state.theme = theme;
    readerUI.els.readerViewport?.classList.remove('theme-light', 'theme-sepia', 'theme-dark');
    readerUI.els.readerViewport?.classList.add(`theme-${theme}`);
    document.querySelectorAll('.theme-btn').forEach((btn) => {
      const active = btn.dataset.theme === theme;
      btn.className = active
        ? 'theme-btn px-1.5 py-1 rounded-md text-[11px] font-medium transition bg-white/[0.12] text-white flex items-center justify-center gap-1'
        : 'theme-btn px-1.5 py-1 rounded-md text-[11px] font-medium text-zinc-400 hover:text-zinc-200 transition flex items-center justify-center gap-1';
    });
    settingsManager.save(state);
  }

  applyTranslationMode(mode) {
    const state = stateManager.getState();
    state.translationMode = mode;
    const isAi = mode === 'book-ai';
    if (this.els.modeBookAiBtn) {
      this.els.modeBookAiBtn.className = isAi
        ? 'px-2 py-1 rounded-md text-[11px] font-semibold transition bg-emerald-500/20 text-[#10B981] flex items-center gap-1 whitespace-nowrap'
        : 'px-2 py-1 rounded-md text-[11px] font-medium text-zinc-400 hover:text-zinc-200 transition flex items-center gap-1 whitespace-nowrap';
    }
    if (this.els.modeBasicBtn) {
      this.els.modeBasicBtn.className = !isAi
        ? 'px-2 py-1 rounded-md text-[11px] font-semibold transition bg-white/[0.12] text-white flex items-center gap-1 whitespace-nowrap'
        : 'px-2 py-1 rounded-md text-[11px] font-medium text-zinc-400 hover:text-zinc-200 transition flex items-center gap-1 whitespace-nowrap';
    }
    document.querySelectorAll('.mode-mirror-ai').forEach((el) => {
      el.className = isAi
        ? 'mode-mirror-ai px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-[#10B981]'
        : 'mode-mirror-ai px-1.5 py-0.5 rounded text-[10px] font-medium text-zinc-400';
    });
    document.querySelectorAll('.mode-mirror-basic').forEach((el) => {
      el.className = !isAi
        ? 'mode-mirror-basic px-1.5 py-0.5 rounded text-[10px] font-semibold bg-white/[0.12] text-white'
        : 'mode-mirror-basic px-1.5 py-0.5 rounded text-[10px] font-medium text-zinc-400';
    });
    settingsManager.save(state);
  }

  updateAudioButtonsUI() {
    const { isPlaying, activeId } = stateManager.getState().audioState;
    document.querySelectorAll('[data-bn-audio-id]').forEach((btn) => {
      const active = isPlaying && activeId === btn.dataset.bnAudioId;
      const labelEl = btn.querySelector('.bn-audio-label');
      btn.classList.toggle('ring-2', active);
      btn.classList.toggle('ring-emerald-400/70', active);
      if (labelEl) {
        labelEl.textContent = active ? btn.dataset.stopLabel || 'থামান' : btn.dataset.idleLabel || '';
      }
    });
  }

  async saveWordToWordbook(entry) {
    if (!entry?.english) return null;
    const state = stateManager.getState();
    const srcLower = String(entry.english).trim().toLowerCase();
    const canonSrc = canonicalizeLanguageTag(entry.sourceLanguage || 'en');
    const canonTgt = canonicalizeLanguageTag(entry.targetLanguage || state.targetLanguage || 'bn');

    // Deduplicate strictly by (sourceText.toLowerCase(), canonical targetLanguage) so
    // saving the same source word for different target languages stays allowed.
    if (
      state.savedWords.some(
        (w) =>
          String(w.english || '').trim().toLowerCase() === srcLower &&
          canonicalizeLanguageTag(w.targetLanguage || 'bn') === canonTgt
      )
    ) {
      this.showToast(`"${entry.english}" (${canonTgt}) is already in your Wordbook`);
      return null;
    }

    const item = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      english: String(entry.english).trim(),
      bangla: entry.bangla || '',
      pos: entry.pos || '',
      def: entry.def || '',
      contextSentence: entry.contextSentence || '',
      sourceLanguage: canonSrc,
      targetLanguage: canonTgt,
      sourceDir: getTextDirection(canonSrc),
      targetDir: getTextDirection(canonTgt),
      savedAt: new Date().toISOString()
    };
    state.savedWords.unshift(item);
    await database.saveWordbookEntry(item);
    this.resetFlashcardOrder();
    this.renderSavedWords();
    this.renderFlashcards();
    this.showToast(`Saved "${item.english}" to Wordbook`);
    return item;
  }

  async deleteSavedWord(id) {
    const state = stateManager.getState();
    state.savedWords = state.savedWords.filter((w) => w.id !== id);
    await database.deleteWordbookEntry(id);
    this.resetFlashcardOrder();
    this.renderSavedWords();
    this.renderFlashcards();
    this.showToast('Removed from Wordbook');
  }

  renderSavedWords() {
    const state = stateManager.getState();
    const total = state.savedWords.length;
    if (this.els.savedCountBadge) this.els.savedCountBadge.textContent = total;
    if (this.els.tabSavedCount) this.els.tabSavedCount.textContent = total;
    if (this.els.savedWordsHeaderCount) this.els.savedWordsHeaderCount.textContent = total;

    const q = (state.savedFilterQuery || '').trim().toLowerCase();
    const filtered = q
      ? state.savedWords.filter((w) => w.english.toLowerCase().includes(q) || (w.bangla && w.bangla.toLowerCase().includes(q)))
      : state.savedWords;

    if (!this.els.savedWordsList) return;
    if (filtered.length === 0) {
      this.els.savedWordsList.innerHTML = `<div class="py-10 text-center text-xs text-zinc-500">${total === 0 ? 'No words saved yet.' : 'No matching words.'}</div>`;
      return;
    }

    this.els.savedWordsList.innerHTML = filtered
      .map((w) => {
        const srcLang = canonicalizeLanguageTag(w.sourceLanguage || 'en');
        const tgtLang = canonicalizeLanguageTag(w.targetLanguage || 'bn');
        const srcTtsOk = getRegistryEntry(srcLang)?.tts?.supported !== false;
        const tgtTtsOk = getRegistryEntry(tgtLang)?.tts?.supported !== false;
        return `
      <div class="bg-zinc-950 border border-zinc-800/90 rounded-xl p-3 space-y-1.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <span dir="${escapeHtml(w.sourceDir || getTextDirection(srcLang))}" class="text-sm font-bold text-white bidi-plaintext block">${escapeHtml(w.english)}</span>
            ${w.pos ? `<span class="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-400">${escapeHtml(w.pos)}</span>` : ''}
            <span class="inline-block ml-1 px-1.5 py-0.5 rounded bg-zinc-900 text-[10px] text-emerald-400/90 font-mono">${escapeHtml(srcLang)}→${escapeHtml(tgtLang)}</span>
            <p dir="${escapeHtml(w.targetDir || getTextDirection(tgtLang))}" class="font-bn-book text-sm font-medium text-emerald-300 mt-0.5 bidi-plaintext">${escapeHtml(w.bangla)}</p>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button data-saved-action="speak-src" data-speak="${escapeHtml(w.english)}" data-lang="${escapeHtml(srcLang)}" data-audio-id="saved-src-${escapeHtml(w.id)}" ${srcTtsOk ? '' : 'disabled title="TTS unavailable for this language"'} class="p-1.5 rounded-lg hover:bg-zinc-800 text-sky-400 disabled:opacity-35 disabled:cursor-not-allowed"><i data-lucide="volume-2" class="w-3.5 h-3.5"></i></button>
            <button data-saved-action="speak-tgt" data-speak="${escapeHtml(w.bangla)}" data-lang="${escapeHtml(tgtLang)}" data-bn-audio-id="saved-bn-${escapeHtml(w.id)}" ${tgtTtsOk ? '' : 'disabled title="TTS unavailable for this language"'} class="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 disabled:opacity-35 disabled:cursor-not-allowed"><i data-lucide="volume-2" class="w-3.5 h-3.5"></i></button>
            <button data-saved-action="delete" data-delete-id="${escapeHtml(w.id)}" class="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-500 hover:text-rose-400"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
          </div>
        </div>
        ${w.contextSentence ? `<p class="font-reading text-[11px] italic text-zinc-400 line-clamp-2">"${escapeHtml(w.contextSentence)}"</p>` : ''}
      </div>
    `;
      })
      .join('');
    this.refreshIcons(this.els.savedWordsList);
  }

  exportWordbookCsv() {
    const words = stateManager.getState().savedWords;
    if (!words.length) return this.showToast('No saved words to export');
    const esc = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
    const rows = [
      ['Source', 'Source Language', 'Translation', 'Target Language', 'Part of Speech', 'Definition', 'Context'].map(esc).join(','),
      ...words.map((w) => [w.english, w.sourceLanguage || 'en', w.bangla, w.targetLanguage || 'bn', w.pos, w.def, w.contextSentence].map(esc).join(','))
    ];
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'BoiPoka_Wordbook.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    this.showToast('Exported BoiPoka_Wordbook.csv');
  }

  _getActiveDeck() {
    const saved = stateManager.getState().savedWords;
    const isStarter = saved.length === 0;
    return { deck: isStarter ? STARTER_FLASHCARDS : saved, isStarter };
  }

  _getCurrentFlashcard() {
    const state = stateManager.getState();
    const { deck } = this._getActiveDeck();
    const realIdx = state.flashcardDeckOrder[state.flashcardIdx] ?? 0;
    return deck[realIdx] || deck[0];
  }

  resetFlashcardOrder() {
    const state = stateManager.getState();
    const { deck } = this._getActiveDeck();
    state.flashcardDeckOrder = deck.map((_, i) => i);
    state.flashcardIdx = 0;
    state.isFlashcardFlipped = false;
  }

  shuffleFlashcards() {
    const state = stateManager.getState();
    const { deck } = this._getActiveDeck();
    if (state.flashcardDeckOrder.length !== deck.length) {
      state.flashcardDeckOrder = deck.map((_, i) => i);
    }
    for (let i = state.flashcardDeckOrder.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [state.flashcardDeckOrder[i], state.flashcardDeckOrder[j]] = [state.flashcardDeckOrder[j], state.flashcardDeckOrder[i]];
    }
    state.flashcardIdx = 0;
    this.renderFlashcards();
    this.showToast('Shuffled flashcards');
  }

  stepFlashcard(delta) {
    const state = stateManager.getState();
    const { deck } = this._getActiveDeck();
    if (!deck.length) return;
    state.flashcardIdx = (state.flashcardIdx + delta + deck.length) % deck.length;
    this.renderFlashcards();
  }

  renderFlashcards() {
    const state = stateManager.getState();
    const { deck, isStarter } = this._getActiveDeck();
    if (state.flashcardDeckOrder.length !== deck.length) {
      state.flashcardDeckOrder = deck.map((_, i) => i);
    }
    const total = deck.length;
    state.flashcardIdx = Math.max(0, Math.min(total - 1, state.flashcardIdx));
    const card = this._getCurrentFlashcard();

    if (this.els.fcDeckBadge) this.els.fcDeckBadge.textContent = isStarter ? 'Starter Literary Deck' : 'Your Saved Wordbook';
    if (this.els.fcIndexLabel) this.els.fcIndexLabel.textContent = state.flashcardIdx + 1;
    if (this.els.fcTotalLabel) this.els.fcTotalLabel.textContent = total;
    if (this.els.fcProgressBar) this.els.fcProgressBar.style.width = `${Math.round(((state.flashcardIdx + 1) / Math.max(1, total)) * 100)}%`;
    if (this.els.fcPosBadge) this.els.fcPosBadge.textContent = card.pos || 'word';
    if (this.els.fcFrontWord) {
      this.els.fcFrontWord.textContent = card.english;
      this.els.fcFrontWord.dir = card.sourceDir || getTextDirection(card.sourceLanguage);
    }
    if (this.els.fcBackBangla) {
      this.els.fcBackBangla.textContent = card.bangla;
      this.els.fcBackBangla.dir = card.targetDir || getTextDirection(card.targetLanguage);
    }
    if (this.els.fcSpeakBtn) {
      const srcOk = getRegistryEntry(card.sourceLanguage || 'en')?.tts?.supported !== false;
      this.els.fcSpeakBtn.disabled = !srcOk;
    }
    if (this.els.fcSpeakBnBtn) {
      const tgtOk = getRegistryEntry(card.targetLanguage || 'bn')?.tts?.supported !== false;
      this.els.fcSpeakBnBtn.disabled = !tgtOk;
    }
    if (this.els.fcBackDef) this.els.fcBackDef.textContent = card.contextSentence || card.def || '';
    this.els.fcSaveStarterBtn?.classList.toggle('hidden', !isStarter);
    state.isFlashcardFlipped = false;
    this.els.flashcardInner?.classList.remove('rotate-y-180');
  }

  async openPerfModal() {
    await this.renderPerfModal();
    this.els.perfModal?.classList.remove('hidden');
  }

  async renderPerfModal() {
    if (!this.els.perfModalBody) return;
    const snap = perfMonitor.getSnapshot();
    const dbCounts = await database.getCounts();
    const dp = stateManager.getState().deviceProfile;
    const fmt = (v, suffix = ' ms') => (v !== null && v !== undefined ? `${v}${suffix}` : '—');

    this.els.perfModalBody.innerHTML = `
      <div class="grid grid-cols-2 gap-2.5">
        <div class="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
          <div class="text-[10px] uppercase text-zinc-400">PDF Open / 1st Page Render</div>
          <div class="text-sm font-mono font-bold text-sky-300 mt-0.5">${fmt(snap.pdfOpenMs)} / ${fmt(snap.firstVisiblePageRenderMs)}</div>
        </div>
        <div class="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
          <div class="text-[10px] uppercase text-zinc-400">Avg Render / Scroll FPS</div>
          <div class="text-sm font-mono font-bold text-zinc-100 mt-0.5">${fmt(snap.avgRenderMs)} / ${fmt(snap.scrollFps, ' fps')}</div>
        </div>
        <div class="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
          <div class="text-[10px] uppercase text-zinc-400">Translation / QC Review</div>
          <div class="text-sm font-mono font-bold text-emerald-300 mt-0.5">${fmt(snap.lastTranslationMs)} / ${fmt(snap.lastQualityReviewMs)}</div>
        </div>
        <div class="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
          <div class="text-[10px] uppercase text-zinc-400">OCR Page / Lang Detect</div>
          <div class="text-sm font-mono font-bold text-violet-300 mt-0.5">${fmt(snap.lastOcrPageMs)} / ${fmt(snap.lastLangDetectMs)}</div>
        </div>
        <div class="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
          <div class="text-[10px] uppercase text-zinc-400">Cache Hit Rate / Dedup</div>
          <div class="text-sm font-mono font-bold text-amber-300 mt-0.5">${snap.cacheHitRatePct}% (${snap.cacheHits}/${snap.cacheHits + snap.cacheMisses}) • ${snap.dedupedRequests} dedup</div>
        </div>
        <div class="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
          <div class="text-[10px] uppercase text-zinc-400">Workers / Queue / Errors</div>
          <div class="text-sm font-mono font-bold text-zinc-200 mt-0.5">${snap.activeWorkers}w / ${snap.backgroundQueueLength}q / ${errorHandler.getErrorCount()} err / ${snap.cancellationsCount} cancel</div>
        </div>
      </div>
      <div class="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1 text-[11px]">
        <div class="flex justify-between"><span class="text-zinc-400">IndexedDB Stores</span><span class="font-mono text-emerald-300">${dbCounts.translationCache || 0} trans • ${dbCounts.pageAiResults || 0} pageAI • ${dbCounts.ocrResults || 0} OCR • ${dbCounts.glossaryEntries || 0} glossary</span></div>
        <div class="flex justify-between"><span class="text-zinc-400">Active / Pooled / Evicted Canvases</span><span class="font-mono text-zinc-200">${pdfRenderer.renderedPages.size} active • ${pdfRenderer.canvasPool.length} pooled • ${snap.evictedCanvases} evicted</span></div>
        <div class="flex justify-between"><span class="text-zinc-400">Language Registry / Active Direction</span><span class="font-mono text-emerald-300">v${LANGUAGE_REGISTRY_VERSION} (${stateManager.getState().sourceLanguage} → ${stateManager.getState().targetLanguage})</span></div>
        <div class="flex justify-between"><span class="text-zinc-400">Adaptive Device Profile</span><span class="font-mono text-sky-300 uppercase">${dp.tier} (${dp.cores} cores, ${dp.memoryGb}GB, DPR ${dp.maxDpr}x)</span></div>
      </div>
    `;
  }
}

export const appUI = new AppUI();
