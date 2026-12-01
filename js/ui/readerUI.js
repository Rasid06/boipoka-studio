/**
 * BoiPoka Studio v7 — PDF Reader Viewport, Navigation, Pinch-Zoom & Selection UI
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { ocrManager } from '../ocr/ocrManager.js';
import { pageManager } from '../pdf/pageManager.js';
import { generateSampleLiteraryPdf, pdfManager } from '../pdf/pdfManager.js';
import { pdfRenderer } from '../pdf/pdfRenderer.js';
import { selectionManager } from '../pdf/selectionManager.js';
import { textExtractor } from '../pdf/textExtractor.js';
import { translationManager } from '../translation/translationManager.js';
import { perfMonitor } from '../utils/performance.js';

export class ReaderUI {
  init({ onHideTooltip }) {
    this.onHideTooltip = onHideTooltip;
    this.pinchState = { active: false, startDist: 0, startScale: 1, currentRatio: 1, rafId: null };
    this.tapGesture = { startX: 0, startY: 0, startTime: 0, moved: false, multiTouch: false };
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
      tapWordModeBtn: document.getElementById('tapWordModeBtn'),
      subOcrPageBtn: document.getElementById('subOcrPageBtn'),
      readerViewport: document.getElementById('readerViewport'),
      dragOverlay: document.getElementById('dragOverlay'),
      emptyStateContainer: document.getElementById('emptyStateContainer'),
      pdfPagesContainer: document.getElementById('pdfPagesContainer'),
      mobileTranslatePill: document.getElementById('mobileTranslatePill'),
      mobileTranslatePillText: document.getElementById('mobileTranslatePillText')
    };

    pdfRenderer.bindElements({
      containerEl: this.els.pdfPagesContainer,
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
      pdfManager.loadFromFile(file);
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
        pdfManager.loadFromFile(file);
      }
    });

    // Navigation & Zoom
    this.els.prevPageBtn?.addEventListener('click', () => pageManager.scrollToPage(stateManager.getState().currentPage - 1));
    this.els.nextPageBtn?.addEventListener('click', () => pageManager.scrollToPage(stateManager.getState().currentPage + 1));
    this.els.pageNumberInput?.addEventListener('change', () => {
      const val = parseInt(this.els.pageNumberInput.value, 10) || 1;
      pageManager.scrollToPage(val);
    });
    this.els.zoomOutBtn?.addEventListener('click', () => pageManager.setZoom(stateManager.getState().scale - 0.15));
    this.els.zoomInBtn?.addEventListener('click', () => pageManager.setZoom(stateManager.getState().scale + 0.15));
    this.els.fitWidthBtn?.addEventListener('click', () => pageManager.fitToWidth());

    this.els.tapWordModeBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      state.tapWordMode = !state.tapWordMode;
      this.applyTapWordModeUI();
      eventBus.emit('toast', state.tapWordMode ? 'Tap Word ON — tap any word to translate' : 'Tap Word OFF');
    });

    this.els.subOcrPageBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      ocrManager.enqueue(state.currentPage, { includeNeighbors: true });
    });

    // Scroll FPS + Ctrl Wheel Zoom
    this.els.readerViewport?.addEventListener('scroll', () => this._trackScrollFps(), { passive: true });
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
        if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
          selectionManager.handleSelection(false);
          return;
        }
        const duration = Date.now() - this.tapGesture.startTime;
        if (state.tapWordMode && !this.tapGesture.moved && !this.tapGesture.multiTouch && duration < 360) {
          const t = e.changedTouches?.[0];
          if (t) {
            const hit = selectionManager.extractWordAtTapPoint(t.clientX, t.clientY);
            if (hit) {
              this._showTapRipple(t.clientX, t.clientY);
              translationManager.lookup(hit.word, { contextSentence: hit.contextSentence, rect: hit.rect });
            }
          }
        }
      },
      { passive: true }
    );

    // Selection Listeners
    this.els.readerViewport?.addEventListener('mouseup', () => selectionManager.handleSelection(false));
    document.addEventListener('selectionchange', () => {
      if (!stateManager.getState().pdfDoc) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.toString().trim().length < 2) {
        this.hideMobilePill();
        return;
      }
      if (window.innerWidth < 768) {
        try {
          const rect = sel.getRangeAt(0).getBoundingClientRect();
          const txt = sel.toString().trim();
          stateManager.getState().pendingMobileSelection = {
            text: txt,
            contextSentence: selectionManager.extractSurroundingContext(sel),
            rect
          };
          const preview = txt.length > 18 ? `${txt.slice(0, 18)}…` : txt;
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
        if (!nextWidth || Math.abs(nextWidth - this.lastContainerWidth) < 14) return;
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
    eventBus.on('pdf:loaded', ({ fileName, totalPages, scale }) => {
      if (this.els.docTitleLabel) {
        this.els.docTitleLabel.textContent = fileName;
        this.els.docTitleLabel.title = fileName;
      }
      this.els.emptyStateContainer?.classList.add('hidden');
      this.els.pdfPagesContainer?.classList.remove('hidden');
      this.els.pdfSubToolbar?.classList.remove('hidden');
      this.els.pdfSubToolbar?.classList.add('flex');
      this.els.readingProgressTrack?.classList.remove('hidden');
      if (this.els.totalPagesLabel) this.els.totalPagesLabel.textContent = totalPages;
      if (this.els.pageNumberInput) this.els.pageNumberInput.max = totalPages;
      if (this.els.zoomLevelLabel) this.els.zoomLevelLabel.textContent = `${Math.round(scale * 100)}%`;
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
        const ratio = Math.min(1, Math.max(0, pageNum / totalPages));
        requestAnimationFrame(() => {
          this.els.readingProgressBar.style.transform = `scaleX(${ratio})`;
        });
      }
    });

    eventBus.on('zoom:changed', (scale) => {
      if (this.els.zoomLevelLabel) this.els.zoomLevelLabel.textContent = `${Math.round(scale * 100)}%`;
    });

    eventBus.on('selection:text', ({ text, contextSentence, rect }) => {
      this.hideMobilePill();
      translationManager.lookup(text, { contextSentence, rect });
    });

    eventBus.on('selection:cleared', () => this.hideMobilePill());
  }

  hideMobilePill() {
    stateManager.getState().pendingMobileSelection = null;
    this.els.mobileTranslatePill?.classList.add('hidden');
  }

  applyTapWordModeUI() {
    const active = stateManager.getState().tapWordMode;
    if (!this.els.tapWordModeBtn) return;
    this.els.tapWordModeBtn.className = active
      ? 'inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[11px] font-semibold transition whitespace-nowrap'
      : 'inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-200 text-[11px] font-medium transition whitespace-nowrap';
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
