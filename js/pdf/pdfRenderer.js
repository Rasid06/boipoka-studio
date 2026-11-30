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
    const radius = radiusOverride !== null ? radiusOverride : state.deviceProfile.canvasWindowRadius;
    if (!state.pdfDoc || state.totalPages <= radius * 2 + 2 || !this.containerEl) return;

    for (const pageNum of Array.from(this.renderedPages)) {
      if (Math.abs(pageNum - centerPage) > radius) {
        const wrapper = this.containerEl.querySelector(`.pdf-page-wrapper[data-page-number="${pageNum}"]`);
        if (wrapper) {
          const oldCanvas = wrapper.querySelector('canvas');
          if (oldCanvas) this.releaseCanvas(oldCanvas);
          const badge = wrapper.querySelector('.pdf-page-badge');
          wrapper.innerHTML = '';
          wrapper.classList.add('pdf-page-skeleton');
          if (badge) wrapper.appendChild(badge);
          perfMonitor.metrics.evictedCanvases += 1;
        }
        this.renderedPages.delete(pageNum);
      }
    }
  }

  attachOcrOverlay(pageNum, text) {
    if (!this.containerEl || !text) return;
    const wrapper = this.containerEl.querySelector(`.pdf-page-wrapper[data-page-number="${pageNum}"]`);
    if (!wrapper) return;
    let overlay = wrapper.querySelector('.ocrTextOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 'ocrTextOverlay';
      wrapper.appendChild(overlay);
    }
    overlay.textContent = text;
    const det = detectTextLanguage(text, { level: 'page' });
    overlay.dir = getTextDirection(det.language);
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
    const radiusLimit = state.deviceProfile.canvasWindowRadius + 2;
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

    const fragment = document.createDocumentFragment();
    for (let pageNum = 1; pageNum <= state.totalPages; pageNum++) {
      const wrapper = document.createElement('div');
      wrapper.className = 'pdf-page-wrapper pdf-page-skeleton';
      wrapper.dataset.pageNumber = String(pageNum);
      wrapper.style.width = `${Math.floor(defaultViewport.width)}px`;
      wrapper.style.height = `${Math.floor(defaultViewport.height)}px`;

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
        entries.forEach((entry) => {
          const pageNum = parseInt(entry.target.dataset.pageNumber, 10);
          if (entry.isIntersecting) {
            this.enqueuePage(pageNum, entry.target, gen);
          } else {
            this.renderQueue.delete(pageNum);
          }
        });
      },
      {
        root: this.viewportEl,
        rootMargin: `${state.deviceProfile.rootMarginPx}px 0px`
      }
    );

    this.scrollTrackingObserver = new IntersectionObserver(
      (entries) => {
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
      const dpr = state.deviceProfile.maxDpr;

      wrapper.style.width = `${Math.floor(viewport.width)}px`;
      wrapper.style.height = `${Math.floor(viewport.height)}px`;

      canvas = this.acquireCanvas();
      const ctx = canvas.getContext('2d', { alpha: false });
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const renderTask = page.render({ canvasContext: ctx, viewport });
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
      textLayerDiv.style.width = `${Math.floor(viewport.width)}px`;
      textLayerDiv.style.height = `${Math.floor(viewport.height)}px`;
      textLayerDiv.style.setProperty('--scale-factor', state.scale);

      const badge = wrapper.querySelector('.pdf-page-badge');
      wrapper.innerHTML = '';
      wrapper.classList.remove('pdf-page-skeleton');
      wrapper.appendChild(canvas);
      wrapper.appendChild(textLayerDiv);
      if (badge) wrapper.appendChild(badge);

      if (orderedText.length > 0 && typeof pdfjsLib !== 'undefined') {
        await pdfjsLib.renderTextLayer({
          textContentSource: textContent,
          container: textLayerDiv,
          viewport,
          textDivs: []
        }).promise;
      }

      if (!usability.isUsable) {
        const res = resolveOcrModel(state.ocr.languageConfig || 'auto', {
          sourceLanguage: state.sourceLanguage,
          detectedPageLanguage: state.detectedDocLanguage?.perPage?.[pageNum] || state.detectedDocLanguage
        });
        const cachedOcr = res.traineddata
          ? await ocrCache.get(state.pdfName, pageNum, res.traineddata)
          : null;
        if (cachedOcr?.text && gen === this.renderGeneration) {
          this.attachOcrOverlay(pageNum, cachedOcr.text);
        } else {
          // Notify OCR / UI that this visible page has insufficient native text
          eventBus.emit('pdf:scannedPageDetected', { pageNum, reason: usability.reason });
        }
      }

      this.renderedPages.add(pageNum);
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

  cleanup() {
    this.cancelAllTasks();
    if (this.pageObserver) this.pageObserver.disconnect();
    if (this.scrollTrackingObserver) this.scrollTrackingObserver.disconnect();
    this.canvasPool.length = 0;
    this.renderedPages.clear();
  }
}

export const pdfRenderer = new PdfRenderer();
