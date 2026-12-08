/**
 * BoiPoka Studio v13 — Reader Comfort & Study Tools Controller
 * 1. Zen Mode (smooth hide/show chrome without layout jump + Esc exit)
 * 2. Paper Modes & Warm Eye-Shield Night Dimmer (0% - 75% non-blocking warm amber overlay)
 * 3. Hands-Free Smooth Auto-Scroll (adjustable speed capsule, auto-pauses when lookup popover opens)
 * 4. Full-Text In-Book Search, Table of Contents (TOC) & Bookmarks Drawer
 * 5. Multi-Color Text Highlighting (Emerald, Amber, Sky, Rose) & Personal Notes + Notebook Drawer
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { epubReader } from '../epub/epubReader.js';
import { pageManager } from '../pdf/pageManager.js';
import { sanitizeExtractedText, textExtractor } from '../pdf/textExtractor.js';
import { database } from '../storage/database.js';
import { settingsManager } from '../storage/settingsManager.js';
import { copyTextToClipboard, escapeHtml } from '../utils/helpers.js';

export const HIGHLIGHT_COLORS = {
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    swatchBg: 'bg-emerald-400',
    badgeCls: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200',
    borderCls: 'border-l-emerald-400'
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    swatchBg: 'bg-amber-400',
    badgeCls: 'bg-amber-500/15 border-amber-500/35 text-amber-200',
    borderCls: 'border-l-amber-400'
  },
  sky: {
    id: 'sky',
    label: 'Sky',
    swatchBg: 'bg-sky-400',
    badgeCls: 'bg-sky-500/15 border-sky-500/35 text-sky-200',
    borderCls: 'border-l-sky-400'
  },
  rose: {
    id: 'rose',
    label: 'Rose',
    swatchBg: 'bg-rose-400',
    badgeCls: 'bg-rose-500/15 border-rose-500/35 text-rose-200',
    borderCls: 'border-l-rose-400'
  }
};

export class ReaderToolsUI {
  constructor() {
    this.autoScrollRaf = null;
    this.autoScrollLastTs = 0;
    this.autoScrollPausedByLookup = false;
    this.navActiveTab = 'search'; // 'search' | 'toc' | 'bookmarks'
    this.notebookColorFilter = 'all';
    this.notebookQuery = '';
    this.searchRunId = 0;
    this.selectedHighlightColor = 'emerald';
    this.callbacks = {};
  }

  init(callbacks = {}) {
    this.callbacks = callbacks;
    this.els = {
      appHeader: document.getElementById('appHeader'),
      readerQuickToolsBar: document.getElementById('readerQuickToolsBar'),
      pdfSubToolbar: document.getElementById('pdfSubToolbar'),
      readerViewport: document.getElementById('readerViewport'),
      vocabSidebar: document.getElementById('vocabSidebar'),
      sidebarResizer: document.getElementById('sidebarResizer'),

      // Quick Tools Bar buttons
      openBookNavBtn: document.getElementById('openBookNavBtn'),
      quickBookmarkPageBtn: document.getElementById('quickBookmarkPageBtn'),
      openHighlightNoteBtn: document.getElementById('openHighlightNoteBtn'),
      openNotebookBtn: document.getElementById('openNotebookBtn'),
      notebookCountBadge: document.getElementById('notebookCountBadge'),
      toggleAutoScrollBtn: document.getElementById('toggleAutoScrollBtn'),
      openEyeShieldBtn: document.getElementById('openEyeShieldBtn'),
      toggleZenModeBtn: document.getElementById('toggleZenModeBtn'),
      exitZenModeBtn: document.getElementById('exitZenModeBtn'),

      // Eye-Shield Night Dimmer
      nightDimmerOverlay: document.getElementById('nightDimmerOverlay'),
      eyeShieldPopover: document.getElementById('eyeShieldPopover'),
      nightDimmerSlider: document.getElementById('nightDimmerSlider'),
      nightDimmerPctLabel: document.getElementById('nightDimmerPctLabel'),
      closeEyeShieldBtn: document.getElementById('closeEyeShieldBtn'),

      // Auto-Scroll Floating Capsule
      autoScrollCapsule: document.getElementById('autoScrollCapsule'),
      autoScrollPlayPauseBtn: document.getElementById('autoScrollPlayPauseBtn'),
      autoScrollSpeedDecBtn: document.getElementById('autoScrollSpeedDecBtn'),
      autoScrollSpeedIncBtn: document.getElementById('autoScrollSpeedIncBtn'),
      autoScrollSpeedLabel: document.getElementById('autoScrollSpeedLabel'),
      autoScrollStatusLabel: document.getElementById('autoScrollStatusLabel'),
      autoScrollCloseBtn: document.getElementById('autoScrollCloseBtn'),

      // Search / TOC / Bookmarks Drawer
      bookNavDrawer: document.getElementById('bookNavDrawer'),
      closeBookNavBtn: document.getElementById('closeBookNavBtn'),
      bookSearchForm: document.getElementById('bookSearchForm'),
      bookSearchInput: document.getElementById('bookSearchInput'),
      bookSearchResults: document.getElementById('bookSearchResults'),
      bookSearchStatus: document.getElementById('bookSearchStatus'),
      bookTocList: document.getElementById('bookTocList'),
      bookBookmarksPanel: document.getElementById('bookBookmarksPanel'),
      drawerToggleBookmarkBtn: document.getElementById('drawerToggleBookmarkBtn'),
      drawerBookmarksList: document.getElementById('drawerBookmarksList'),

      // Highlight & Note Composer Modal
      highlightComposerModal: document.getElementById('highlightComposerModal'),
      closeHighlightComposerBtn: document.getElementById('closeHighlightComposerBtn'),
      hlQuoteInput: document.getElementById('hlQuoteInput'),
      hlNoteInput: document.getElementById('hlNoteInput'),
      hlColorPicker: document.getElementById('hlColorPicker'),
      saveHighlightNoteBtn: document.getElementById('saveHighlightNoteBtn'),

      // All-Highlights & Notes Notebook Drawer
      notebookDrawer: document.getElementById('notebookDrawer'),
      closeNotebookBtn: document.getElementById('closeNotebookBtn'),
      notebookFilterBar: document.getElementById('notebookFilterBar'),
      notebookSearchInput: document.getElementById('notebookSearchInput'),
      notebookItemsList: document.getElementById('notebookItemsList'),
      notebookCopyMdBtn: document.getElementById('notebookCopyMdBtn')
    };

    this._bindEvents();
    this.applyNightDimmer(stateManager.getState().nightDimmer || 0, { skipSave: true });
    this.updateSpeedLabel();
    this.syncBookmarkButtonUI();
    this.updateNotebookCount();
  }

  _hasActiveBook() {
    const s = stateManager.getState();
    return Boolean(s.pdfDoc || s.activeFormat === 'EPUB');
  }

  _bindEvents() {
    // Show Reader Quick Tools Bar only when a book is open in Reader view
    const onBookLoaded = () => {
      if (!stateManager.getState().ui.zenMode) {
        this.els.readerQuickToolsBar?.classList.remove('hidden');
        this.els.readerQuickToolsBar?.classList.add('flex');
      }
      this.syncBookmarkButtonUI();
      this.updateNotebookCount();
      this.renderToc();
      this.renderBookmarksList();
      this.renderNotebookList();
    };
    eventBus.on('pdf:loaded', onBookLoaded);
    eventBus.on('epub:loaded', onBookLoaded);
    eventBus.on('outline:updated', () => this.renderToc());

    eventBus.on('page:changed', () => {
      this.syncBookmarkButtonUI();
      this.renderToc();
      this.renderBookmarksList();
    });

    // Hide quick tools bar when user switches back to Library Dashboard
    document.getElementById('backToLibraryBtn')?.addEventListener('click', () => {
      this.stopAutoScroll();
      this.setZenMode(false);
      this.els.readerQuickToolsBar?.classList.add('hidden');
      this.els.readerQuickToolsBar?.classList.remove('flex');
    });
    document.getElementById('menuBackToLibraryBtn')?.addEventListener('click', () => {
      this.stopAutoScroll();
      this.setZenMode(false);
      this.els.readerQuickToolsBar?.classList.add('hidden');
      this.els.readerQuickToolsBar?.classList.remove('flex');
    });

    // 1. Zen Mode
    this.els.toggleZenModeBtn?.addEventListener('click', () => {
      this.setZenMode(!stateManager.getState().ui.zenMode);
    });
    this.els.exitZenModeBtn?.addEventListener('click', () => {
      this.setZenMode(false);
    });

    // 2. Eye-Shield Night Dimmer & Paper Modes
    this.els.openEyeShieldBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = this.els.eyeShieldPopover;
      if (!pop) return;
      const willOpen = pop.classList.contains('hidden');
      pop.classList.toggle('hidden', !willOpen);
      if (willOpen) {
        const r = this.els.openEyeShieldBtn.getBoundingClientRect();
        const pw = 256;
        const left = Math.max(8, Math.min(window.innerWidth - pw - 8, r.left));
        pop.style.top = `${Math.round(r.bottom + 6)}px`;
        pop.style.left = `${Math.round(left)}px`;
      }
    });
    this.els.closeEyeShieldBtn?.addEventListener('click', () => {
      this.els.eyeShieldPopover?.classList.add('hidden');
    });
    this.els.nightDimmerSlider?.addEventListener('input', (e) => {
      this.applyNightDimmer(Number(e.target.value) || 0);
    });
    document.addEventListener('click', (e) => {
      if (
        this.els.eyeShieldPopover &&
        !this.els.eyeShieldPopover.contains(e.target) &&
        !this.els.openEyeShieldBtn?.contains(e.target)
      ) {
        this.els.eyeShieldPopover.classList.add('hidden');
      }
    });

    // 3. Hands-Free Smooth Auto-Scroll (with automatic pause when lookup popover opens)
    this.els.toggleAutoScrollBtn?.addEventListener('click', () => {
      if (!this._hasActiveBook()) return;
      const capsuleHidden = this.els.autoScrollCapsule?.classList.contains('hidden');
      if (capsuleHidden) {
        this.els.autoScrollCapsule?.classList.remove('hidden');
        this.els.autoScrollCapsule?.classList.add('flex');
        this.startAutoScroll();
      } else if (stateManager.getState().ui.autoScrollActive) {
        this.stopAutoScroll();
        this.els.autoScrollCapsule?.classList.add('hidden');
        this.els.autoScrollCapsule?.classList.remove('flex');
      } else {
        this.startAutoScroll();
      }
    });
    this.els.autoScrollPlayPauseBtn?.addEventListener('click', () => {
      if (stateManager.getState().ui.autoScrollActive) {
        this.pauseAutoScroll(false);
      } else {
        this.startAutoScroll();
      }
    });
    this.els.autoScrollSpeedDecBtn?.addEventListener('click', () => this.adjustAutoScrollSpeed(-0.25));
    this.els.autoScrollSpeedIncBtn?.addEventListener('click', () => this.adjustAutoScrollSpeed(0.25));
    this.els.autoScrollCloseBtn?.addEventListener('click', () => {
      this.stopAutoScroll();
      this.els.autoScrollCapsule?.classList.add('hidden');
      this.els.autoScrollCapsule?.classList.remove('flex');
    });

    // CRITICAL REQUIREMENT: Auto-pause Auto-Scroll whenever a text lookup popover opens!
    const pauseOnLookup = () => {
      if (stateManager.getState().ui.autoScrollActive) {
        this.pauseAutoScroll(true);
      }
    };
    eventBus.on('lookup:loading', pauseOnLookup);
    eventBus.on('lookup:result', pauseOnLookup);
    eventBus.on('selection:text', pauseOnLookup);

    // 4. In-Book Search, TOC & Bookmarks Drawer
    this.els.openBookNavBtn?.addEventListener('click', () => this.openBookNavDrawer('search'));
    this.els.closeBookNavBtn?.addEventListener('click', () => this.closeBookNavDrawer());
    this.els.bookNavDrawer?.addEventListener('click', (e) => {
      const tabBtn = e.target.closest('[data-booknav-tab]');
      if (tabBtn) {
        this.switchBookNavTab(tabBtn.dataset.booknavTab);
        return;
      }
      const jumpBtn = e.target.closest('[data-jump-page]');
      if (jumpBtn) {
        const p = parseInt(jumpBtn.dataset.jumpPage, 10) || 1;
        pageManager.scrollToPage(p);
        if (window.innerWidth < 768) this.closeBookNavDrawer();
        return;
      }
      const delBm = e.target.closest('[data-del-bookmark]');
      if (delBm) {
        this.removeBookmarkById(delBm.dataset.delBookmark);
      }
    });

    this.els.bookSearchForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.runInBookSearch(this.els.bookSearchInput?.value || '');
    });

    // Quick Page Bookmark Toggle
    this.els.quickBookmarkPageBtn?.addEventListener('click', () => this.toggleCurrentPageBookmark());
    this.els.drawerToggleBookmarkBtn?.addEventListener('click', () => this.toggleCurrentPageBookmark());

    // 5. Multi-Color Highlights & Personal Notes + Notebook Drawer
    this.els.openHighlightNoteBtn?.addEventListener('click', () => this.openHighlightComposer());
    this.els.closeHighlightComposerBtn?.addEventListener('click', () => {
      this.els.highlightComposerModal?.classList.add('hidden');
    });
    this.els.hlColorPicker?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-hl-color]');
      if (!btn) return;
      this.setComposerColor(btn.dataset.hlColor);
    });
    this.els.saveHighlightNoteBtn?.addEventListener('click', () => this.saveComposerHighlightAndNote());

    // Quick 1-click highlight color dots on #selectionMiniBar
    document.getElementById('selectionMiniBar')?.addEventListener('click', (e) => {
      const quickColorBtn = e.target.closest('[data-quick-hl-color]');
      if (quickColorBtn) {
        e.stopPropagation();
        this.quickSaveSelectionHighlight(quickColorBtn.dataset.quickHlColor);
        return;
      }
      if (e.target.closest('#miniNoteBtn')) {
        e.stopPropagation();
        this.openHighlightComposer();
      }
    });

    this.els.openNotebookBtn?.addEventListener('click', () => this.openNotebookDrawer());
    this.els.closeNotebookBtn?.addEventListener('click', () => this.closeNotebookDrawer());
    this.els.notebookFilterBar?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-nb-filter]');
      if (!btn) return;
      this.notebookColorFilter = btn.dataset.nbFilter || 'all';
      this.renderNotebookList();
    });
    this.els.notebookSearchInput?.addEventListener('input', (e) => {
      this.notebookQuery = e.target.value || '';
      this.renderNotebookList();
    });
    this.els.notebookItemsList?.addEventListener('click', (e) => {
      const jump = e.target.closest('[data-nb-jump]');
      if (jump) {
        pageManager.scrollToPage(parseInt(jump.dataset.nbJump, 10) || 1);
        if (window.innerWidth < 768) this.closeNotebookDrawer();
        return;
      }
      const delHl = e.target.closest('[data-del-hl]');
      if (delHl) {
        this.deleteHighlightById(delHl.dataset.delHl);
        return;
      }
      const delNote = e.target.closest('[data-del-note]');
      if (delNote) {
        this.deleteNoteById(delNote.dataset.delNote);
      }
    });
    this.els.notebookCopyMdBtn?.addEventListener('click', () => this.copyNotebookMarkdown());
  }

  // =========================================================================
  // 1. Zen Mode
  // =========================================================================
  setZenMode(enabled) {
    const state = stateManager.getState();
    const next = Boolean(enabled) && this._hasActiveBook();
    state.ui.zenMode = next;

    document.body.classList.toggle('bp-zen-mode', next);
    this.els.appHeader?.classList.toggle('hidden', next);
    if (this._hasActiveBook() && !state.ui.showingLibrary) {
      this.els.readerQuickToolsBar?.classList.toggle('hidden', next);
      this.els.readerQuickToolsBar?.classList.toggle('flex', !next);
      this.els.pdfSubToolbar?.classList.toggle('hidden', next);
      this.els.pdfSubToolbar?.classList.toggle('flex', !next);
    }
    this.els.exitZenModeBtn?.classList.toggle('hidden', !next);
    if (next) {
      this.els.vocabSidebar?.classList.add('hidden');
      this.els.vocabSidebar?.classList.remove('flex', 'lg:flex');
      this.els.sidebarResizer?.classList.add('lg:hidden');
      eventBus.emit('toast', 'Zen Mode ON — press Esc or Exit Zen to restore toolbars');
    } else {
      this.els.sidebarResizer?.classList.remove('lg:hidden');
      if (state.ui.sidebarOpen && window.innerWidth >= 1024) {
        this.els.vocabSidebar?.classList.remove('hidden');
        this.els.vocabSidebar?.classList.add('lg:flex');
      }
    }
  }

  // =========================================================================
  // 2. Warm Eye-Shield Night Dimmer (0% - 75%)
  // =========================================================================
  applyNightDimmer(value, { skipSave = false } = {}) {
    const clamped = Math.max(0, Math.min(75, Math.round(Number(value) || 0)));
    const state = stateManager.getState();
    state.nightDimmer = clamped;

    if (this.els.nightDimmerSlider) {
      this.els.nightDimmerSlider.value = String(clamped);
    }
    if (this.els.nightDimmerPctLabel) {
      this.els.nightDimmerPctLabel.textContent = `${clamped}%`;
    }
    if (this.els.nightDimmerOverlay) {
      // Smooth warm amber + dark dimmer shield that never blocks pointer interaction
      const alpha = (clamped / 100) * 0.82;
      const amberAlpha = (clamped / 100) * 0.22;
      this.els.nightDimmerOverlay.style.opacity = clamped > 0 ? '1' : '0';
      this.els.nightDimmerOverlay.style.background =
        clamped > 0
          ? `linear-gradient(rgba(180, 95, 12, ${amberAlpha.toFixed(3)}), rgba(180, 95, 12, ${amberAlpha.toFixed(3)})), rgba(0, 0, 0, ${alpha.toFixed(3)})`
          : 'transparent';
    }
    if (!skipSave) {
      settingsManager.save(state);
    }
  }

  // =========================================================================
  // 3. Hands-Free Smooth Auto-Scroll
  // =========================================================================
  updateSpeedLabel() {
    const speed = Number(stateManager.getState().autoScrollSpeed) || 1.0;
    if (this.els.autoScrollSpeedLabel) {
      this.els.autoScrollSpeedLabel.textContent = `${speed.toFixed(2).replace(/\.00$/, '.0').replace(/(\.\d)0$/, '$1')}x`;
    }
  }

  adjustAutoScrollSpeed(delta) {
    const state = stateManager.getState();
    const next = Math.max(0.5, Math.min(3.0, Math.round(((Number(state.autoScrollSpeed) || 1) + delta) * 100) / 100));
    state.autoScrollSpeed = next;
    this.updateSpeedLabel();
    settingsManager.save(state);
  }

  startAutoScroll() {
    if (!this._hasActiveBook() || !this.els.readerViewport) return;
    const state = stateManager.getState();
    state.ui.autoScrollActive = true;
    this.autoScrollPausedByLookup = false;
    this.autoScrollLastTs = performance.now();
    this._syncAutoScrollUI();

    if (this.autoScrollRaf) cancelAnimationFrame(this.autoScrollRaf);
    const step = (now) => {
      if (!stateManager.getState().ui.autoScrollActive) return;
      const dt = Math.min(0.1, Math.max(0, (now - this.autoScrollLastTs) / 1000));
      this.autoScrollLastTs = now;
      const speedMult = Number(stateManager.getState().autoScrollSpeed) || 1.0;
      const pxPerSec = 38 * speedMult;
      const vp = this.els.readerViewport;
      if (vp) {
        vp.scrollTop += pxPerSec * dt;
        if (vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 2) {
          if (state.activeFormat === 'EPUB' && state.currentPage < state.totalPages) {
            pageManager.scrollToPage(state.currentPage + 1);
          } else {
            this.pauseAutoScroll(false);
            return;
          }
        }
      }
      this.autoScrollRaf = requestAnimationFrame(step);
    };
    this.autoScrollRaf = requestAnimationFrame(step);
  }

  pauseAutoScroll(pausedByLookup = false) {
    const state = stateManager.getState();
    state.ui.autoScrollActive = false;
    this.autoScrollPausedByLookup = pausedByLookup;
    if (this.autoScrollRaf) {
      cancelAnimationFrame(this.autoScrollRaf);
      this.autoScrollRaf = null;
    }
    this._syncAutoScrollUI();
  }

  stopAutoScroll() {
    this.pauseAutoScroll(false);
  }

  _syncAutoScrollUI() {
    const active = Boolean(stateManager.getState().ui.autoScrollActive);
    if (this.els.autoScrollPlayPauseBtn) {
      this.els.autoScrollPlayPauseBtn.textContent = active ? '⏸ Pause' : '▶ Play';
    }
    if (this.els.autoScrollStatusLabel) {
      this.els.autoScrollStatusLabel.textContent = active
        ? 'Scrolling'
        : this.autoScrollPausedByLookup
          ? 'Paused (Lookup Open)'
          : 'Paused';
    }
    this.els.toggleAutoScrollBtn?.classList.toggle('bg-emerald-500/20', active);
    this.els.toggleAutoScrollBtn?.classList.toggle('text-emerald-200', active);
  }

  // =========================================================================
  // 4. Full-Text In-Book Search, TOC & Bookmarks Drawer
  // =========================================================================
  openBookNavDrawer(tab = 'search') {
    this.els.bookNavDrawer?.classList.remove('hidden');
    this.els.bookNavDrawer?.classList.add('flex');
    this.switchBookNavTab(tab);
    if (tab === 'search') {
      setTimeout(() => this.els.bookSearchInput?.focus(), 40);
    }
  }

  closeBookNavDrawer() {
    this.els.bookNavDrawer?.classList.add('hidden');
    this.els.bookNavDrawer?.classList.remove('flex');
  }

  switchBookNavTab(tab) {
    this.navActiveTab = tab;
    this.els.bookNavDrawer?.querySelectorAll('[data-booknav-tab]').forEach((btn) => {
      const active = btn.dataset.booknavTab === tab;
      btn.className = active
        ? 'flex-1 py-1.5 px-2 rounded-lg text-xs font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/35 transition'
        : 'flex-1 py-1.5 px-2 rounded-lg text-xs font-medium text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04] border border-transparent transition';
    });
    document.getElementById('bookNavSearchPane')?.classList.toggle('hidden', tab !== 'search');
    document.getElementById('bookNavTocPane')?.classList.toggle('hidden', tab !== 'toc');
    document.getElementById('bookNavBookmarksPane')?.classList.toggle('hidden', tab !== 'bookmarks');

    if (tab === 'toc') this.renderToc();
    if (tab === 'bookmarks') this.renderBookmarksList();
  }

  async runInBookSearch(rawQuery) {
    const q = String(rawQuery || '').trim();
    const state = stateManager.getState();
    if (!this.els.bookSearchResults || !this.els.bookSearchStatus) return;

    if (!this._hasActiveBook()) {
      this.els.bookSearchStatus.textContent = 'Open a PDF or EPUB book first.';
      return;
    }
    if (q.length < 2) {
      this.els.bookSearchStatus.textContent = 'Type at least 2 characters to search.';
      return;
    }

    const runId = ++this.searchRunId;
    const lowerQ = q.toLowerCase();
    const total = state.totalPages || 0;
    const unit = state.activeFormat === 'EPUB' ? 'Chapter' : 'Page';
    const matches = [];
    this.els.bookSearchResults.innerHTML = '';
    this.els.bookSearchStatus.textContent = `Searching ${total} ${unit.toLowerCase()}s...`;

    for (let p = 1; p <= total; p++) {
      if (runId !== this.searchRunId) return;
      let pageText = '';
      if (state.activeFormat === 'EPUB') {
        pageText = epubReader.getChapterText(p);
      } else {
        const ex = await textExtractor.extractPage(state.pdfDoc, state.documentId || state.pdfName, p, {
          skipOcrFallback: false
        });
        pageText = ex?.text || '';
      }
      if (!pageText) continue;

      const idx = pageText.toLowerCase().indexOf(lowerQ);
      if (idx !== -1) {
        const start = Math.max(0, idx - 55);
        const end = Math.min(pageText.length, idx + q.length + 75);
        const before = escapeHtml(pageText.slice(start, idx));
        const hit = escapeHtml(pageText.slice(idx, idx + q.length));
        const after = escapeHtml(pageText.slice(idx + q.length, end));
        matches.push({
          pageNum: p,
          snippetHtml: `${start > 0 ? '…' : ''}${before}<mark class="bg-emerald-500/30 text-emerald-200 px-0.5 rounded">${hit}</mark>${after}${end < pageText.length ? '…' : ''}`
        });
        if (matches.length >= 60) break;
      }
    }

    if (runId !== this.searchRunId) return;
    this.els.bookSearchStatus.textContent =
      matches.length > 0
        ? `Found ${matches.length} matching ${unit.toLowerCase()}${matches.length === 1 ? '' : 's'} for "${q}"`
        : `No matches found for "${q}".`;

    this.els.bookSearchResults.innerHTML = matches
      .map(
        (m) => `
          <button type="button" data-jump-page="${m.pageNum}" class="w-full text-left p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 transition space-y-1">
            <div class="flex items-center justify-between text-[11px]">
              <span class="font-semibold text-emerald-300">${unit} ${m.pageNum}</span>
              <span class="text-zinc-500">Jump →</span>
            </div>
            <p class="text-xs text-zinc-300 leading-relaxed">${m.snippetHtml}</p>
          </button>
        `
      )
      .join('');
  }

  renderToc() {
    if (!this.els.bookTocList) return;
    const state = stateManager.getState();
    if (!this._hasActiveBook()) {
      this.els.bookTocList.innerHTML = `<p class="text-xs text-zinc-500 py-6 text-center">Open a book to view its Table of Contents.</p>`;
      return;
    }
    const unit = state.activeFormat === 'EPUB' ? 'Ch' : 'P.';
    let items = Array.isArray(state.bookOutline) && state.bookOutline.length > 0 ? state.bookOutline : [];
    if (items.length === 0 && state.totalPages > 0) {
      // Helpful automatic section milestones when a PDF has no embedded outline
      const step = state.totalPages <= 15 ? 1 : Math.max(1, Math.ceil(state.totalPages / 12));
      items = [];
      for (let p = 1; p <= state.totalPages; p += step) {
        items.push({ title: `Page ${p}`, pageNum: p, depth: 0 });
      }
    }

    this.els.bookTocList.innerHTML = items
      .map((it) => {
        const active = it.pageNum === state.currentPage;
        const padLeft = Math.min(24, (it.depth || 0) * 12);
        return `
          <button type="button" data-jump-page="${it.pageNum}" style="padding-left: ${12 + padLeft}px" class="w-full text-left pr-3 py-2 rounded-xl border ${
            active
              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200 font-semibold'
              : 'bg-white/[0.02] hover:bg-white/[0.06] border-white/10 text-zinc-200'
          } text-xs flex items-center justify-between gap-2 transition">
            <span class="truncate">${escapeHtml(it.title)}</span>
            <span class="font-mono text-[10px] text-zinc-400 shrink-0">${unit} ${it.pageNum}</span>
          </button>
        `;
      })
      .join('');
  }

  async toggleCurrentPageBookmark() {
    const state = stateManager.getState();
    if (!this._hasActiveBook() || !state.documentId) return;
    const pageNum = state.currentPage || 1;
    const existing = (state.bookmarks || []).find((b) => Number(b.pageNum) === Number(pageNum));

    if (existing) {
      await this.removeBookmarkById(existing.id);
      return;
    }

    const unit = state.activeFormat === 'EPUB' ? 'Chapter' : 'Page';
    let snippet = `${unit} ${pageNum}`;
    try {
      const cached = textExtractor.pageTextCache.get(pageNum);
      if (cached?.text) {
        snippet = sanitizeExtractedText(cached.text).slice(0, 90) || snippet;
      }
    } catch {
      // Optional snippet
    }

    const bm = {
      id: `bm_${state.documentId}_${pageNum}`,
      documentId: state.documentId,
      fileName: state.pdfName,
      pageNum,
      label: snippet,
      createdAt: new Date().toISOString()
    };
    await database.saveBookmark(bm);
    state.bookmarks = await database.getBookmarks(state.documentId);
    this.syncBookmarkButtonUI();
    this.renderBookmarksList();
    eventBus.emit('bookmarks:updated', state.bookmarks);
    eventBus.emit('toast', `Bookmarked ${unit} ${pageNum}`);
  }

  async removeBookmarkById(id) {
    const state = stateManager.getState();
    if (!id) return;
    await database.deleteBookmark(id);
    state.bookmarks = state.documentId ? await database.getBookmarks(state.documentId) : [];
    this.syncBookmarkButtonUI();
    this.renderBookmarksList();
    eventBus.emit('bookmarks:updated', state.bookmarks);
    eventBus.emit('toast', 'Removed bookmark');
  }

  syncBookmarkButtonUI() {
    const state = stateManager.getState();
    const isBookmarked = (state.bookmarks || []).some((b) => Number(b.pageNum) === Number(state.currentPage));
    if (this.els.quickBookmarkPageBtn) {
      this.els.quickBookmarkPageBtn.setAttribute('aria-pressed', isBookmarked ? 'true' : 'false');
      this.els.quickBookmarkPageBtn.classList.toggle('text-amber-300', isBookmarked);
      this.els.quickBookmarkPageBtn.classList.toggle('bg-amber-500/15', isBookmarked);
      this.els.quickBookmarkPageBtn.classList.toggle('border-amber-400/40', isBookmarked);
    }
    if (this.els.drawerToggleBookmarkBtn) {
      this.els.drawerToggleBookmarkBtn.textContent = isBookmarked
        ? `★ Remove Bookmark (Page ${state.currentPage})`
        : `+ Bookmark Current Page (${state.currentPage})`;
    }
  }

  renderBookmarksList() {
    if (!this.els.drawerBookmarksList) return;
    const state = stateManager.getState();
    const list = [...(state.bookmarks || [])].sort((a, b) => (a.pageNum || 1) - (b.pageNum || 1));
    if (list.length === 0) {
      this.els.drawerBookmarksList.innerHTML = `<p class="text-xs text-zinc-500 py-6 text-center">No bookmarks saved for this book yet.</p>`;
      return;
    }
    const unit = state.activeFormat === 'EPUB' ? 'Chapter' : 'Page';
    this.els.drawerBookmarksList.innerHTML = list
      .map(
        (b) => `
          <div class="p-3 rounded-xl bg-white/[0.03] border border-white/10 flex items-start justify-between gap-2">
            <button type="button" data-jump-page="${b.pageNum}" class="flex-1 text-left min-w-0">
              <div class="text-xs font-semibold text-amber-300">${unit} ${b.pageNum}</div>
              <p class="text-[11px] text-zinc-400 line-clamp-2 mt-0.5">${escapeHtml(b.label || '')}</p>
            </button>
            <button type="button" data-del-bookmark="${escapeHtml(b.id)}" title="Delete bookmark" class="px-2 py-1 rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 text-xs">×</button>
          </div>
        `
      )
      .join('');
  }

  // =========================================================================
  // 5. Multi-Color Highlights & Personal Notes + Notebook Drawer
  // =========================================================================
  setComposerColor(colorId) {
    this.selectedHighlightColor = HIGHLIGHT_COLORS[colorId] ? colorId : 'emerald';
    this.els.hlColorPicker?.querySelectorAll('[data-hl-color]').forEach((btn) => {
      const active = btn.dataset.hlColor === this.selectedHighlightColor;
      btn.classList.toggle('ring-2', active);
      btn.classList.toggle('ring-white', active);
      btn.classList.toggle('scale-110', active);
    });
  }

  _getSelectedOrCurrentQuote() {
    const selText = typeof window !== 'undefined' ? sanitizeExtractedText(window.getSelection()?.toString() || '') : '';
    if (selText.length >= 2) return selText;
    const curLookup = stateManager.getState().currentLookup;
    if (curLookup?.english) return curLookup.english;
    return '';
  }

  openHighlightComposer() {
    if (!this._hasActiveBook()) {
      eventBus.emit('toast', 'Open a PDF or EPUB book first to save highlights & notes');
      return;
    }
    const quote = this._getSelectedOrCurrentQuote();
    if (this.els.hlQuoteInput) this.els.hlQuoteInput.value = quote;
    if (this.els.hlNoteInput) this.els.hlNoteInput.value = '';
    this.setComposerColor(this.selectedHighlightColor);
    this.els.highlightComposerModal?.classList.remove('hidden');
    setTimeout(() => (quote ? this.els.hlNoteInput : this.els.hlQuoteInput)?.focus(), 40);
  }

  async quickSaveSelectionHighlight(colorId = 'emerald') {
    const state = stateManager.getState();
    if (!this._hasActiveBook() || !state.documentId) return;
    const quote = this._getSelectedOrCurrentQuote();
    if (!quote) {
      eventBus.emit('toast', 'Select text first to highlight');
      return;
    }
    const color = HIGHLIGHT_COLORS[colorId] ? colorId : 'emerald';
    const hl = {
      id: `hl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      documentId: state.documentId,
      fileName: state.pdfName,
      pageNum: state.currentPage || 1,
      text: quote,
      bangla: state.currentLookup?.english === quote ? state.currentLookup?.bangla || '' : '',
      color,
      note: '',
      createdAt: new Date().toISOString()
    };
    await database.saveHighlight(hl);
    state.highlights = await database.getHighlights(state.documentId);
    this.updateNotebookCount();
    this.renderNotebookList();
    eventBus.emit('highlights:updated', state.highlights);
    eventBus.emit('toast', `Saved ${HIGHLIGHT_COLORS[color].label} highlight on Page ${hl.pageNum}`);
  }

  async saveComposerHighlightAndNote() {
    const state = stateManager.getState();
    if (!this._hasActiveBook() || !state.documentId) return;
    const quote = sanitizeExtractedText(this.els.hlQuoteInput?.value || '');
    const noteText = String(this.els.hlNoteInput?.value || '').trim();
    if (!quote && !noteText) {
      eventBus.emit('toast', 'Enter a highlighted passage or a personal note');
      return;
    }

    const nowIso = new Date().toISOString();
    if (quote) {
      const hl = {
        id: `hl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        documentId: state.documentId,
        fileName: state.pdfName,
        pageNum: state.currentPage || 1,
        text: quote,
        bangla: state.currentLookup?.english === quote ? state.currentLookup?.bangla || '' : '',
        color: this.selectedHighlightColor,
        note: noteText,
        createdAt: nowIso
      };
      await database.saveHighlight(hl);
      state.highlights = await database.getHighlights(state.documentId);
    }

    if (noteText) {
      const noteRec = {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        documentId: state.documentId,
        fileName: state.pdfName,
        pageNum: state.currentPage || 1,
        quote,
        content: noteText,
        color: this.selectedHighlightColor,
        createdAt: nowIso
      };
      await database.saveNote(noteRec);
      state.notes = await database.getNotes(state.documentId);
    }

    this.els.highlightComposerModal?.classList.add('hidden');
    this.updateNotebookCount();
    this.renderNotebookList();
    eventBus.emit('highlights:updated', state.highlights);
    eventBus.emit('toast', 'Saved to Book Notebook');
  }

  async deleteHighlightById(id) {
    const state = stateManager.getState();
    await database.deleteHighlight(id);
    state.highlights = state.documentId ? await database.getHighlights(state.documentId) : [];
    this.updateNotebookCount();
    this.renderNotebookList();
    eventBus.emit('highlights:updated', state.highlights);
  }

  async deleteNoteById(id) {
    const state = stateManager.getState();
    await database.deleteNote(id);
    state.notes = state.documentId ? await database.getNotes(state.documentId) : [];
    this.updateNotebookCount();
    this.renderNotebookList();
  }

  updateNotebookCount() {
    const state = stateManager.getState();
    const standaloneNotes = (state.notes || []).filter((n) => !n.quote);
    const total = (state.highlights || []).length + standaloneNotes.length;
    if (this.els.notebookCountBadge) {
      this.els.notebookCountBadge.textContent = String(total);
    }
  }

  openNotebookDrawer() {
    this.els.notebookDrawer?.classList.remove('hidden');
    this.els.notebookDrawer?.classList.add('flex');
    this.renderNotebookList();
  }

  closeNotebookDrawer() {
    this.els.notebookDrawer?.classList.add('hidden');
    this.els.notebookDrawer?.classList.remove('flex');
  }

  getCombinedNotebookEntries() {
    const state = stateManager.getState();
    const highlights = (state.highlights || []).map((h) => ({
      kind: 'highlight',
      id: h.id,
      pageNum: h.pageNum || 1,
      color: h.color || 'emerald',
      text: h.text || '',
      bangla: h.bangla || '',
      note: h.note || '',
      createdAt: h.createdAt || ''
    }));
    const standaloneNotes = (state.notes || [])
      .filter((n) => !n.quote)
      .map((n) => ({
        kind: 'note',
        id: n.id,
        pageNum: n.pageNum || 1,
        color: n.color || 'amber',
        text: '',
        bangla: '',
        note: n.content || '',
        createdAt: n.createdAt || ''
      }));
    return [...highlights, ...standaloneNotes].sort(
      (a, b) => a.pageNum - b.pageNum || String(b.createdAt).localeCompare(String(a.createdAt))
    );
  }

  renderNotebookList() {
    if (!this.els.notebookItemsList) return;
    if (this.els.notebookFilterBar) {
      const filters = [
        { id: 'all', label: 'All' },
        { id: 'emerald', label: '🟢 Emerald' },
        { id: 'amber', label: '🟡 Amber' },
        { id: 'sky', label: '🔵 Sky' },
        { id: 'rose', label: '🌹 Rose' },
        { id: 'notes', label: '📝 With Notes' }
      ];
      this.els.notebookFilterBar.innerHTML = filters
        .map((f) => {
          const active = this.notebookColorFilter === f.id;
          return `<button type="button" data-nb-filter="${f.id}" class="px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap border transition ${
            active
              ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200 font-semibold'
              : 'bg-white/[0.03] border-white/10 text-zinc-400 hover:text-zinc-200'
          }">${f.label}</button>`;
        })
        .join('');
    }

    const q = this.notebookQuery.trim().toLowerCase();
    const entries = this.getCombinedNotebookEntries().filter((it) => {
      if (this.notebookColorFilter === 'notes' && !it.note) return false;
      if (
        this.notebookColorFilter !== 'all' &&
        this.notebookColorFilter !== 'notes' &&
        it.color !== this.notebookColorFilter
      ) {
        return false;
      }
      if (q) {
        const hay = `${it.text} ${it.bangla} ${it.note}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (entries.length === 0) {
      this.els.notebookItemsList.innerHTML = `<p class="text-xs text-zinc-500 py-8 text-center">No highlights or personal notes match this filter yet.</p>`;
      return;
    }

    const unit = stateManager.getState().activeFormat === 'EPUB' ? 'Chapter' : 'Page';
    this.els.notebookItemsList.innerHTML = entries
      .map((it) => {
        const col = HIGHLIGHT_COLORS[it.color] || HIGHLIGHT_COLORS.emerald;
        const delAttr =
          it.kind === 'highlight'
            ? `data-del-hl="${escapeHtml(it.id)}"`
            : `data-del-note="${escapeHtml(it.id)}"`;
        return `
          <div class="p-3.5 rounded-xl bg-white/[0.03] border border-white/10 border-l-4 ${col.borderCls} space-y-2 select-text">
            <div class="flex items-center justify-between gap-2 select-none">
              <button type="button" data-nb-jump="${it.pageNum}" class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300 hover:underline">
                <span>${unit} ${it.pageNum}</span>
                <span class="px-1.5 py-0.5 rounded border text-[9px] ${col.badgeCls}">${col.label}</span>
              </button>
              <button type="button" ${delAttr} title="Delete" class="px-1.5 py-0.5 rounded hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 text-xs">×</button>
            </div>
            ${it.text ? `<p class="font-reading text-xs text-zinc-100 leading-relaxed">"${escapeHtml(it.text)}"</p>` : ''}
            ${it.bangla ? `<p class="font-bn-book text-xs text-emerald-200 leading-relaxed">${escapeHtml(it.bangla)}</p>` : ''}
            ${it.note ? `<div class="p-2 rounded-lg bg-[#0B0F14] border border-white/10 text-[11px] text-amber-200/95">📝 ${escapeHtml(it.note)}</div>` : ''}
          </div>
        `;
      })
      .join('');
  }

  copyNotebookMarkdown() {
    const state = stateManager.getState();
    const entries = this.getCombinedNotebookEntries();
    if (entries.length === 0) {
      eventBus.emit('toast', 'Notebook is empty');
      return;
    }
    const lines = [
      `# ${state.pdfName || 'Book'} — Highlights & Notes (BoiPoka Studio v13)`,
      ''
    ];
    for (const it of entries) {
      lines.push(`## Page ${it.pageNum} (${(HIGHLIGHT_COLORS[it.color] || HIGHLIGHT_COLORS.emerald).label})`);
      if (it.text) lines.push(`> ${it.text}`);
      if (it.bangla) lines.push(`\n**বাংলা:** ${it.bangla}`);
      if (it.note) lines.push(`\n- **Note:** ${it.note}`);
      lines.push('');
    }
    copyTextToClipboard(lines.join('\n'));
    eventBus.emit('toast', `Copied ${entries.length} notebook items as Markdown`);
  }
}

export const readerToolsUI = new ReaderToolsUI();
