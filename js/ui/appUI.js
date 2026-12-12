/**
 * BoiPoka Studio v13 — Master UI Shell Coordinator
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
  Camera,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  Eye,
  FileText,
  FileUp,
  FolderOpen,
  GraduationCap,
  HelpCircle,
  Highlighter,
  Info,
  Languages,
  Layers,
  ListChecks,
  ListTree,
  Maximize2,
  MessageSquare,
  Minimize2,
  Moon,
  NotebookPen,
  Pause,
  Play,
  Quote,
  ScanText,
  ScrollText,
  Search,
  Settings2,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Upload,
  Users,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
  createIcons
} from 'lucide';
import { ACCENT_PRESETS, VALID_THEMES } from '../config/appConfig.js';
import { APP_VERSION, LANGUAGE_REGISTRY_VERSION, STARTER_FLASHCARDS } from '../config/constants.js';

const BUNDLED_LUCIDE_ICONS = {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkPlus,
  BookOpen,
  BookOpenText,
  Camera,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  Eye,
  FileText,
  FileUp,
  FolderOpen,
  GraduationCap,
  HelpCircle,
  Highlighter,
  Info,
  Languages,
  Layers,
  ListChecks,
  ListTree,
  Maximize2,
  MessageSquare,
  Minimize2,
  Moon,
  NotebookPen,
  Pause,
  Play,
  Quote,
  ScanText,
  ScrollText,
  Search,
  Settings2,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Upload,
  Users,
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
import { cleanExtractedText, textExtractor } from '../pdf/textExtractor.js';
import { qualityController } from '../quality/qualityController.js';
import { database } from '../storage/database.js';
import { settingsManager } from '../storage/settingsManager.js';
import { translationCache } from '../translation/translationCache.js';
import { translationManager } from '../translation/translationManager.js';
import { audiobookController } from '../audio/audiobookController.js';
import { countDueCards, createInitialSm2State, isCardDue, previewNextIntervals, scheduleSm2Review } from '../learning/sm2.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { copyTextToClipboard, escapeHtml } from '../utils/helpers.js';
import { perfMonitor } from '../utils/performance.js';
import { languageUI } from './languageUI.js';
import { libraryUI } from './libraryUI.js';
import { askBookUI } from './askBookUI.js';
import { exportUI } from './exportUI.js';
import { handsFreeUI } from './handsFreeUI.js';
import { qualityUI } from './qualityUI.js';
import { quizUI } from './quizUI.js';
import { quoteCardUI } from './quoteCardUI.js';
import { readerUI } from './readerUI.js';
import { readerToolsUI } from './readerToolsUI.js';
import { recapUI } from './recapUI.js';
import { scannerUI } from './scannerUI.js';
import { settingsUI } from './settingsUI.js';
import { splitViewUI } from './splitViewUI.js';
import { translationUI } from './translationUI.js';
import { epubReader, isEpubFile } from '../epub/epubReader.js';
import { pdfManager } from '../pdf/pdfManager.js';

export class AppUI {
  init() {
    this.toastTimer = null;
    this.toastRetryHandler = null;
    this.savedSearchTimer = null;
    this.wordbookFilter = 'all'; // 'all' | 'starred' | 'notes' | 'book'
    this.editingWordNoteId = null;
    this.starterSm2ById = {};

    this.els = {
      openPdfMenuBtn: document.getElementById('openPdfMenuBtn'),
      openPdfMenu: document.getElementById('openPdfMenu'),
      workspaceMenuBtn: document.getElementById('workspaceMenuBtn'),
      desktopWorkspaceMenuBtn: document.getElementById('desktopWorkspaceMenuBtn'),
      headerBookmarksBtn: document.getElementById('headerBookmarksBtn'),
      mobileQuickThemeBtn: document.getElementById('mobileQuickThemeBtn'),
      mobileStudioBtn: document.getElementById('mobileStudioBtn'),
      syncStatusText: document.getElementById('syncStatusText'),
      workspaceMenuPopover: document.getElementById('workspaceMenuPopover'),
      bottomOverflowBtn: document.getElementById('bottomOverflowBtn'),
      bottomOverflowMenu: document.getElementById('bottomOverflowMenu'),
      sidebarResizer: document.getElementById('sidebarResizer'),
      dividerCollapseBtn: document.getElementById('dividerCollapseBtn'),
      sidebarBackdrop: document.getElementById('sidebarBackdrop'),
      studioFabBtn: document.getElementById('studioFabBtn'),

      modeBookAiBtn: document.getElementById('modeBookAiBtn'),
      modeBasicBtn: document.getElementById('modeBasicBtn'),
      toggleSidebarBtn: document.getElementById('toggleSidebarBtn'),
      closeSidebarMobileBtn: document.getElementById('closeSidebarMobileBtn'),
      vocabSidebar: document.getElementById('vocabSidebar'),
      savedCountBadge: document.getElementById('savedCountBadge'),
      menuSavedCountBadge: document.getElementById('menuSavedCountBadge'),
      darkPhotoModeBtn: document.getElementById('darkPhotoModeBtn'),
      darkPhotoModeBadge: document.getElementById('darkPhotoModeBadge'),
      tabSavedCount: document.getElementById('tabSavedCount'),
      tabCardsCount: document.getElementById('tabCardsCount'),
      savedWordsHeaderCount: document.getElementById('savedWordsHeaderCount'),
      savedSearchInput: document.getElementById('savedSearchInput'),
      savedFilterPills: document.getElementById('savedFilterPills'),
      savedWordsList: document.getElementById('savedWordsList'),
      copyAllWordsBtn: document.getElementById('copyAllWordsBtn'),
      exportCsvBtn: document.getElementById('exportCsvBtn'),
      exportJsonBtn: document.getElementById('exportJsonBtn'),
      importJsonInput: document.getElementById('importJsonInput'),
      cardsExportJsonBtn: document.getElementById('cardsExportJsonBtn'),
      cardsImportJsonInput: document.getElementById('cardsImportJsonInput'),

      // Tabs
      tabPanelLookup: document.getElementById('tabPanelLookup'),
      tabPanelPageAi: document.getElementById('tabPanelPageAi'),
      tabPanelQuality: document.getElementById('tabPanelQuality'),
      tabPanelBookmarks: document.getElementById('tabPanelBookmarks'),
      tabPanelExport: document.getElementById('tabPanelExport'),
      tabPanelAskBook: document.getElementById('tabPanelAskBook'),
      tabPanelRecap: document.getElementById('tabPanelRecap'),
      tabPanelQuiz: document.getElementById('tabPanelQuiz'),
      tabPanelSaved: document.getElementById('tabPanelSaved'),
      tabPanelFlashcards: document.getElementById('tabPanelFlashcards'),
      tabBookmarksCount: document.getElementById('tabBookmarksCount'),
      studioToggleBookmarkBtn: document.getElementById('studioToggleBookmarkBtn'),
      studioBookmarksList: document.getElementById('studioBookmarksList'),

      // Flashcards
      fcDeckBadge: document.getElementById('fcDeckBadge'),
      fcDueCountBadge: document.getElementById('fcDueCountBadge'),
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
      sm2RatingBar: document.getElementById('sm2RatingBar'),
      sm2IntAgain: document.getElementById('sm2IntAgain'),
      sm2IntHard: document.getElementById('sm2IntHard'),
      sm2IntGood: document.getElementById('sm2IntGood'),
      sm2IntEasy: document.getElementById('sm2IntEasy'),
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
      toastMessage: document.getElementById('toastMessage'),
      toastRetryBtn: document.getElementById('toastRetryBtn')
    };

    readerUI.init({ onHideTooltip: (opts) => translationUI.hideTooltip(opts) });
    translationUI.init({
      onSaveWord: (entry) => this.toggleWordbookEntry(entry),
      onOpenSettings: () => settingsUI.open(),
      onSwitchTab: (tab) => this.switchSidebarTab(tab),
      onRefreshIcons: (root) => this.refreshIcons(root)
    });
    languageUI.init();
    qualityUI.init();
    settingsUI.init({
      onApplyTranslationMode: (mode) => this.applyTranslationMode(mode),
      onExportFullBackup: () => this.exportWordbookJson(),
      onImportFullBackup: (file) => this.importWordbookJsonFile(file)
    });
    splitViewUI.init({
      onOpenQuizTab: () => {
        this.setSidebarVisible(true);
        this.switchSidebarTab('quiz');
      },
      onStartAudiobook: (pageNum) => audiobookController.startPage(pageNum)
    });
    audiobookController.init();
    handsFreeUI.init();
    eventBus.on('ui:openHandsFree', () => handsFreeUI.openOverlay());
    readerToolsUI.init();
    exportUI.init();
    askBookUI.init();
    recapUI.init();
    quizUI.init();
    scannerUI.init({
      onSaveWord: (entry) => this.saveWordToWordbook(entry)
    });
    quoteCardUI.init();
    libraryUI.init({
      onSaveWord: (entry) => this.saveWordToWordbook(entry),
      onOpenVoiceStudio: () => {
        settingsUI.open();
        setTimeout(() => document.getElementById('bnVoiceSelect')?.focus(), 80);
      },
      onOpenSidebarTab: (tab) => {
        this.setSidebarVisible(true);
        this.switchSidebarTab(tab);
      },
      onOpenFile: (file) => (isEpubFile(file) ? epubReader.loadFromFile(file) : pdfManager.loadFromFile(file)),
      onOpenEpubBuffer: (buf, name) => epubReader.loadFromArrayBuffer(buf, name),
      onGetDueFlashcardsCount: () => this.getDueFlashcardCount()
    });
    document.getElementById('menuBackToLibraryBtn')?.addEventListener('click', () => {
      libraryUI.showLibraryView();
    });

    this._bindEvents();
    this._bindSystemThemeMedia();
    this.applyTheme(stateManager.getState().theme);
    this.applyAccentColor(stateManager.getState().accentColor);
    this.applyTranslationMode(stateManager.getState().translationMode);
    this.resetFlashcardOrder(false);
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
    const onRetry = typeof payload === 'object' && typeof payload?.onRetry === 'function' ? payload.onRetry : null;
    this.toastRetryHandler = onRetry;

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
    this.els.toastRetryBtn?.classList.toggle('hidden', !onRetry);
    this.els.toastNotification.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    const duration = typeof payload === 'object' && payload?.durationMs ? payload.durationMs : onRetry ? 6500 : 3200;
    this.toastTimer = setTimeout(() => {
      this.toastRetryHandler = null;
      this.els.toastRetryBtn?.classList.add('hidden');
      this.els.toastNotification.classList.add('hidden');
    }, duration);
  }

  _bindEvents() {
    eventBus.on('toast', (msg) => this.showToast(msg));
    eventBus.on('audio:stateChanged', () => this.updateAudioButtonsUI());
    eventBus.on('mode:forceBookAi', (reason) => {
      this.applyTranslationMode('book-ai');
      if (reason) this.showToast({ message: reason, type: 'warning' });
    });

    this.els.toastRetryBtn?.addEventListener('click', () => {
      const fn = this.toastRetryHandler;
      this.toastRetryHandler = null;
      clearTimeout(this.toastTimer);
      this.els.toastRetryBtn?.classList.add('hidden');
      this.els.toastNotification?.classList.add('hidden');
      fn?.();
    });

    eventBus.on('lookup:error', ({ error }) => {
      const last = stateManager.getState().lastLookupRequest;
      if (error?.retryable === false || !last?.rawText) return;
      this.showToast({
        message: error.userMessage || 'Translation failed',
        type: 'error',
        onRetry: () =>
          translationManager.lookup(last.rawText, {
            contextSentence: last.contextSentence,
            forceMode: 'book-ai',
            simplify: last.simplify,
            rect: stateManager.getState().lastSelectionRect,
            skipCache: true
          })
      });
    });

    eventBus.on('pageAi:error', ({ action, pageNum, error }) => {
      if (error?.code === 'NO_TEXT_ON_PAGE' || error?.retryable === false) return;
      this.showToast({
        message: error?.userMessage || `Page ${pageNum} AI failed`,
        type: 'error',
        onRetry: () => translationManager.runPageAi(action, pageNum, { skipCache: true })
      });
    });

    eventBus.on('ocr:pageError', ({ pageNum, error }) => {
      if (error?.retryable === false) return;
      this.showToast({
        message: error?.userMessage || `OCR failed on Page ${pageNum}`,
        type: 'error',
        onRetry: () => ocrManager.enqueue(pageNum, { forceRetry: true, includeNeighbors: false })
      });
    });

    eventBus.on('quality:error', ({ lookupResult }) => {
      if (!lookupResult) return;
      this.showToast({
        message: 'QC review could not finish — draft shown.',
        type: 'warning',
        onRetry: () =>
          qualityController.reviewAsync(lookupResult, {}, {
            isManualRetry: true,
            onUpdated: (updated) => {
              stateManager.getState().currentLookup = updated;
              eventBus.emit('quality:updated', { lookupResult: updated, qcRecord: updated.qcRecord });
            }
          })
      });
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
    document.querySelectorAll('[data-accent-btn]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.applyAccentColor(btn.dataset.accentBtn);
      });
    });
    this.els.mobileQuickThemeBtn?.addEventListener('click', () => {
      const cur = stateManager.getState().theme;
      const next = cur === 'dark' ? 'amoled' : cur === 'amoled' ? 'light' : 'dark';
      this.applyTheme(next);
      this.showToast(`Theme: ${next.toUpperCase()}`);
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
      this.els.bottomOverflowMenu?.classList.add('hidden');
      this.els.bottomOverflowBtn?.setAttribute('aria-expanded', 'false');
    };

    this.els.bottomOverflowBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = this.els.bottomOverflowMenu;
      const btn = this.els.bottomOverflowBtn;
      if (!menu || !btn) return;
      const willOpen = menu.classList.contains('hidden');
      closeHeaderMenus();
      menu.classList.toggle('hidden', !willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (willOpen && typeof window !== 'undefined') {
        const r = btn.getBoundingClientRect();
        const mw = menu.offsetWidth || 208;
        const left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw));
        menu.style.bottom = `${Math.max(58, Math.round(window.innerHeight - r.top + 8))}px`;
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = 'auto';
      }
    });

    this.els.bottomOverflowMenu?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-overflow-action]');
      if (!btn) return;
      const action = btn.dataset.overflowAction;
      closeHeaderMenus();
      const state = stateManager.getState();
      if (action === 'ocr') {
        ocrManager.enqueue(state.currentPage, { includeNeighbors: true });
      } else if (action === 'translate-page' || action === 'summarize-page') {
        this.setSidebarVisible(true);
        this.switchSidebarTab('pageai');
        translationManager.runPageAi(action === 'translate-page' ? 'translate' : 'summary', state.currentPage);
      }
    });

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
        if (!this.els.bottomOverflowMenu?.contains(e.target) && !this.els.bottomOverflowBtn?.contains(e.target)) {
          this.els.bottomOverflowMenu?.classList.add('hidden');
          this.els.bottomOverflowBtn?.setAttribute('aria-expanded', 'false');
        }
      });
    }

    const setSidebarVisible = (visible) => {
      this.setSidebarVisible(visible);
    };

    const isSidebarHidden = () => this.isSidebarHidden();

    this.els.sidebarBackdrop?.addEventListener('click', () => setSidebarVisible(false));
    this.els.studioFabBtn?.addEventListener('click', () => setSidebarVisible(true));
    eventBus.on('pdf:loaded', () => this.syncStudioFabVisibility());
    eventBus.on('epub:loaded', () => this.syncStudioFabVisibility());
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => this.syncStudioFabVisibility());
    }

    this.els.headerBookmarksBtn?.addEventListener('click', () => {
      setSidebarVisible(true);
      this.switchSidebarTab('saved');
    });
    this.els.darkPhotoModeBtn?.addEventListener('click', () => {
      const vp = readerUI.els.readerViewport;
      if (!vp) return;
      const enabled = vp.classList.toggle('dark-preserve-photos');
      this.els.darkPhotoModeBtn?.setAttribute('aria-checked', enabled ? 'true' : 'false');
      if (this.els.darkPhotoModeBadge) {
        this.els.darkPhotoModeBadge.textContent = enabled ? 'ON' : 'OFF';
        this.els.darkPhotoModeBadge.className = enabled
          ? 'px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-mono'
          : 'px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 text-[10px] font-mono';
      }
      if (stateManager.getState().theme !== 'dark' && enabled) {
        this.applyTheme('dark');
      }
      this.showToast(enabled ? 'Dark mode photo preservation ON' : 'Standard dark reading filter active');
    });
    this.els.toggleSidebarBtn?.addEventListener('click', () => {
      setSidebarVisible(isSidebarHidden());
    });
    this.els.mobileStudioBtn?.addEventListener('click', () => {
      setSidebarVisible(isSidebarHidden());
    });
    this.els.closeSidebarMobileBtn?.addEventListener('click', () => {
      setSidebarVisible(false);
    });
    this.els.dividerCollapseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      setSidebarVisible(isSidebarHidden());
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

    // Studio Tab 4 (Bookmarks) bindings
    this.els.studioToggleBookmarkBtn?.addEventListener('click', () => {
      readerToolsUI.toggleCurrentPageBookmark();
    });
    this.els.studioBookmarksList?.addEventListener('click', (e) => {
      const jump = e.target.closest('[data-studio-bm-jump]');
      if (jump) {
        pageManager.scrollToPage(parseInt(jump.dataset.studioBmJump, 10) || 1);
        return;
      }
      const del = e.target.closest('[data-studio-bm-del]');
      if (del) {
        readerToolsUI.removeBookmarkById(del.dataset.studioBmDel);
      }
    });
    const syncStudioBookmarks = () => this.renderStudioBookmarksTab();
    eventBus.on('bookmarks:updated', syncStudioBookmarks);
    eventBus.on('pdf:loaded', syncStudioBookmarks);
    eventBus.on('epub:loaded', syncStudioBookmarks);
    eventBus.on('page:changed', syncStudioBookmarks);

    // Wordbook
    this.els.savedSearchInput?.addEventListener('input', (e) => {
      const val = e.target.value;
      clearTimeout(this.savedSearchTimer);
      this.savedSearchTimer = setTimeout(() => {
        stateManager.getState().savedFilterQuery = val;
        this.renderSavedWords();
      }, 110);
    });
    this.els.savedFilterPills?.addEventListener('click', (e) => {
      const pill = e.target.closest('[data-wb-filter]');
      if (!pill) return;
      this.wordbookFilter = pill.dataset.wbFilter || 'all';
      this.els.savedFilterPills.querySelectorAll('[data-wb-filter]').forEach((b) => {
        const active = b.dataset.wbFilter === this.wordbookFilter;
        b.className = active
          ? 'px-2.5 py-1 rounded-full text-[10px] font-semibold bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 whitespace-nowrap'
          : 'px-2.5 py-1 rounded-full text-[10px] font-medium bg-white/[0.03] border border-white/10 text-zinc-400 hover:text-zinc-200 whitespace-nowrap';
      });
      this.renderSavedWords();
    });
    this.els.savedWordsList?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-saved-action]');
      if (!btn) return;
      const action = btn.dataset.savedAction;
      if (action === 'speak-src') audioPlayer.speak(btn.dataset.speak, btn.dataset.lang || 'en', { id: btn.dataset.audioId || 'saved-src' });
      else if (action === 'speak-tgt') audioPlayer.speak(btn.dataset.speak, btn.dataset.lang || 'bn', { id: btn.dataset.bnAudioId || 'saved-tgt' });
      else if (action === 'practice-card') this.practiceSavedCard(btn.dataset.cardId);
      else if (action === 'star') this.toggleWordStar(btn.dataset.cardId);
      else if (action === 'edit-note') {
        this.editingWordNoteId = this.editingWordNoteId === btn.dataset.cardId ? null : btn.dataset.cardId;
        this.renderSavedWords();
      } else if (action === 'save-note') {
        const input = this.els.savedWordsList.querySelector(`[data-wb-note-input="${btn.dataset.cardId}"]`);
        this.saveWordPersonalNote(btn.dataset.cardId, input?.value || '');
      } else if (action === 'delete') this.deleteSavedWord(btn.dataset.deleteId);
    });
    this.els.copyAllWordsBtn?.addEventListener('click', () => {
      const list = stateManager.getState().savedWords;
      if (!list.length) return this.showToast('Wordbook is empty');
      copyTextToClipboard(list.map((w) => `${w.english} — ${w.bangla}`).join('\n'));
      this.showToast('Copied all saved words');
    });
    this.els.exportCsvBtn?.addEventListener('click', () => this.exportWordbookCsv());
    this.els.exportJsonBtn?.addEventListener('click', () => this.exportWordbookJson());
    this.els.cardsExportJsonBtn?.addEventListener('click', () => this.exportWordbookJson());
    const onImportJson = async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) await this.importWordbookJsonFile(file);
    };
    this.els.importJsonInput?.addEventListener('change', onImportJson);
    this.els.cardsImportJsonInput?.addEventListener('change', onImportJson);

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
    this.els.sm2RatingBar?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sm2-rate]');
      if (!btn) return;
      this.rateCurrentFlashcard(btn.dataset.sm2Rate);
    });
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
        if (handsFreeUI.overlayOpen) {
          handsFreeUI.closeOverlay();
          return;
        }
        if (state.ui.zenMode) {
          readerToolsUI.setZenMode(false);
          return;
        }
        audioPlayer.stop();
        translationUI.hideTooltip();
        settingsUI.close();
        closeHeaderMenus();
        readerToolsUI.closeBookNavDrawer();
        readerToolsUI.closeNotebookDrawer();
        document.getElementById('highlightComposerModal')?.classList.add('hidden');
        document.getElementById('eyeShieldPopover')?.classList.add('hidden');
        scannerUI.close();
        quoteCardUI.close();
        this.els.aboutModal?.classList.add('hidden');
        this.els.perfModal?.classList.add('hidden');
        document.getElementById('shelfAssignModal')?.classList.add('hidden');
        if (window.innerWidth < 1024 && !this.isSidebarHidden()) {
          this.setSidebarVisible(false);
        } else if (splitViewUI.isOpen) {
          splitViewUI.close();
        }
      } else if ((state.pdfDoc || state.activeFormat === 'EPUB') && e.key === 'ArrowRight') {
        pageManager.scrollToPage(state.currentPage + 1);
      } else if ((state.pdfDoc || state.activeFormat === 'EPUB') && e.key === 'ArrowLeft') {
        pageManager.scrollToPage(state.currentPage - 1);
      } else if ((state.pdfDoc || state.activeFormat === 'EPUB') && (e.key === '+' || e.key === '=')) {
        pageManager.setZoom(state.scale + 0.15);
      } else if ((state.pdfDoc || state.activeFormat === 'EPUB') && e.key === '-') {
        pageManager.setZoom(state.scale - 0.15);
      }
    });
  }

  isSidebarHidden() {
    if (!this.els.vocabSidebar) return true;
    return typeof window !== 'undefined' && window.getComputedStyle
      ? window.getComputedStyle(this.els.vocabSidebar).display === 'none'
      : this.els.vocabSidebar.classList.contains('hidden');
  }

  setSidebarVisible(visible) {
    if (!this.els.vocabSidebar) return;
    this.els.vocabSidebar.classList.toggle('hidden', !visible);
    this.els.vocabSidebar.classList.toggle('flex', visible);
    this.els.vocabSidebar.classList.toggle('lg:flex', visible);
    stateManager.getState().ui.sidebarOpen = visible;
    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 1024;
    this.els.sidebarBackdrop?.classList.toggle('hidden', !(visible && isNarrow));
    if (this.els.dividerCollapseBtn) {
      this.els.dividerCollapseBtn.style.transform = visible ? 'translateY(-50%)' : 'translateY(-50%) rotate(180deg)';
    }
    this.syncStudioFabVisibility();
  }

  syncStudioFabVisibility() {
    if (!this.els.studioFabBtn || typeof window === 'undefined') return;
    const state = stateManager.getState();
    const hasBook = Boolean((state.pdfDoc || state.activeFormat === 'EPUB') && !state.ui.showingLibrary && !state.ui.zenMode);
    const showFab = hasBook && window.innerWidth < 1024 && this.isSidebarHidden();
    this.els.studioFabBtn.classList.toggle('hidden', !showFab);
    this.els.studioFabBtn.classList.toggle('flex', showFab);
  }

  renderStudioBookmarksTab() {
    const state = stateManager.getState();
    const list = [...(state.bookmarks || [])].sort((a, b) => (a.pageNum || 1) - (b.pageNum || 1));
    if (this.els.tabBookmarksCount) {
      this.els.tabBookmarksCount.textContent = String(list.length);
    }
    const isCurBookmarked = list.some((b) => Number(b.pageNum) === Number(state.currentPage));
    if (this.els.studioToggleBookmarkBtn) {
      this.els.studioToggleBookmarkBtn.textContent = isCurBookmarked
        ? `★ Remove Bookmark (Page ${state.currentPage})`
        : `+ Bookmark Current Page (${state.currentPage})`;
    }
    if (!this.els.studioBookmarksList) return;
    if (list.length === 0) {
      this.els.studioBookmarksList.innerHTML = `<p class="text-xs text-zinc-500 py-8 text-center">No bookmarks saved for this book yet.</p>`;
      return;
    }
    const unit = state.activeFormat === 'EPUB' ? 'Chapter' : 'Page';
    this.els.studioBookmarksList.innerHTML = list
      .map(
        (b) => `
          <div class="p-3 rounded-xl bg-white/[0.03] border border-white/10 flex items-start justify-between gap-2">
            <button type="button" data-studio-bm-jump="${b.pageNum}" class="flex-1 text-left min-w-0">
              <div class="text-xs font-semibold text-amber-300">${unit} ${b.pageNum}</div>
              <p class="text-[11px] text-zinc-400 line-clamp-2 mt-0.5">${escapeHtml(b.label || '')}</p>
            </button>
            <button type="button" data-studio-bm-del="${escapeHtml(b.id)}" title="Delete bookmark" class="px-2 py-1 rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 text-xs">×</button>
          </div>
        `
      )
      .join('');
  }

  switchSidebarTab(tabName) {
    stateManager.getState().ui.activeTab = tabName;
    document.querySelectorAll('.sidebar-tab').forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.className = active
        ? 'sidebar-tab py-1.5 px-2.5 rounded-lg text-[10px] sm:text-[11px] font-semibold bg-white/[0.08] text-white transition flex items-center justify-center gap-1 whitespace-nowrap shrink-0'
        : 'sidebar-tab py-1.5 px-2.5 rounded-lg text-[10px] sm:text-[11px] font-medium text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04] transition flex items-center justify-center gap-1 whitespace-nowrap shrink-0';
      if (active) {
        btn.scrollIntoView?.({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
      }
    });

    this.els.tabPanelLookup?.classList.toggle('hidden', tabName !== 'lookup');
    this.els.tabPanelPageAi?.classList.toggle('hidden', tabName !== 'pageai');
    this.els.tabPanelQuality?.classList.toggle('hidden', tabName !== 'quality');
    this.els.tabPanelBookmarks?.classList.toggle('hidden', tabName !== 'bookmarks');
    this.els.tabPanelExport?.classList.toggle('hidden', tabName !== 'export');
    this.els.tabPanelAskBook?.classList.toggle('hidden', tabName !== 'askbook');
    this.els.tabPanelRecap?.classList.toggle('hidden', tabName !== 'recap');
    this.els.tabPanelQuiz?.classList.toggle('hidden', tabName !== 'quiz');
    this.els.tabPanelSaved?.classList.toggle('hidden', tabName !== 'saved');
    this.els.tabPanelFlashcards?.classList.toggle('hidden', tabName !== 'flashcards');
    if (tabName === 'flashcards') this.renderFlashcards();
    if (tabName === 'bookmarks') this.renderStudioBookmarksTab();
    if (tabName === 'export') exportUI.refreshStats();
    if (tabName === 'recap') recapUI.syncGuardBadge();
  }

  _bindSystemThemeMedia() {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    this._sysThemeMql = window.matchMedia('(prefers-color-scheme: dark)');
    const onSysChange = () => {
      if (stateManager.getState().theme === 'system') {
        this.applyTheme('system', { skipSave: true });
      }
    };
    if (typeof this._sysThemeMql.addEventListener === 'function') {
      this._sysThemeMql.addEventListener('change', onSysChange);
    }
  }

  resolveEffectiveTheme(theme) {
    const mode = VALID_THEMES.includes(theme) ? theme : 'dark';
    if (mode === 'system') {
      const prefersDark =
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches;
      return prefersDark ? 'dark' : 'light';
    }
    return mode;
  }

  applyTheme(theme, { skipSave = false } = {}) {
    const state = stateManager.getState();
    const chosen = VALID_THEMES.includes(theme) ? theme : 'dark';
    state.theme = chosen;
    const resolved = this.resolveEffectiveTheme(chosen);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.uiTheme = resolved;
    }
    readerUI.els.readerViewport?.classList.remove('theme-light', 'theme-sepia', 'theme-dark', 'theme-amoled');
    readerUI.els.readerViewport?.classList.add(`theme-${resolved}`);
    document.querySelectorAll('.theme-btn').forEach((btn) => {
      const active = btn.dataset.theme === chosen;
      const isOled = btn.dataset.theme === 'amoled';
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.className = active
        ? `theme-btn ${isOled ? 'px-1.5 py-1 text-[9px] font-mono font-bold' : 'p-1.5 text-[11px] font-semibold'} rounded-full transition bg-white/[0.16] text-white shadow-sm ring-1 ring-white/[0.18] flex items-center justify-center gap-1`
        : `theme-btn ${isOled ? 'px-1.5 py-1 text-[9px] font-mono font-bold' : 'p-1.5 text-[11px] font-medium'} rounded-full text-zinc-400 hover:text-zinc-200 transition flex items-center justify-center gap-1`;
    });
    if (!skipSave) settingsManager.save(state);
    eventBus.emit('theme:changed', { theme: chosen, resolved });
  }

  applyAccentColor(accentId, { skipSave = false } = {}) {
    const state = stateManager.getState();
    const preset = ACCENT_PRESETS[accentId] || ACCENT_PRESETS.emerald;
    state.accentColor = preset.id;
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      root.dataset.accent = preset.id;
      root.style.setProperty('--accent-primary', preset.hex);
      root.style.setProperty('--accent-emerald', preset.hex);
      root.style.setProperty('--accent-light', preset.light);
      root.style.setProperty('--accent-rgb', preset.rgb);
    }
    document.querySelectorAll('[data-accent-btn]').forEach((btn) => {
      const active = btn.dataset.accentBtn === preset.id;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('ring-2', active);
      btn.classList.toggle('ring-white', active);
      btn.classList.toggle('opacity-100', active);
      btn.classList.toggle('opacity-75', !active);
    });
    if (!skipSave) settingsManager.save(state);
    eventBus.emit('accent:changed', preset);
  }

  applyTranslationMode(mode) {
    const state = stateManager.getState();
    state.translationMode = mode;
    const isAi = mode === 'book-ai';
    if (this.els.modeBookAiBtn) {
      this.els.modeBookAiBtn.className = isAi
        ? 'px-2 lg:px-2.5 py-1 rounded-full text-[11px] font-semibold transition bg-emerald-500/20 text-[#34D399] border border-emerald-500/40 flex items-center gap-1 whitespace-nowrap'
        : 'px-2 lg:px-2.5 py-1 rounded-full text-[11px] font-medium text-zinc-400 hover:text-zinc-200 border border-transparent transition flex items-center gap-1 whitespace-nowrap';
    }
    if (this.els.modeBasicBtn) {
      this.els.modeBasicBtn.className = !isAi
        ? 'px-2 lg:px-2.5 py-1 rounded-full text-[11px] font-semibold transition bg-emerald-500/20 text-[#34D399] border border-emerald-500/40 flex items-center gap-1 whitespace-nowrap'
        : 'px-2 lg:px-2.5 py-1 rounded-full text-[11px] font-medium text-zinc-400 hover:text-zinc-200 border border-transparent transition flex items-center gap-1 whitespace-nowrap';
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
    const { isPlaying, isLoading, isPaused, activeId, currentChunk, totalChunks } = stateManager.getState().audioState;
    document.querySelectorAll('[data-bn-audio-id]').forEach((btn) => {
      const active = isPlaying && activeId === btn.dataset.bnAudioId;
      const labelEl = btn.querySelector('.bn-audio-label');
      const spinnerEl = btn.querySelector('.bn-audio-spinner');
      btn.classList.toggle('ring-2', active);
      btn.classList.toggle('ring-emerald-400/70', active);
      btn.classList.toggle('animate-pulse', active && Boolean(isLoading));
      if (spinnerEl) {
        spinnerEl.classList.toggle('hidden', !(active && isLoading));
      }
      if (labelEl) {
        if (active && isLoading) {
          labelEl.textContent = 'Buffering...';
        } else if (active) {
          const baseStop = btn.dataset.stopLabel || 'থামান';
          labelEl.textContent = totalChunks > 1 ? `${baseStop} (${currentChunk}/${totalChunks})` : baseStop;
        } else {
          labelEl.textContent = btn.dataset.idleLabel || '';
        }
      }
    });

    document.querySelectorAll('[data-audio-transport]').forEach((bar) => {
      const id = bar.dataset.audioTransport;
      const active = isPlaying && activeId === id;
      bar.classList.toggle('hidden', !active);
      bar.classList.toggle('inline-flex', active);
      const pauseBtn = bar.querySelector(`[data-audio-pause-btn="${id}"]`);
      if (pauseBtn) {
        pauseBtn.textContent = isPaused ? '▶ Resume' : '⏸ Pause';
      }
      const chunkEl = bar.querySelector(`[data-audio-chunk-label="${id}"]`);
      if (chunkEl) {
        chunkEl.textContent = `${currentChunk || 1}/${totalChunks || 1}`;
      }
    });
  }

  async toggleWordbookEntry(entry) {
    if (!entry?.english) return null;
    const state = stateManager.getState();
    const srcLower = String(entry.english).trim().toLowerCase();
    const canonTgt = canonicalizeLanguageTag(entry.targetLanguage || state.targetLanguage || 'bn');
    const existing = state.savedWords.find(
      (w) =>
        String(w.english || '').trim().toLowerCase() === srcLower &&
        canonicalizeLanguageTag(w.targetLanguage || 'bn') === canonTgt
    );
    if (existing) {
      await this.deleteSavedWord(existing.id);
      return null;
    }
    return this.saveWordToWordbook(entry);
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
      lookupId: entry.id || null,
      english: cleanExtractedText(String(entry.english).trim()),
      bangla: entry.bangla || '',
      pos: entry.pos || '',
      def: entry.def || '',
      nuance: entry.nuance || '',
      qcStatus: entry.qcStatus || null,
      contextSentence: cleanExtractedText(entry.contextSentence || ''),
      sourceLanguage: canonSrc,
      targetLanguage: canonTgt,
      sourceDir: getTextDirection(canonSrc),
      targetDir: getTextDirection(canonTgt),
      documentId: entry.documentId || state.documentId || '',
      bookName: entry.bookName || state.pdfName || '',
      isStarred: Boolean(entry.isStarred),
      personalNote: String(entry.personalNote || ''),
      sm2: entry.sm2 || createInitialSm2State(),
      savedAt: new Date().toISOString()
    };
    state.savedWords.unshift(item);
    await database.saveWordbookEntry(item);
    this.resetFlashcardOrder();
    this.renderSavedWords();
    this.renderFlashcards();
    eventBus.emit('saved:updated', state.savedWords);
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
    eventBus.emit('saved:updated', state.savedWords);
    this.showToast('Removed from Wordbook');
  }

  practiceSavedCard(cardId) {
    const state = stateManager.getState();
    const idxInSaved = state.savedWords.findIndex((w) => w.id === cardId);
    if (idxInSaved === -1) return;
    if (state.flashcardDeckOrder.length !== state.savedWords.length) {
      state.flashcardDeckOrder = state.savedWords.map((_, i) => i);
    }
    const orderPos = state.flashcardDeckOrder.indexOf(idxInSaved);
    state.flashcardIdx = orderPos >= 0 ? orderPos : 0;
    this.switchSidebarTab('flashcards');
    this._persistFlashcardState();
  }

  async toggleWordStar(id) {
    const state = stateManager.getState();
    const item = state.savedWords.find((w) => w.id === id);
    if (!item) return;
    item.isStarred = !item.isStarred;
    await database.saveWordbookEntry(item);
    this.renderSavedWords();
    eventBus.emit('saved:updated', state.savedWords);
  }

  async saveWordPersonalNote(id, noteText) {
    const state = stateManager.getState();
    const item = state.savedWords.find((w) => w.id === id);
    if (!item) return;
    item.personalNote = String(noteText || '').trim();
    this.editingWordNoteId = null;
    await database.saveWordbookEntry(item);
    this.renderSavedWords();
    eventBus.emit('saved:updated', state.savedWords);
    this.showToast('Saved personal vocabulary note');
  }

  renderSavedWords() {
    const state = stateManager.getState();
    const total = state.savedWords.length;
    if (this.els.savedCountBadge) this.els.savedCountBadge.textContent = total;
    if (this.els.menuSavedCountBadge) this.els.menuSavedCountBadge.textContent = total;
    if (this.els.tabSavedCount) this.els.tabSavedCount.textContent = total;
    if (this.els.savedWordsHeaderCount) this.els.savedWordsHeaderCount.textContent = total;

    const q = (state.savedFilterQuery || '').trim().toLowerCase();
    const filtered = state.savedWords.filter((w) => {
      if (this.wordbookFilter === 'starred' && !w.isStarred) return false;
      if (this.wordbookFilter === 'notes' && !w.personalNote) return false;
      if (this.wordbookFilter === 'book') {
        if (!state.documentId && !state.pdfName) return false;
        const matchDoc =
          (state.documentId && w.documentId === state.documentId) ||
          (state.pdfName && (w.bookName === state.pdfName || (w.contextSentence || '').includes(state.pdfName)));
        if (!matchDoc) return false;
      }
      if (q) {
        const hay = `${w.english || ''} ${w.bangla || ''} ${w.personalNote || ''} ${w.def || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!this.els.savedWordsList) return;
    if (filtered.length === 0) {
      this.els.savedWordsList.innerHTML = `<div class="py-10 text-center text-xs text-zinc-500">${total === 0 ? 'No words saved yet.' : 'No matching words for this filter.'}</div>`;
      return;
    }

    this.els.savedWordsList.innerHTML = filtered
      .map((w) => {
        const srcLang = canonicalizeLanguageTag(w.sourceLanguage || 'en');
        const tgtLang = canonicalizeLanguageTag(w.targetLanguage || 'bn');
        const srcTtsOk = getRegistryEntry(srcLang)?.tts?.supported !== false;
        const tgtTtsOk = getRegistryEntry(tgtLang)?.tts?.supported !== false;
        const due = isCardDue(w);
        const sm2Badge = due
          ? `<span class="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[9px] font-mono">SM-2 Due</span>`
          : `<span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px] font-mono">${w.sm2?.intervalDays || 1}d</span>`;
        const isEditingNote = this.editingWordNoteId === w.id;

        return `
      <div class="bg-zinc-950 border border-zinc-800/90 rounded-xl p-3 space-y-1.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span dir="${escapeHtml(w.sourceDir || getTextDirection(srcLang))}" class="text-sm font-bold text-white bidi-plaintext">${escapeHtml(w.english)}</span>
              ${w.pos ? `<span class="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-400">${escapeHtml(w.pos)}</span>` : ''}
              <span class="px-1.5 py-0.5 rounded bg-zinc-900 text-[10px] text-emerald-400/90 font-mono">${escapeHtml(srcLang)}→${escapeHtml(tgtLang)}</span>
              ${sm2Badge}
            </div>
            <p dir="${escapeHtml(w.targetDir || getTextDirection(tgtLang))}" class="font-bn-book text-sm font-medium text-emerald-300 mt-0.5 bidi-plaintext">${escapeHtml(w.bangla)}</p>
          </div>
          <div class="flex items-center gap-0.5 shrink-0">
            <button type="button" data-saved-action="star" data-card-id="${escapeHtml(w.id)}" title="Star Word" class="px-1.5 py-1 rounded-lg hover:bg-zinc-800 text-xs ${w.isStarred ? 'text-amber-400' : 'text-zinc-500 hover:text-amber-300'}">${w.isStarred ? '★' : '☆'}</button>
            <button type="button" data-saved-action="edit-note" data-card-id="${escapeHtml(w.id)}" title="Add / Edit Personal Note" class="px-1.5 py-1 rounded-lg hover:bg-zinc-800 text-[11px] ${w.personalNote ? 'text-amber-300' : 'text-zinc-400'}">📝</button>
            <button data-saved-action="practice-card" data-card-id="${escapeHtml(w.id)}" title="Practice in SM-2 Flashcards" class="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-sky-300"><i data-lucide="layers" class="w-3.5 h-3.5"></i></button>
            <button data-saved-action="speak-src" data-speak="${escapeHtml(w.english)}" data-lang="${escapeHtml(srcLang)}" data-audio-id="saved-src-${escapeHtml(w.id)}" ${srcTtsOk ? '' : 'disabled title="TTS unavailable for this language"'} class="p-1.5 rounded-lg hover:bg-zinc-800 text-sky-400 disabled:opacity-35 disabled:cursor-not-allowed"><i data-lucide="volume-2" class="w-3.5 h-3.5"></i></button>
            <button data-saved-action="speak-tgt" data-speak="${escapeHtml(w.bangla)}" data-lang="${escapeHtml(tgtLang)}" data-bn-audio-id="saved-bn-${escapeHtml(w.id)}" ${tgtTtsOk ? '' : 'disabled title="TTS unavailable for this language"'} class="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 disabled:opacity-35 disabled:cursor-not-allowed"><i data-lucide="volume-2" class="w-3.5 h-3.5"></i></button>
            <button data-saved-action="delete" data-delete-id="${escapeHtml(w.id)}" class="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-500 hover:text-rose-400"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
          </div>
        </div>
        ${w.def ? `<p class="text-[11px] text-zinc-300 leading-relaxed select-text">${escapeHtml(w.def)}</p>` : ''}
        ${w.contextSentence ? `<p class="font-reading text-[11px] italic text-zinc-400 line-clamp-2 select-text">"${escapeHtml(w.contextSentence)}"</p>` : ''}
        ${w.personalNote && !isEditingNote ? `<div class="p-2 rounded-lg bg-zinc-900 border border-amber-500/25 text-[11px] text-amber-200 font-bn select-text">📝 ${escapeHtml(w.personalNote)}</div>` : ''}
        ${
          isEditingNote
            ? `<div class="pt-1 flex items-center gap-1.5">
                 <input type="text" data-wb-note-input="${escapeHtml(w.id)}" value="${escapeHtml(w.personalNote || '')}" placeholder="Write a personal memory hook or Bangla note..." class="flex-1 bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 select-text" />
                 <button type="button" data-saved-action="save-note" data-card-id="${escapeHtml(w.id)}" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold">Save</button>
               </div>`
            : ''
        }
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

  exportWordbookJson() {
    const state = stateManager.getState();
    const payload = {
      version: APP_VERSION,
      exportedAt: new Date().toISOString(),
      savedWords: state.savedWords || [],
      history: state.history || [],
      flashcardState: {
        deckLength: this._getActiveDeck().deck.length,
        flashcardIdx: state.flashcardIdx,
        flashcardDeckOrder: state.flashcardDeckOrder
      }
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'BoiPoka_Studio_Backup.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    this.showToast(`Exported ${payload.savedWords.length} saved items as JSON`);
  }

  async importWordbookJsonFile(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rawWords = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.savedWords) ? parsed.savedWords : null;
      if (!rawWords) {
        this.showToast({ message: 'Invalid JSON backup format', type: 'error' });
        return 0;
      }
      const state = stateManager.getState();
      let importedCount = 0;
      for (const raw of rawWords) {
        if (!raw?.english) continue;
        const srcLower = String(raw.english).trim().toLowerCase();
        const canonSrc = canonicalizeLanguageTag(raw.sourceLanguage || 'en');
        const canonTgt = canonicalizeLanguageTag(raw.targetLanguage || 'bn');
        const dup = state.savedWords.some(
          (w) =>
            String(w.english || '').trim().toLowerCase() === srcLower &&
            canonicalizeLanguageTag(w.targetLanguage || 'bn') === canonTgt
        );
        if (dup) continue;
        const entry = {
          id: raw.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          lookupId: raw.lookupId || null,
          english: String(raw.english).trim(),
          bangla: String(raw.bangla || raw.translatedText || ''),
          pos: String(raw.pos || ''),
          def: String(raw.def || ''),
          nuance: String(raw.nuance || ''),
          qcStatus: raw.qcStatus || null,
          contextSentence: String(raw.contextSentence || ''),
          sourceLanguage: canonSrc,
          targetLanguage: canonTgt,
          sourceDir: getTextDirection(canonSrc),
          targetDir: getTextDirection(canonTgt),
          savedAt: raw.savedAt || new Date().toISOString()
        };
        state.savedWords.push(entry);
        await database.saveWordbookEntry(entry);
        importedCount += 1;
      }
      if (!Array.isArray(parsed) && Array.isArray(parsed?.history) && parsed.history.length > 0 && state.history.length === 0) {
        state.history = parsed.history.slice(0, 18);
        await database.saveHistory(state.history);
        translationUI.renderRecentHistory();
      }
      this.resetFlashcardOrder();
      this.renderSavedWords();
      this.renderFlashcards();
      eventBus.emit('saved:updated', state.savedWords);
      this.showToast(`Imported ${importedCount} new wordbook item${importedCount === 1 ? '' : 's'}`);
      return importedCount;
    } catch (err) {
      this.showToast({ message: `JSON import failed: ${err?.message || 'parse error'}`, type: 'error' });
      return 0;
    }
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

  getDueFlashcardCount() {
    const { deck, isStarter } = this._getActiveDeck();
    if (isStarter) {
      return deck.filter((c, i) => isCardDue({ sm2: this.starterSm2ById[c.english || i] })).length;
    }
    return countDueCards(deck);
  }

  async rateCurrentFlashcard(ratingKey = 'good') {
    const state = stateManager.getState();
    const { isStarter } = this._getActiveDeck();
    const card = this._getCurrentFlashcard();
    if (!card) return;

    if (isStarter) {
      const sKey = card.english || String(state.flashcardIdx);
      const nextSm2 = scheduleSm2Review(this.starterSm2ById[sKey] || null, ratingKey);
      this.starterSm2ById[sKey] = nextSm2;
      this._persistFlashcardState();
    } else {
      card.sm2 = scheduleSm2Review(card.sm2 || null, ratingKey);
      await database.saveWordbookEntry(card);
      this.renderSavedWords();
      eventBus.emit('saved:updated', state.savedWords);
    }

    eventBus.emit('flashcards:updated');
    this.stepFlashcard(1);
    const label = ratingKey.toUpperCase();
    this.showToast(`SM-2 Rated ${label} — due count synced`);
  }

  _persistFlashcardState() {
    const state = stateManager.getState();
    const { deck } = this._getActiveDeck();
    database.saveFlashcardState({
      deckLength: deck.length,
      flashcardIdx: state.flashcardIdx,
      flashcardDeckOrder: state.flashcardDeckOrder,
      starterSm2ById: this.starterSm2ById
    }).catch(() => {});
  }

  resetFlashcardOrder(persist = true) {
    const state = stateManager.getState();
    const { deck } = this._getActiveDeck();
    state.flashcardDeckOrder = deck.map((_, i) => i);
    state.flashcardIdx = 0;
    state.isFlashcardFlipped = false;
    if (persist) this._persistFlashcardState();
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
    this._persistFlashcardState();
    this.renderFlashcards();
    this.showToast('Shuffled flashcards');
  }

  stepFlashcard(delta) {
    const state = stateManager.getState();
    const { deck } = this._getActiveDeck();
    if (!deck.length) return;
    state.flashcardIdx = (state.flashcardIdx + delta + deck.length) % deck.length;
    this._persistFlashcardState();
    this.renderFlashcards();
  }

  renderFlashcards() {
    const state = stateManager.getState();
    const { deck, isStarter } = this._getActiveDeck();
    if (state.flashcardDeckOrder.length !== deck.length) {
      state.flashcardDeckOrder = deck.map((_, i) => i);
    }
    const total = deck.length;
    const dueCount = this.getDueFlashcardCount();
    if (this.els.tabCardsCount) this.els.tabCardsCount.textContent = total;
    if (this.els.fcDueCountBadge) this.els.fcDueCountBadge.textContent = String(dueCount);
    state.flashcardIdx = Math.max(0, Math.min(total - 1, state.flashcardIdx));
    const card = this._getCurrentFlashcard();
    const activeSm2 = isStarter ? this.starterSm2ById[card.english || String(state.flashcardIdx)] : card?.sm2;
    const intervals = previewNextIntervals(activeSm2 || null);
    if (this.els.sm2IntAgain) this.els.sm2IntAgain.textContent = intervals.again;
    if (this.els.sm2IntHard) this.els.sm2IntHard.textContent = intervals.hard;
    if (this.els.sm2IntGood) this.els.sm2IntGood.textContent = intervals.good;
    if (this.els.sm2IntEasy) this.els.sm2IntEasy.textContent = intervals.easy;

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
