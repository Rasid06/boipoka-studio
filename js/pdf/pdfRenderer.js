/**
 * BoiPoka Studio v7 — Prioritized Virtualized PDF Renderer with Canvas Pooling
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { getTextDirection } from '../config/languageRegistry.js';
import { detectTextLanguage } from '../language/languageDetector.js';
import { ocrCache } from '../ocr/ocrCache.js';
import { resolveOcrModel } from '../ocr/ocrCapabilityMatrix.js';
import { perfMonitor } from '../utils/performance.js';
import { reconstructTextOrder, evaluateTextUsability } from './textExtractor.js';

export class PdfRenderer {
  constructor() {
    this.containerEl = null;
    this.viewportEl = null;
    this.renderGeneration = 0;
    this.renderedPages = new Set();
    this.renderingPages = new Set();
    this.renderQueue = new Map();
    this.activeRenderCount = 0;
    this.activeRenderTasks = new Map();
    this.canvasPool = [];
    this.pageObserver = null;
    this.scrollTrackingObserver = null;
    this.programmaticLockUntil = 0;
    this.ocrOverlays = new Map(); // pageNum -> { text, dir } preserved across canvas eviction
  }

  lockVisibleTracking(ms = 450) {
    this.programmaticLockUntil = Date.now() + ms;
  }

  bindElements({ containerEl, viewportEl }) {
    this.containerEl = containerEl;
    this.viewportEl = viewportEl;
  }

  acquireCanvas() {
    return this.canvasPool.pop() || document.createElement('canvas');
  }

  releaseCanvas(canvas) {
    if (!canvas) return;
    canvas.width = 0;
    canvas.height = 0;
    canvas.style.width = '';
    canvas.style.height = '';
    const cap = stateManager.getState().deviceProfile.tier === 'low' ? 2 : 4;
    if (this.canvasPool.length < cap) {
      this.canvasPool.push(canvas);
    }
  }

  cancelAllTasks() {
    this.renderQueue.clear();
    this.activeRenderTasks.forEach((task) => {
      try {
        task.cancel();
      } catch {
        // Ignore
      }
    });
    this.activeRenderTasks.clear();
    this.renderingPages.clear();
    this.activeRenderCount = 0;
  }

  evictDistantCanvases(centerPage, radiusOverride = null) {
    const state = stateManager.getState();
    const radius = radiusOverride !== null ? radiusOverride : (state.deviceProfile.canvasWindowRadius ?? 2);
    const maxActive = state.deviceProfile.maxActiveCanvases ?? 5;
    if (!state.pdfDoc || !this.containerEl) return;

    // Cancel stale in-flight PDF.js render tasks that moved outside the buffer window
    for (const [pendingPage, task] of Array.from(this.activeRenderTasks.entries())) {
      if (Math.abs(pendingPage - centerPage) > radius + 1) {
        try {
          task.cancel();
        } catch {
          // Ignore
        }
        this.activeRenderTasks.delete(pendingPage);
        this.renderingPages.delete(pendingPage);
      }
    }

    const evictPage = (pageNum) => {
      const wrapper = this.containerEl.querySelector(`.pdf-page-wrapper[data-page-number="${pageNum}"]`);
      if (wrapper) {
        const oldCanvas = wrapper.querySelector('canvas');
        if (oldCanvas) this.releaseCanvas(oldCanvas);
        const badge = wrapper.querySelector('.pdf-page-badge');
        const overlay = wrapper.querySelector('.ocrTextOverlay');
        if (overlay && overlay.textContent) {
          this.ocrOverlays.set(pageNum, { text: overlay.textContent, dir: overlay.dir || 'ltr' });
        }
        wrapper.innerHTML = '';
        wrapper.classList.add('pdf-page-skeleton');
        if (overlay) wrapper.appendChild(overlay);
        if (badge) wrapper.appendChild(badge);
        perfMonitor.metrics.evictedCanvases += 1;
      }
      this.renderedPages.delete(pageNum);
    };

    for (const pageNum of Array.from(this.renderedPages)) {
      if (Math.abs(pageNum - centerPage) > radius) {
        evictPage(pageNum);
      }
    }

    // Hard memory cap (~5 canvases max): evict farthest pages first if buffer exceeds maxActive
    if (this.renderedPages.size > maxActive) {
      const sortedByDist = Array.from(this.renderedPages).sort(
        (a, b) => Math.abs(b - centerPage) - Math.abs(a - centerPage)
      );
      while (this.renderedPages.size > maxActive && sortedByDist.length > 0) {
        evictPage(sortedByDist.shift());
      }
    }
  }

  attachOcrOverlay(pageNum, text) {
    if (!text) return;
    const det = detectTextLanguage(text, { level: 'page' });
    const dir = getTextDirection(det.language);
    this.ocrOverlays.set(pageNum, { text, dir });

    if (!this.containerEl) return;
    const wrapper = this.containerEl.querySelector(`.pdf-page-wrapper[data-page-number="${pageNum}"]`);
    if (!wrapper) return;
    let overlay = wrapper.querySelector('.ocrTextOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 'ocrTextOverlay';
      wrapper.appendChild(overlay);
    }
    overlay.textContent = text;
    overlay.dir = dir;
  }

  enqueuePage(pageNum, wrapper, gen = this.renderGeneration) {
    const state = stateManager.getState();
    if (!state.pdfDoc || gen !== this.renderGeneration) return;
    if (this.renderedPages.has(pageNum) || this.renderingPages.has(pageNum)) return;
    this.renderQueue.set(pageNum, { wrapper, gen });
    this._processQueue();
  }

  _processQueue() {
    const state = stateManager.getState();
    const maxConcurrent = state.deviceProfile.maxConcurrentRenders;
    const radiusLimit = (state.deviceProfile.canvasWindowRadius ?? 2) + 1;
    if (!state.pdfDoc || this.activeRenderCount >= maxConcurrent || this.renderQueue.size === 0) return;

    let bestPage = null;
    let bestDist = Infinity;

    for (const [pageNum, job] of this.renderQueue.entries()) {
      if (job.gen !== this.renderGeneration || this.renderedPages.has(pageNum)) {
        this.renderQueue.delete(pageNum);
        continue;
      }
      const dist = Math.abs(pageNum - state.currentPage);
      if (dist > radiusLimit) {
        this.renderQueue.delete(pageNum);
        continue;
      }
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = pageNum;
      }
    }

    if (bestPage === null) return;
    const job = this.renderQueue.get(bestPage);
    this.renderQueue.delete(bestPage);

    this.activeRenderCount += 1;
    this._renderSinglePage(bestPage, job.wrapper, job.gen).finally(() => {
      this.activeRenderCount = Math.max(0, this.activeRenderCount - 1);
      this._processQueue();
    });

    if (this.activeRenderCount < maxConcurrent && this.renderQueue.size > 0) {
      this._processQueue();
    }
  }

  async buildSkeletons() {
    const state = stateManager.getState();
    if (!state.pdfDoc || !this.containerEl || !this.viewportEl) return;

    const gen = ++this.renderGeneration;
    this.renderedPages.clear();
    this.renderingPages.clear();
    this.renderQueue.clear();

    if (this.pageObserver) this.pageObserver.disconnect();
    if (this.scrollTrackingObserver) this.scrollTrackingObserver.disconnect();

    this.containerEl.innerHTML = '';

    const firstPage = await state.pdfDoc.getPage(1);
    if (gen !== this.renderGeneration) return;
    const defaultViewport = firstPage.getViewport({ scale: state.scale });
    if (typeof firstPage.cleanup === 'function') {
      try {
        firstPage.cleanup();
      } catch {
        // Ignore
      }
    }

    // Pre-measure per-page dimensions (up to 60 pages synchronously) to prevent mixed portrait/landscape scroll jumps
    const pageViewports = new Map();
    pageViewports.set(1, { width: Math.floor(defaultViewport.width), height: Math.floor(defaultViewport.height) });
    const premeasureCount = Math.min(state.totalPages, 60);
    for (let pageNum = 2; pageNum <= premeasureCount; pageNum++) {
      if (gen !== this.renderGeneration) return;
      try {
        const p = await state.pdfDoc.getPage(pageNum);
        const vp = p.getViewport({ scale: state.scale });
        pageViewports.set(pageNum, { width: Math.floor(vp.width), height: Math.floor(vp.height) });
        if (typeof p.cleanup === 'function') p.cleanup();
      } catch {
        // Fallback to Page 1 viewport
      }
    }

    const fragment = document.createDocumentFragment();
    for (let pageNum = 1; pageNum <= state.totalPages; pageNum++) {
      const dims = pageViewports.get(pageNum) || {
        width: Math.floor(defaultViewport.width),
        height: Math.floor(defaultViewport.height)
      };
      const wrapper = document.createElement('div');
      wrapper.className = 'pdf-page-wrapper pdf-page-skeleton';
      wrapper.dataset.pageNumber = String(pageNum);
      wrapper.style.width = `${dims.width}px`;
      wrapper.style.height = `${dims.height}px`;

      const badge = document.createElement('div');
      badge.className =
        'pdf-page-badge absolute bottom-2 right-2.5 z-10 px-2 py-0.5 rounded bg-zinc-900/75 text-zinc-200 text-[10px] font-mono pointer-events-none select-none';
      badge.textContent = `Page ${pageNum}`;
      wrapper.appendChild(badge);
      fragment.appendChild(wrapper);
    }
    this.containerEl.appendChild(fragment);

    this.pageObserver = new IntersectionObserver(
      (entries) => {
        const curPage = stateManager.getState().currentPage || 1;
        const radius = stateManager.getState().deviceProfile?.canvasWindowRadius ?? 2;
        entries.forEach((entry) => {
          const pageNum = parseInt(entry.target.dataset.pageNumber, 10);
          if (entry.isIntersecting) {
            this.enqueuePage(pageNum, entry.target, gen);
          } else {
            this.renderQueue.delete(pageNum);
            const inFlight = this.activeRenderTasks.get(pageNum);
            if (inFlight && Math.abs(pageNum - curPage) > radius + 1) {
              try {
                inFlight.cancel();
              } catch {
                // Ignore
              }
              this.activeRenderTasks.delete(pageNum);
              this.renderingPages.delete(pageNum);
            }
          }
        });
      },
      {
        root: this.viewportEl,
        rootMargin: `${state.deviceProfile.rootMarginPx || 800}px 0px`
      }
    );

    this.scrollTrackingObserver = new IntersectionObserver(
      (entries) => {
        if (Date.now() < this.programmaticLockUntil) return;
        let bestEntry = null;
        for (const entry of entries) {
          if (entry.isIntersecting && (!bestEntry || entry.intersectionRatio > bestEntry.intersectionRatio)) {
            bestEntry = entry;
          }
        }
        if (bestEntry) {
          const visiblePage = parseInt(bestEntry.target.dataset.pageNumber, 10);
          if (visiblePage && visiblePage !== stateManager.getState().currentPage) {
            eventBus.emit('pdf:visiblePageChanged', visiblePage);
          }
        }
      },
      {
        root: this.viewportEl,
        threshold: [0.3, 0.55]
      }
    );

    const wrappers = this.containerEl.querySelectorAll('.pdf-page-wrapper');
    wrappers.forEach((w) => {
      this.pageObserver.observe(w);
      this.scrollTrackingObserver.observe(w);
    });

    const startWrapper = this.containerEl.querySelector(`.pdf-page-wrapper[data-page-number="${state.currentPage}"]`);
    if (startWrapper) {
      this.enqueuePage(state.currentPage, startWrapper, gen);
    }
  }

  async _renderSinglePage(pageNum, wrapper, gen) {
    const state = stateManager.getState();
    if (!state.pdfDoc || gen !== this.renderGeneration) return;
    if (this.renderedPages.has(pageNum) || this.renderingPages.has(pageNum)) return;

    this.renderingPages.add(pageNum);
    let page = null;
    let canvas = null;

    try {
      const renderStart = performance.now();
      page = await state.pdfDoc.getPage(pageNum);
      if (gen !== this.renderGeneration) return;

      const viewport = page.getViewport({ scale: state.scale });
      const rawPixels = Math.max(1, viewport.width * viewport.height);
      const baseDpr = Math.max(
        typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
        state.deviceProfile?.maxDpr || 1.5
      );
      const zoomCompensatedDpr = state.scale < 1.2 ? Math.min(4.0, 2.2 / Math.max(0.35, state.scale)) : 1;
      let dpr = Math.min(4.0, Math.max(baseDpr, zoomCompensatedDpr));
      if (rawPixels * dpr * dpr > 6500000) {
        dpr = Math.max(1, Math.sqrt(6500000 / rawPixels));
      }

      const cssWidth = Math.round(viewport.width);
      const cssHeight = Math.round(viewport.height);
      wrapper.style.width = `${cssWidth}px`;
      wrapper.style.height = `${cssHeight}px`;

      canvas = this.acquireCanvas();
      const ctx = canvas.getContext('2d', { alpha: false });
      canvas.width = Math.max(1, Math.round(viewport.width * dpr));
      canvas.height = Math.max(1, Math.round(viewport.height * dpr));
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const renderTask = page.render({
        canvasContext: ctx,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined
      });
      this.activeRenderTasks.set(pageNum, renderTask);
      await renderTask.promise;
      this.activeRenderTasks.delete(pageNum);

      if (gen !== this.renderGeneration) {
        this.releaseCanvas(canvas);
        return;
      }

      const extractStart = performance.now();
      const textContent = await page.getTextContent();
      perfMonitor.recordTextExtract(performance.now() - extractStart);

      if (gen !== this.renderGeneration) {
        this.releaseCanvas(canvas);
        return;
      }

      const orderedText = reconstructTextOrder(textContent.items);
      const usability = evaluateTextUsability(orderedText);

      const textLayerDiv = document.createElement('div');
      textLayerDiv.className = 'textLayer';
      textLayerDiv.style.width = `${cssWidth}px`;
      textLayerDiv.style.height = `${cssHeight}px`;
      textLayerDiv.style.setProperty('--scale-factor', state.scale);

      const badge = wrapper.querySelector('.pdf-page-badge');
      wrapper.innerHTML = '';
      wrapper.classList.remove('pdf-page-skeleton');
      wrapper.appendChild(canvas);
      wrapper.appendChild(textLayerDiv);
      if (badge) wrapper.appendChild(badge);

      const pdfjs = typeof globalThis !== 'undefined' ? globalThis.pdfjsLib : null;
      if (orderedText.length > 0 && pdfjs?.renderTextLayer) {
        await pdfjs.renderTextLayer({
          textContentSource: textContent,
          container: textLayerDiv,
          viewport,
          textDivs: []
        }).promise;
      }

      if (!usability.isUsable) {
        const preservedOverlay = this.ocrOverlays.get(pageNum);
        const stateMetaText = state.ocr?.pageMetadata?.[pageNum]?.text;
        const docKey = state.documentId || state.pdfName || 'doc';
        const pref = state.ocr?.languageConfig || state.ocrLanguage || 'auto';
        const res = resolveOcrModel(pref, {
          sourceLanguage: state.sourceLanguage,
          detectedPageLanguage: state.detectedDocLanguage?.perPage?.[pageNum] || (state.detectedDocLanguage?.isMixed ? null : state.detectedDocLanguage)
        });
        let restoredText = preservedOverlay?.text || stateMetaText || '';
        if (!restoredText) {
          const cachedOcr =
            (pref === 'auto' && (await ocrCache.get(docKey, pageNum, 'auto', state.pdfName))) ||
            (res.traineddata && (await ocrCache.get(docKey, pageNum, res.traineddata, state.pdfName)));
          restoredText = cachedOcr?.text || '';
        }
        if (restoredText && gen === this.renderGeneration) {
          this.attachOcrOverlay(pageNum, restoredText);
        } else {
          eventBus.emit('pdf:scannedPageDetected', { pageNum, reason: usability.reason });
        }
      }

      this.renderedPages.add(pageNum);
      this.evictDistantCanvases(stateManager.getState().currentPage || pageNum);
      perfMonitor.recordPageRender(pageNum, performance.now() - renderStart, pageNum === state.currentPage);
    } catch (err) {
      if (canvas && !canvas.parentElement) this.releaseCanvas(canvas);
      if (err?.name !== 'RenderingCancelledException') {
        console.error(`[PdfRenderer] Error rendering page ${pageNum}:`, err);
      }
    } finally {
      if (page && typeof page.cleanup === 'function') {
        try {
          page.cleanup();
        } catch {
          // Ignore
        }
      }
      this.activeRenderTasks.delete(pageNum);
      this.renderingPages.delete(pageNum);
    }
  }

  clearOverlays() {
    this.ocrOverlays.clear();
  }

  cleanup() {
    this.cancelAllTasks();
    if (this.pageObserver) this.pageObserver.disconnect();
    if (this.scrollTrackingObserver) this.scrollTrackingObserver.disconnect();
    this.canvasPool.length = 0;
    this.renderedPages.clear();
    this.ocrOverlays.clear();
  }
}

export const pdfRenderer = new PdfRenderer();
