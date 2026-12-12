/**
 * BoiPoka Studio v13 — PDF Reader Viewport, Navigation, Pinch-Zoom & Selection UI
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { ocrManager } from '../ocr/ocrManager.js';
import { epubReader, generateSampleEpubBuffer, isEpubFile } from '../epub/epubReader.js';
import { pageManager } from '../pdf/pageManager.js';
import { generateSampleLiteraryPdf, pdfManager } from '../pdf/pdfManager.js';
import { pdfRenderer } from '../pdf/pdfRenderer.js';
import { getCleanSelectionText, selectionManager } from '../pdf/selectionManager.js';
import { textExtractor } from '../pdf/textExtractor.js';
import { translationManager } from '../translation/translationManager.js';
import { perfMonitor } from '../utils/performance.js';

export class ReaderUI {
  init({ onHideTooltip }) {
    this.onHideTooltip = onHideTooltip;
    this.pinchState = { active: false, startDist: 0, startScale: 1, currentRatio: 1, rafId: null };
    this.tapGesture = { startX: 0, startY: 0, startTime: 0, moved: false, multiTouch: false };
    this.mouseTapState = { startX: 0, startY: 0, startTime: 0, active: false };
    this.lastTouchEndTs = 0;
    this.pendingMouseClickTimer = null;
    this.scrollFpsMonitor = { active: false, rafId: null, stopTimer: null, lastTs: 0, frames: 0, startTs: 0 };
    this.lastViewportWidth = window.innerWidth;
    this.lastContainerWidth = 0;
    this.resizeFitTimer = null;
    this.viewportResizeObserver = null;

    this.els = {
      docTitleLabel: document.getElementById('docTitleLabel'),
      pdfFileInput: document.getElementById('pdfFileInput'),
      emptyFileInput: document.getElementById('emptyFileInput'),
      headerSampleBtn: document.getElementById('headerSampleBtn'),
      loadSampleBtn: document.getElementById('loadSampleBtn'),
      pdfSubToolbar: document.getElementById('pdfSubToolbar'),
      readingProgressTrack: document.getElementById('readingProgressTrack'),
      readingProgressBar: document.getElementById('readingProgressBar'),
      prevPageBtn: document.getElementById('prevPageBtn'),
      nextPageBtn: document.getElementById('nextPageBtn'),
      pageNumberInput: document.getElementById('pageNumberInput'),
      totalPagesLabel: document.getElementById('totalPagesLabel'),
      zoomOutBtn: document.getElementById('zoomOutBtn'),
      zoomInBtn: document.getElementById('zoomInBtn'),
      zoomLevelLabel: document.getElementById('zoomLevelLabel'),
      fitWidthBtn: document.getElementById('fitWidthBtn'),
      mobileZoomPillBtn: document.getElementById('mobileZoomPillBtn'),
      mobileZoomPillLabel: document.getElementById('mobileZoomPillLabel'),
      mobileZoomPopover: document.getElementById('mobileZoomPopover'),
      mobileZoomOutBtn: document.getElementById('mobileZoomOutBtn'),
      mobileZoomInBtn: document.getElementById('mobileZoomInBtn'),
      mobileZoomPopoverPct: document.getElementById('mobileZoomPopoverPct'),
      mobileFitWidthBtn: document.getElementById('mobileFitWidthBtn'),
      tapWordModeBtn: document.getElementById('tapWordModeBtn'),
      subOcrPageBtn: document.getElementById('subOcrPageBtn'),
      collapseCapsuleBtn: document.getElementById('collapseCapsuleBtn'),
      restoreCapsuleBtn: document.getElementById('restoreCapsuleBtn'),
      toggleAutoHideToolbarBtn: document.getElementById('toggleAutoHideToolbarBtn'),
      autoHideToolbarBadge: document.getElementById('autoHideToolbarBadge'),
      readerViewport: document.getElementById('readerViewport'),
      dragOverlay: document.getElementById('dragOverlay'),
      emptyStateContainer: document.getElementById('emptyStateContainer'),
      epubReaderContainer: document.getElementById('epubReaderContainer'),
      pdfPagesContainer: document.getElementById('pdfPagesContainer'),
      menuSampleEpubBtn: document.getElementById('menuSampleEpubBtn'),
      mobileTranslatePill: document.getElementById('mobileTranslatePill'),
      mobileTranslatePillText: document.getElementById('mobileTranslatePillText')
    };

    pdfRenderer.bindElements({
      containerEl: this.els.pdfPagesContainer,
      viewportEl: this.els.readerViewport
    });
    epubReader.bindElements({
      containerEl: this.els.epubReaderContainer,
      viewportEl: this.els.readerViewport
    });
    selectionManager.bindContainer(this.els.pdfPagesContainer);

    ocrManager.configureHandlers({
      extractNativePageTextFn: (p, opts) => {
        const s = stateManager.getState();
        return textExtractor.extractPage(s.pdfDoc, s.documentId || s.pdfName, p, opts);
      },
      attachOverlayFn: (p, text) => pdfRenderer.attachOcrOverlay(p, text)
    });

    this._bindEvents();
    this.applyTapWordModeUI();
  }

  _bindEvents() {
    const onFile = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (isEpubFile(file)) {
        epubReader.loadFromFile(file);
      } else {
        pdfManager.loadFromFile(file);
      }
      e.target.value = '';
    };
    this.els.pdfFileInput?.addEventListener('change', onFile);
    this.els.emptyFileInput?.addEventListener('change', onFile);

    const loadSample = () => {
      const buffer = generateSampleLiteraryPdf();
      pdfManager.loadFromArrayBuffer(buffer, 'BoiPoka_Literary_Sample_Book.pdf');
    };
    this.els.headerSampleBtn?.addEventListener('click', loadSample);
    this.els.loadSampleBtn?.addEventListener('click', loadSample);
    this.els.menuSampleEpubBtn?.addEventListener('click', async () => {
      const buf = await generateSampleEpubBuffer();
      await epubReader.loadFromArrayBuffer(buf, 'Echoes_of_the_Meghna_Sample.epub');
    });

    // Drag & Drop
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth += 1;
      this.els.dragOverlay?.classList.remove('hidden');
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) this.els.dragOverlay?.classList.add('hidden');
    });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      this.els.dragOverlay?.classList.add('hidden');
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        if (isEpubFile(file)) {
          epubReader.loadFromFile(file);
        } else {
          pdfManager.loadFromFile(file);
        }
      }
    });

    // Navigation & Zoom
    this.els.prevPageBtn?.addEventListener('click', () => pageManager.scrollToPage(stateManager.getState().currentPage - 1));
    this.els.nextPageBtn?.addEventListener('click', () => pageManager.scrollToPage(stateManager.getState().currentPage + 1));
    this.els.pageNumberInput?.addEventListener('change', () => {
      const val = parseInt(this.els.pageNumberInput.value, 10) || 1;
      pageManager.scrollToPage(val);
    });
    this.els.pageNumberInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const val = parseInt(this.els.pageNumberInput.value, 10) || 1;
        pageManager.scrollToPage(val);
        this.els.pageNumberInput.blur();
      }
    });
    this.els.collapseCapsuleBtn?.addEventListener('click', () => {
      this.setCapsuleCollapsed(true);
    });
    this.els.restoreCapsuleBtn?.addEventListener('click', () => {
      this.setCapsuleCollapsed(false);
    });
    this.autoHideEnabled = false;
    this.lastScrollTop = 0;
    this.els.toggleAutoHideToolbarBtn?.addEventListener('click', () => {
      this.autoHideEnabled = !this.autoHideEnabled;
      this.els.toggleAutoHideToolbarBtn?.setAttribute('aria-checked', this.autoHideEnabled ? 'true' : 'false');
      if (this.els.autoHideToolbarBadge) {
        this.els.autoHideToolbarBadge.textContent = this.autoHideEnabled ? 'AUTO' : 'LOCK';
        this.els.autoHideToolbarBadge.className = this.autoHideEnabled
          ? 'px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-mono'
          : 'px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 text-[10px] font-mono';
      }
      if (!this.autoHideEnabled) this.els.pdfSubToolbar?.classList.remove('capsule-autohidden');
      eventBus.emit('toast', this.autoHideEnabled ? 'Toolbar auto-hide on rapid scroll ON' : 'Toolbar locked visible');
    });
    this.els.zoomOutBtn?.addEventListener('click', () => pageManager.setZoom(stateManager.getState().scale - 0.15));
    this.els.zoomInBtn?.addEventListener('click', () => pageManager.setZoom(stateManager.getState().scale + 0.15));
    this.els.fitWidthBtn?.addEventListener('click', () => pageManager.fitToWidth());
    this.els.mobileZoomOutBtn?.addEventListener('click', () => pageManager.setZoom(stateManager.getState().scale - 0.15));
    this.els.mobileZoomInBtn?.addEventListener('click', () => pageManager.setZoom(stateManager.getState().scale + 0.15));
    this.els.mobileFitWidthBtn?.addEventListener('click', () => {
      pageManager.fitToWidth();
      this.els.mobileZoomPopover?.classList.add('hidden');
      this.els.mobileZoomPillBtn?.setAttribute('aria-expanded', 'false');
    });
    this.els.mobileZoomPillBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = this.els.mobileZoomPopover;
      const btn = this.els.mobileZoomPillBtn;
      if (!pop || !btn) return;
      const willOpen = pop.classList.contains('hidden');
      pop.classList.toggle('hidden', !willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (willOpen && typeof window !== 'undefined') {
        const r = btn.getBoundingClientRect();
        const pw = pop.offsetWidth || 190;
        const left = Math.max(8, Math.min(window.innerWidth - pw - 8, r.left + r.width / 2 - pw / 2));
        pop.style.left = `${Math.round(left)}px`;
        pop.style.bottom = `${Math.max(66, Math.round(window.innerHeight - r.top + 8))}px`;
      }
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('click', (e) => {
        if (!this.els.mobileZoomPopover?.contains(e.target) && !this.els.mobileZoomPillBtn?.contains(e.target)) {
          this.els.mobileZoomPopover?.classList.add('hidden');
          this.els.mobileZoomPillBtn?.setAttribute('aria-expanded', 'false');
        }
      });
    }

    this.els.tapWordModeBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      state.tapWordMode = !state.tapWordMode;
      if (!state.tapWordMode && selectionManager.hasActiveTapHighlight) {
        selectionManager.clearHighlightOverlay();
      }
      this.applyTapWordModeUI();
      eventBus.emit('toast', state.tapWordMode ? 'Tap Word ON — tap or click any word to translate' : 'Tap Word OFF');
    });

    this.els.subOcrPageBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      ocrManager.enqueue(state.currentPage, { includeNeighbors: true });
    });

    // Scroll FPS + scroll page-sync + Auto-hide capsule option + Ctrl Wheel Zoom
    this.scrollSyncTimer = null;
    const scheduleScrollSync = () => {
      clearTimeout(this.scrollSyncTimer);
      this.scrollSyncTimer = setTimeout(() => {
        if (stateManager.getState().pdfDoc) {
          pdfRenderer.syncVisiblePageFromScroll();
        }
      }, 90);
    };
    this.els.readerViewport?.addEventListener(
      'scroll',
      () => {
        this._trackScrollFps();
        scheduleScrollSync();
        if (this.autoHideEnabled && this.els.pdfSubToolbar && !this.els.pdfSubToolbar.classList.contains('capsule-collapsed')) {
          const cur = this.els.readerViewport.scrollTop;
          const delta = cur - this.lastScrollTop;
          if (delta > 28 && cur > 120) {
            this.els.pdfSubToolbar.classList.add('capsule-autohidden');
          } else if (delta < -10 || cur <= 40) {
            this.els.pdfSubToolbar.classList.remove('capsule-autohidden');
          }
          this.lastScrollTop = cur;
        }
      },
      { passive: true }
    );
    this.els.readerViewport?.addEventListener(
      'scrollend',
      () => {
        if (stateManager.getState().pdfDoc) {
          pdfRenderer.syncVisiblePageFromScroll();
        }
      },
      { passive: true }
    );
    this.els.readerViewport?.addEventListener('mousemove', (e) => {
      if (this.autoHideEnabled && window.innerHeight - e.clientY <= 84) {
        this.els.pdfSubToolbar?.classList.remove('capsule-autohidden');
      }
    });
    this.els.readerViewport?.addEventListener('click', () => {
      if (this.autoHideEnabled) this.els.pdfSubToolbar?.classList.remove('capsule-autohidden');
    });
    this.els.readerViewport?.addEventListener(
      'wheel',
      (e) => {
        const state = stateManager.getState();
        if (!state.pdfDoc || !(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        pageManager.setZoom(state.scale + (e.deltaY < 0 ? 0.12 : -0.12));
      },
      { passive: false }
    );

    // Pinch-to-Zoom & 1-Tap Lookup
    const getTouchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    this.els.readerViewport?.addEventListener(
      'touchstart',
      (e) => {
        const state = stateManager.getState();
        if (!state.pdfDoc) return;
        if (e.touches.length === 2) {
          this.tapGesture.multiTouch = true;
          this.pinchState.active = true;
          this.pinchState.startDist = getTouchDist(e.touches[0], e.touches[1]) || 1;
          this.pinchState.startScale = state.scale;
          this.pinchState.currentRatio = 1;
          this.onHideTooltip?.();
          this.hideMobilePill();
        } else if (e.touches.length === 1) {
          const t = e.touches[0];
          this.tapGesture = { startX: t.clientX, startY: t.clientY, startTime: Date.now(), moved: false, multiTouch: false };
        }
      },
      { passive: true }
    );

    this.els.readerViewport?.addEventListener(
      'touchmove',
      (e) => {
        if (this.pinchState.active && e.touches.length === 2) {
          e.preventDefault();
          const dist = getTouchDist(e.touches[0], e.touches[1]);
          this.pinchState.currentRatio = Math.max(0.45, Math.min(2.5, dist / this.pinchState.startDist));
          if (!this.pinchState.rafId) {
            this.pinchState.rafId = requestAnimationFrame(() => {
              this.pinchState.rafId = null;
              if (!this.pinchState.active) return;
              const preview = Math.max(0.35, Math.min(3.0, this.pinchState.startScale * this.pinchState.currentRatio));
              if (this.els.zoomLevelLabel) this.els.zoomLevelLabel.textContent = `${Math.round(preview * 100)}%`;
              if (this.els.pdfPagesContainer) this.els.pdfPagesContainer.style.transform = `scale(${this.pinchState.currentRatio})`;
            });
          }
        } else if (e.touches.length === 1 && !this.tapGesture.moved) {
          const t = e.touches[0];
          if (Math.hypot(t.clientX - this.tapGesture.startX, t.clientY - this.tapGesture.startY) > 10) {
            this.tapGesture.moved = true;
          }
        }
      },
      { passive: false }
    );

    this.els.readerViewport?.addEventListener(
      'touchend',
      (e) => {
        this.lastTouchEndTs = Date.now();
        const state = stateManager.getState();
        if (this.pinchState.active && e.touches.length < 2) {
          const finalScale = Math.max(0.35, Math.min(3.0, this.pinchState.startScale * this.pinchState.currentRatio));
          this.pinchState.active = false;
          if (this.pinchState.rafId) cancelAnimationFrame(this.pinchState.rafId);
          this.pinchState.rafId = null;
          if (this.els.pdfPagesContainer) this.els.pdfPagesContainer.style.transform = '';
          if (Math.abs(finalScale - state.scale) > 0.03) pageManager.setZoom(finalScale);
          return;
        }
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && getCleanSelectionText(sel, this.els.pdfPagesContainer).length >= 2) {
          selectionManager.handleSelection(false);
          return;
        }
        const duration = Date.now() - this.tapGesture.startTime;
        if (!this.tapGesture.moved && !this.tapGesture.multiTouch && duration < 400) {
          const t = e.changedTouches?.[0];
          if (t) {
            if (state.tapWordMode) {
              const hit = selectionManager.extractWordAtTapPoint(t.clientX, t.clientY);
              if (hit) {
                if (hit.range) selectionManager.renderHighlightForRange(hit.range, { isTap: true });
                selectionManager.recordTapLookup(hit.word, hit.rect);
                this._showTapRipple(t.clientX, t.clientY);
                translationManager.lookup(hit.word, { contextSentence: hit.contextSentence, rect: hit.rect });
                return;
              }
            }
            selectionManager.clearHighlightOverlay();
            this.onHideTooltip?.();
          }
        }
      },
      { passive: true }
    );

    // PDF.js v6 TextLayer drag-selection stabilizer (.selecting + .endOfContent)
    this._activeSelectingLayer = null;
    this.els.pdfPagesContainer?.addEventListener('pointerdown', (e) => {
      const tl = e.target?.closest?.('.textLayer');
      if (tl) {
        if (this._activeSelectingLayer && this._activeSelectingLayer !== tl) {
          this._activeSelectingLayer.classList.remove('selecting');
        }
        this._activeSelectingLayer = tl;
        tl.classList.add('selecting');
      }
    });
    const clearSelectingLayer = () => {
      if (this._activeSelectingLayer) {
        this._activeSelectingLayer.classList.remove('selecting');
        this._activeSelectingLayer = null;
      }
    };
    window.addEventListener('pointerup', clearSelectingLayer);
    window.addEventListener('pointercancel', clearSelectingLayer);
    window.addEventListener('blur', clearSelectingLayer);

    // Selection Listeners (mousedown/mouseup 1-click Tap word support, split-span dblclick expansion & selectionchange)
    this.els.readerViewport?.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || Date.now() - this.lastTouchEndTs < 500) {
        this.mouseTapState.active = false;
        return;
      }
      this.mouseTapState = {
        startX: e.clientX,
        startY: e.clientY,
        startTime: Date.now(),
        active: true
      };
    });
    this.els.readerViewport?.addEventListener('dblclick', (e) => {
      clearTimeout(this.pendingMouseClickTimer);
      if (!stateManager.getState().pdfDoc) return;
      const target = e.target;
      if (!target?.closest?.('.textLayer') && !target?.closest?.('.ocrTextOverlay')) return;
      const hit = selectionManager.extractWordAtTapPoint(e.clientX, e.clientY);
      if (hit?.range) {
        try {
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(hit.range);
          selectionManager.renderHighlightOverlay(sel);
        } catch {
          // Keep native browser selection if Range update fails
        }
      }
      selectionManager.handleSelection(false);
    });
    this.els.readerViewport?.addEventListener('mouseup', (e) => {
      if (Date.now() - this.lastTouchEndTs < 500) return;
      const state = stateManager.getState();
      if (!state.pdfDoc) return;

      const wasTapCandidate =
        this.mouseTapState.active &&
        e.button === 0 &&
        e.detail === 1 &&
        !e.shiftKey &&
        Date.now() - this.mouseTapState.startTime < 450 &&
        Math.hypot(e.clientX - this.mouseTapState.startX, e.clientY - this.mouseTapState.startY) <= 5;
      this.mouseTapState.active = false;

      if (!wasTapCandidate) {
        clearTimeout(this.pendingMouseClickTimer);
        selectionManager.renderHighlightOverlay(window.getSelection());
        selectionManager.handleSelection(false);
        return;
      }

      const clickX = e.clientX;
      const clickY = e.clientY;
      clearTimeout(this.pendingMouseClickTimer);
      this.pendingMouseClickTimer = setTimeout(() => {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) {
          selectionManager.renderHighlightOverlay(sel);
          selectionManager.handleSelection(false);
          return;
        }
        if (stateManager.getState().tapWordMode) {
          const hit = selectionManager.extractWordAtTapPoint(clickX, clickY);
          if (hit) {
            if (hit.range) selectionManager.renderHighlightForRange(hit.range, { isTap: true });
            selectionManager.recordTapLookup(hit.word, hit.rect);
            this._showTapRipple(clickX, clickY);
            translationManager.lookup(hit.word, { contextSentence: hit.contextSentence, rect: hit.rect });
            return;
          }
        }
        selectionManager.clearHighlightOverlay();
        selectionManager.handleSelection(false);
      }, 0);
    });
    this.els.readerViewport?.addEventListener('copy', (e) => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !e.clipboardData) return;
      const anchorEl = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
      if (!anchorEl || !this.els.pdfPagesContainer?.contains(anchorEl)) return;
      const clean = getCleanSelectionText(sel, this.els.pdfPagesContainer);
      if (clean) {
        e.preventDefault();
        e.clipboardData.setData('text/plain', clean);
      }
    });
    this._highlightRaf = null;
    document.addEventListener('selectionchange', () => {
      if (!stateManager.getState().pdfDoc) return;
      const sel = window.getSelection();
      if (this._highlightRaf) cancelAnimationFrame(this._highlightRaf);
      this._highlightRaf = requestAnimationFrame(() => {
        this._highlightRaf = null;
        if (stateManager.getState().pdfDoc) {
          selectionManager.renderHighlightOverlay(window.getSelection());
        }
      });

      const cleanSel = sel && !sel.isCollapsed ? getCleanSelectionText(sel, this.els.pdfPagesContainer) : '';
      if (!cleanSel || cleanSel.length < 2) {
        this.hideMobilePill();
        return;
      }
      if (window.innerWidth < 768) {
        try {
          const rect = sel.getRangeAt(0).getBoundingClientRect();
          stateManager.getState().pendingMobileSelection = {
            text: cleanSel,
            contextSentence: selectionManager.extractSurroundingContext(sel),
            rect
          };
          const preview = cleanSel.length > 18 ? `${cleanSel.slice(0, 18)}…` : cleanSel;
          this.els.mobileTranslatePillText.textContent = `Translate: "${preview}"`;
          this.els.mobileTranslatePill.classList.remove('hidden');
        } catch {
          // Ignore
        }
      }
    });

    this.els.mobileTranslatePill?.addEventListener('click', (e) => {
      e.stopPropagation();
      const pending = stateManager.getState().pendingMobileSelection;
      if (pending) {
        this.hideMobilePill();
        translationManager.lookup(pending.text, { contextSentence: pending.contextSentence, rect: pending.rect });
      }
    });

    // Auto-fit PDF pages cleanly whenever container dimensions change (window resize, rotation, sidebar toggle/resize)
    if (typeof ResizeObserver !== 'undefined' && this.els.readerViewport) {
      this.lastContainerWidth = this.els.readerViewport.clientWidth || 0;
      this.viewportResizeObserver = new ResizeObserver((entries) => {
        if (!stateManager.getState().pdfDoc) return;
        const nextWidth = entries?.[0]?.contentRect?.width ?? this.els.readerViewport?.clientWidth ?? 0;
        if (!nextWidth || Math.abs(nextWidth - this.lastContainerWidth) < 26) return;
        this.lastContainerWidth = nextWidth;
        clearTimeout(this.resizeFitTimer);
        this.resizeFitTimer = setTimeout(() => {
          if (stateManager.getState().pdfDoc) pageManager.fitToWidth();
        }, 160);
      });
      this.viewportResizeObserver.observe(this.els.readerViewport);
    }

    window.addEventListener('resize', () => {
      if (!stateManager.getState().pdfDoc) return;
      const w = window.innerWidth;
      if (Math.abs(w - this.lastViewportWidth) > 32) {
        this.lastViewportWidth = w;
        if (!this.viewportResizeObserver) {
          clearTimeout(this.resizeFitTimer);
          this.resizeFitTimer = setTimeout(() => pageManager.fitToWidth(), 180);
        }
      }
    });

    // EventBus subscriptions
    const applyLoadedToolbarUI = ({ fileName, totalPages, scale, isEpub = false }) => {
      selectionManager.clearHighlightOverlay();
      if (this.els.docTitleLabel) {
        this.els.docTitleLabel.textContent = fileName;
        this.els.docTitleLabel.title = fileName;
      }
      this.els.emptyStateContainer?.classList.add('hidden');
      this.els.pdfPagesContainer?.classList.toggle('hidden', isEpub);
      this.els.epubReaderContainer?.classList.toggle('hidden', !isEpub);
      this.lastContainerWidth = this.els.readerViewport?.clientWidth || this.lastContainerWidth;
      if (this.els.subOcrPageBtn) {
        this.els.subOcrPageBtn.disabled = isEpub;
      }
      if (!stateManager.getState().ui.zenMode) {
        this.els.pdfSubToolbar?.classList.remove('hidden');
        this.els.pdfSubToolbar?.classList.add('flex');
      }
      this.els.readingProgressTrack?.classList.remove('hidden');
      if (this.els.totalPagesLabel) this.els.totalPagesLabel.textContent = totalPages;
      if (this.els.pageNumberInput) this.els.pageNumberInput.max = totalPages;
      const pctLabel = `${Math.round(scale * 100)}%`;
      if (this.els.zoomLevelLabel) this.els.zoomLevelLabel.textContent = pctLabel;
      if (this.els.mobileZoomPillLabel) this.els.mobileZoomPillLabel.textContent = pctLabel;
      if (this.els.mobileZoomPopoverPct) this.els.mobileZoomPopoverPct.textContent = pctLabel;
    };

    eventBus.on('pdf:loaded', ({ fileName, totalPages, scale }) => {
      applyLoadedToolbarUI({ fileName, totalPages, scale, isEpub: false });
    });

    eventBus.on('epub:loaded', ({ fileName, totalPages, scale }) => {
      applyLoadedToolbarUI({ fileName, totalPages, scale, isEpub: true });
    });

    eventBus.on('epub:requestChapter', (chapterNum) => {
      pageManager.scrollToPage(chapterNum);
    });

    eventBus.on('pdf:visiblePageChanged', (pageNum) => {
      pageManager.onPageChanged(pageNum);
      ocrManager.reprioritizeQueue();
    });

    eventBus.on('page:changed', ({ pageNum, totalPages }) => {
      if (this.els.prevPageBtn) this.els.prevPageBtn.disabled = pageNum <= 1;
      if (this.els.nextPageBtn) this.els.nextPageBtn.disabled = pageNum >= totalPages;
      if (this.els.pageNumberInput) this.els.pageNumberInput.value = pageNum;
      if (this.els.readingProgressBar && totalPages > 0) {
        const pct = Math.min(100, Math.max(0, (pageNum / totalPages) * 100));
        requestAnimationFrame(() => {
          this.els.readingProgressBar.style.width = `${pct.toFixed(2)}%`;
        });
      }
    });

    eventBus.on('zoom:changed', (scale) => {
      selectionManager.clearHighlightOverlay();
      const pctLabel = `${Math.round(scale * 100)}%`;
      if (this.els.zoomLevelLabel) this.els.zoomLevelLabel.textContent = pctLabel;
      if (this.els.mobileZoomPillLabel) this.els.mobileZoomPillLabel.textContent = pctLabel;
      if (this.els.mobileZoomPopoverPct) this.els.mobileZoomPopoverPct.textContent = pctLabel;
    });

    eventBus.on('selection:text', ({ text, contextSentence, rect }) => {
      this.hideMobilePill();
      translationManager.lookup(text, { contextSentence, rect });
    });

    eventBus.on('selection:cleared', () => {
      this.hideMobilePill();
      selectionManager.clearHighlightOverlay();
      this.onHideTooltip?.({ emitCleared: false });
    });
    eventBus.on('ocr:status', ({ visible, paused }) => {
      this.applyOcrButtonActiveState(Boolean(visible && !paused));
    });
  }

  setCapsuleCollapsed(collapsed) {
    if (!this.els.pdfSubToolbar || !this.els.restoreCapsuleBtn) return;
    this.els.pdfSubToolbar.classList.toggle('capsule-collapsed', collapsed);
    this.els.pdfSubToolbar.classList.remove('capsule-autohidden');
    this.els.restoreCapsuleBtn.classList.toggle('hidden', !collapsed);
  }

  applyOcrButtonActiveState(running) {
    const btn = this.els.subOcrPageBtn;
    if (!btn) return;
    btn.setAttribute('aria-pressed', running ? 'true' : 'false');
    btn.className = running
      ? 'inline-flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2.5 py-1 rounded-full bg-violet-500/25 text-violet-100 border border-violet-400/55 shadow-[0_0_10px_rgba(139,92,246,0.35)] text-[10px] sm:text-[11px] font-semibold transition whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed'
      : 'inline-flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-violet-300 text-[10px] sm:text-[11px] font-medium transition whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed';
  }

  hideMobilePill() {
    stateManager.getState().pendingMobileSelection = null;
    this.els.mobileTranslatePill?.classList.add('hidden');
  }

  applyTapWordModeUI() {
    const active = stateManager.getState().tapWordMode;
    if (!this.els.tapWordModeBtn) return;
    this.els.tapWordModeBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    this.els.tapWordModeBtn.className = active
      ? 'inline-flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2.5 py-1 rounded-full bg-[#10B981] hover:bg-emerald-400 text-zinc-950 text-[10px] sm:text-[11px] font-semibold shadow-[0_0_12px_rgba(16,185,129,0.45)] transition whitespace-nowrap'
      : 'inline-flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-400 hover:text-zinc-200 text-[10px] sm:text-[11px] font-medium transition whitespace-nowrap';
  }

  _showTapRipple(x, y) {
    if (stateManager.getState().deviceProfile.reducedMotion) return;
    const el = document.createElement('div');
    el.className = 'word-tap-indicator';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 450);
  }

  _trackScrollFps() {
    const m = this.scrollFpsMonitor;
    clearTimeout(m.stopTimer);
    m.stopTimer = setTimeout(() => {
      if (m.active && m.frames > 2) {
        const elapsedSec = Math.max(0.05, (performance.now() - m.startTs) / 1000);
        perfMonitor.metrics.scrollFps = Math.min(120, Math.round(m.frames / elapsedSec));
        perfMonitor.metrics.scrollSamples += 1;
      }
      m.active = false;
      if (m.rafId) cancelAnimationFrame(m.rafId);
      m.rafId = null;
    }, 180);

    if (m.active) return;
    m.active = true;
    m.frames = 0;
    m.startTs = performance.now();
    m.lastTs = m.startTs;

    const step = (now) => {
      if (!m.active) return;
      if (now - m.lastTs > 34) perfMonitor.metrics.scrollDroppedFrames += 1;
      m.lastTs = now;
      m.frames += 1;
      m.rafId = requestAnimationFrame(step);
    };
    m.rafId = requestAnimationFrame(step);
  }
}

export const readerUI = new ReaderUI();
