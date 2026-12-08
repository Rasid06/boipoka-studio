/**
 * BoiPoka Studio v13 — Prioritized Virtualized PDF Renderer with Canvas Pooling
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { getTextDirection } from '../config/languageRegistry.js';
import { detectTextLanguage } from '../language/languageDetector.js';
import { ocrCache } from '../ocr/ocrCache.js';
import { resolveOcrModel } from '../ocr/ocrCapabilityMatrix.js';
import { bookStore } from '../library/bookStore.js';
import { perfMonitor } from '../utils/performance.js';
import { reconstructTextOrder, evaluateTextUsability, normalizeTextContentForSelection } from './textExtractor.js';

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

  _isWrapperNearViewport(wrapper, marginPx = 900) {
    if (!wrapper || !this.viewportEl) return false;
    const vpRect = this.viewportEl.getBoundingClientRect();
    if (!vpRect || vpRect.height <= 0) return false;
    const r = wrapper.getBoundingClientRect();
    return r.bottom >= vpRect.top - marginPx && r.top <= vpRect.bottom + marginPx;
  }

  ensureVisiblePagesRendered(centerPage = null) {
    const state = stateManager.getState();
    if (!state.pdfDoc || !this.containerEl) return;
    const cur = Math.max(1, Math.min(state.totalPages || 1, Number(centerPage ?? state.currentPage) || 1));
    const gen = this.renderGeneration;

    const queueIfNeeded = (pageNum, wrapper) => {
      if (!wrapper || !pageNum) return;
      if (this.renderedPages.has(pageNum) || this.renderingPages.has(pageNum)) return;
      this.enqueuePage(pageNum, wrapper, gen);
    };

    for (let p = Math.max(1, cur - 1); p <= Math.min(state.totalPages, cur + 1); p++) {
      queueIfNeeded(p, this.containerEl.querySelector(`.pdf-page-wrapper[data-page-number="${p}"]`));
    }

    if (this.viewportEl && this.viewportEl.clientHeight > 0) {
      const wrappers = this.containerEl.querySelectorAll('.pdf-page-wrapper');
      for (const w of wrappers) {
        if (this._isWrapperNearViewport(w, 600)) {
          queueIfNeeded(parseInt(w.dataset.pageNumber, 10), w);
        }
      }
    }
  }

  syncVisiblePageFromScroll() {
    const state = stateManager.getState();
    if (!state.pdfDoc || !this.containerEl || !this.viewportEl) return;
    const vpRect = this.viewportEl.getBoundingClientRect();
    if (!vpRect || vpRect.height <= 0) return;

    let bestPage = null;
    let bestOverlap = -1;
    let closestDist = Infinity;
    const vpCenter = (vpRect.top + vpRect.bottom) / 2;

    const wrappers = this.containerEl.querySelectorAll('.pdf-page-wrapper');
    for (const w of wrappers) {
      const r = w.getBoundingClientRect();
      if (r.bottom < vpRect.top - 900 || r.top > vpRect.bottom + 900) continue;
      const p = parseInt(w.dataset.pageNumber, 10);
      if (!p) continue;
      const overlap = Math.max(0, Math.min(r.bottom, vpRect.bottom) - Math.max(r.top, vpRect.top));
      const dist = Math.abs((r.top + r.bottom) / 2 - vpCenter);
      if (overlap > bestOverlap || (overlap === bestOverlap && dist < closestDist)) {
        bestOverlap = overlap;
        closestDist = dist;
        bestPage = p;
      }
    }

    if (bestPage && Date.now() >= this.programmaticLockUntil && bestPage !== state.currentPage) {
      eventBus.emit('pdf:visiblePageChanged', bestPage);
    }
    this.ensureVisiblePagesRendered(bestPage || state.currentPage);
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
    let bestScore = Infinity;

    for (const [pageNum, job] of this.renderQueue.entries()) {
      if (job.gen !== this.renderGeneration || this.renderedPages.has(pageNum)) {
        this.renderQueue.delete(pageNum);
        continue;
      }
      const dist = Math.abs(pageNum - state.currentPage);
      const nearViewport = this._isWrapperNearViewport(job.wrapper, 900);
      if (dist > radiusLimit && !nearViewport) {
        this.renderQueue.delete(pageNum);
        continue;
      }
      const score = nearViewport ? dist - 0.5 : dist;
      if (score < bestScore) {
        bestScore = score;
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

    // Measure pages near start & current resume position without stalling mobile cold open
    const pageViewports = new Map();
    pageViewports.set(1, { width: Math.floor(defaultViewport.width), height: Math.floor(defaultViewport.height) });
    const measureTargets = new Set();
    for (let p = 2; p <= Math.min(state.totalPages, 5); p++) measureTargets.add(p);
    const cur = Math.max(1, state.currentPage || 1);
    for (let p = Math.max(2, cur - 2); p <= Math.min(state.totalPages, cur + 3); p++) measureTargets.add(p);

    for (const pageNum of measureTargets) {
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

    this.ensureVisiblePagesRendered(state.currentPage);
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
      const isMobile = Boolean(state.deviceProfile?.isMobile);
      const maxDprCap = isMobile ? 3.0 : 4.0;
      const maxCanvasPixels = isMobile ? 2800000 : 6500000;
      const baseDpr = Math.max(
        typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
        state.deviceProfile?.maxDpr || 1.5
      );
      const zoomCompensatedDpr = state.scale < 1.2 ? Math.min(maxDprCap, 2.2 / Math.max(0.35, state.scale)) : 1;
      let dpr = Math.min(maxDprCap, Math.max(baseDpr, zoomCompensatedDpr));
      if (rawPixels * dpr * dpr > maxCanvasPixels) {
        dpr = Math.max(1, Math.sqrt(maxCanvasPixels / rawPixels));
      }

      const cssWidth = Math.round(viewport.width);
      const cssHeight = Math.round(viewport.height);
      wrapper.style.width = `${cssWidth}px`;
      wrapper.style.height = `${cssHeight}px`;

      const renderIntoCanvas = async (targetDpr) => {
        const c = this.acquireCanvas();
        const ctx = c.getContext('2d', { alpha: false });
        if (!ctx) {
          this.releaseCanvas(c);
          throw new Error('Could not acquire 2D canvas context');
        }
        c.width = Math.max(1, Math.round(viewport.width * targetDpr));
        c.height = Math.max(1, Math.round(viewport.height * targetDpr));
        c.style.width = `${cssWidth}px`;
        c.style.height = `${cssHeight}px`;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);

        const renderTask = page.render({
          canvasContext: ctx,
          viewport,
          transform: targetDpr !== 1 ? [targetDpr, 0, 0, targetDpr, 0, 0] : undefined
        });
        this.activeRenderTasks.set(pageNum, renderTask);
        try {
          await renderTask.promise;
          this.activeRenderTasks.delete(pageNum);
          return c;
        } catch (err) {
          this.activeRenderTasks.delete(pageNum);
          this.releaseCanvas(c);
          throw err;
        }
      };

      try {
        canvas = await renderIntoCanvas(dpr);
      } catch (renderErr) {
        if (renderErr?.name === 'RenderingCancelledException' || gen !== this.renderGeneration || dpr <= 1.05) {
          throw renderErr;
        }
        // Retry once at safe 1x DPR if mobile GPU/canvas allocation rejected HiDPI dimensions
        canvas = await renderIntoCanvas(1);
      }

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

      const normalizedTextContent = normalizeTextContentForSelection(textContent, viewport);
      const orderedText = reconstructTextOrder(normalizedTextContent.items);
      const usability = evaluateTextUsability(orderedText);

      const textLayerDiv = document.createElement('div');
      textLayerDiv.className = 'textLayer';
      const userUnit = Number(viewport.userUnit) || 1;
      const resolvedScale = String(viewport.scale || state.scale);
      textLayerDiv.style.setProperty('--user-unit', String(userUnit));
      textLayerDiv.style.setProperty('--scale-factor', String(state.scale));
      textLayerDiv.style.setProperty('--total-scale-factor', resolvedScale);
      textLayerDiv.style.setProperty('--scale-round-x', '1px');
      textLayerDiv.style.setProperty('--scale-round-y', '1px');

      const badge = wrapper.querySelector('.pdf-page-badge');
      wrapper.innerHTML = '';
      wrapper.classList.remove('pdf-page-skeleton');
      wrapper.appendChild(canvas);
      wrapper.appendChild(textLayerDiv);
      if (badge) wrapper.appendChild(badge);

      const pdfjs = typeof globalThis !== 'undefined' ? globalThis.pdfjsLib : null;
      let renderedTextDivs = null;
      if (orderedText.length > 0 && pdfjs?.TextLayer) {
        const textLayer = new pdfjs.TextLayer({
          textContentSource: normalizedTextContent,
          container: textLayerDiv,
          viewport
        });
        await textLayer.render();
        renderedTextDivs = textLayer.textDivs;
      } else if (orderedText.length > 0 && pdfjs?.renderTextLayer) {
        const textDivs = [];
        await pdfjs.renderTextLayer({
          textContentSource: normalizedTextContent,
          container: textLayerDiv,
          viewport,
          textDivs
        }).promise;
        renderedTextDivs = textDivs;
      }

      // Lock .textLayer dimensions 1:1 with rendered canvas/wrapper CSS pixels to prevent scale drift
      textLayerDiv.style.width = `${cssWidth}px`;
      textLayerDiv.style.height = `${cssHeight}px`;

      if (orderedText.length > 0) {
        this.calibrateTextLayerGeometry(
          wrapper,
          textLayerDiv,
          normalizedTextContent,
          viewport,
          renderedTextDivs,
          cssWidth
        );
      }

      if (orderedText.length > 0 && !textLayerDiv.querySelector('.endOfContent')) {
        const endOfContent = document.createElement('div');
        endOfContent.className = 'endOfContent';
        textLayerDiv.appendChild(endOfContent);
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
      if (pageNum === 1 && canvas && state.documentId) {
        bookStore.captureCoverFromCanvas(state.documentId, canvas).catch(() => {});
      }
      this.evictDistantCanvases(stateManager.getState().currentPage || pageNum);
      perfMonitor.recordPageRender(pageNum, performance.now() - renderStart, pageNum === state.currentPage);
    } catch (err) {
      if (canvas && !canvas.parentElement) this.releaseCanvas(canvas);
      if (err?.name !== 'RenderingCancelledException') {
        console.error(`[PdfRenderer] Error rendering page ${pageNum}:`, err);
        if (wrapper && gen === this.renderGeneration && !wrapper.querySelector('canvas') && !wrapper.querySelector('.pdf-page-retry')) {
          const retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.className =
            'pdf-page-retry absolute inset-0 m-auto w-fit h-fit px-3.5 py-2 rounded-lg bg-zinc-900/85 hover:bg-zinc-900 text-zinc-100 text-xs font-medium shadow-md border border-white/15 transition';
          retryBtn.textContent = `Tap to reload Page ${pageNum}`;
          retryBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            retryBtn.remove();
            this.enqueuePage(pageNum, wrapper, this.renderGeneration);
          });
          wrapper.appendChild(retryBtn);
        }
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

  /**
   * Calibrate rendered .textLayer <span> widths directly against true PDF item geometry
   * in a single batched DOM read + single batched DOM write (zero layout thrashing).
   * Eliminates right-side selection cutoffs and mid-line highlight gaps when offscreen
   * canvas.measureText() drifts from live DOM font metrics (e.g. Brave Shields canvas/font
   * fingerprinting protection, custom browser fonts, or system font substitution).
   */
  calibrateTextLayerGeometry(wrapper, textLayerDiv, textContent, viewport, textDivs, cssWidth) {
    if (!wrapper || !textLayerDiv || !textContent || !Array.isArray(textContent.items) || !viewport) return;
    if ((viewport.rotation || 0) % 180 !== 0) return;

    const rawPageWidth =
      Number(viewport?.rawDims?.pageWidth) ||
      Number(viewport.width) / Math.max(0.01, Number(viewport.scale) || 1);
    if (!rawPageWidth || rawPageWidth <= 0) return;

    const targetLayerW = Number(cssWidth) || Math.round(viewport.width) || rawPageWidth;
    const unitToCssX = targetLayerW / rawPageWidth;

    const strItems = textContent.items.filter((it) => it && it.str !== undefined);
    let candidateSpans = null;
    let candidateItems = null;

    if (Array.isArray(textDivs) && textDivs.length === strItems.length) {
      candidateSpans = textDivs;
      candidateItems = strItems;
    } else {
      const nonEmptyItems = strItems.filter((it) => it.str !== '');
      const domSpans = Array.from(textLayerDiv.querySelectorAll('span:not(.markedContent)'));
      if (domSpans.length === nonEmptyItems.length) {
        candidateSpans = domSpans;
        candidateItems = nonEmptyItems;
      }
    }
    if (!candidateSpans || !candidateItems || candidateSpans.length === 0) return;

    const tlRect = textLayerDiv.getBoundingClientRect();
    if (!tlRect || tlRect.width <= 0) return;
    const layerScaleX = tlRect.width / targetLayerW;
    if (!Number.isFinite(layerScaleX) || layerScaleX <= 0) return;

    const updates = [];
    const stylesMap = textContent.styles || {};
    const count = candidateSpans.length;

    // Pass 1: Single batched DOM read
    for (let i = 0; i < count; i++) {
      const span = candidateSpans[i];
      const item = candidateItems[i];
      if (!span || !item || !span.isConnected) continue;
      const text = item.str || '';
      if (!text.trim() || span.textContent !== text) continue;

      const itemStyle = item.fontName ? stylesMap[item.fontName] : null;
      if (itemStyle?.vertical) continue;

      const inlineRotate = span.style.getPropertyValue('--rotate');
      if (inlineRotate && parseFloat(inlineRotate) !== 0) continue;

      const expectedWidth = Math.abs(Number(item.width) || 0) * unitToCssX;
      if (expectedWidth <= 1.5) continue;

      const rect = span.getBoundingClientRect();
      const actualWidth = rect.width / layerScaleX;
      if (!Number.isFinite(actualWidth) || actualWidth <= 0.4) continue;

      if (Math.abs(actualWidth - expectedWidth) > 0.5) {
        const curScaleX = parseFloat(span.style.getPropertyValue('--scale-x')) || 1;
        const nextScaleX = curScaleX * (expectedWidth / actualWidth);
        if (Number.isFinite(nextScaleX) && nextScaleX >= 0.25 && nextScaleX <= 6.0) {
          updates.push({ span, nextScaleX });
        }
      }
    }

    // Pass 2: Single batched DOM write
    for (let i = 0; i < updates.length; i++) {
      updates[i].span.style.setProperty('--scale-x', updates[i].nextScaleX.toFixed(6));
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
