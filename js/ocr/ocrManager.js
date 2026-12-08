/**
 * BoiPoka Studio v13 — Multilingual Hybrid OCR Queue Manager
 * - Independent per-page OCR model resolution in Auto mode
 * - Unified OCR cache contract & forceRetry invalidation of pageTextCache
 * - Current-page priority, pause/resume/cancel, single reusable worker lifecycle
 */

import { AppError, ERROR_CATEGORIES, errorHandler } from '../core/errorHandler.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { detectTextLanguage } from '../language/languageDetector.js';
import { textExtractor } from '../pdf/textExtractor.js';
import { perfMonitor } from '../utils/performance.js';
import { preprocessCanvasForOcr } from './imagePreprocessor.js';
import { ocrCache } from './ocrCache.js';
import { resolveOcrModel } from './ocrCapabilityMatrix.js';
import { ocrWorkerWrapper } from './ocrWorker.js';

export class OcrManager {
  constructor() {
    this._sessionId = 0;
    this._queue = [];
    this._idleTimer = null;
    this._extractNativePageTextFn = null;
    this._attachOverlayFn = null;
    this._scheduleFn = null;
  }

  configureHandlers({ extractNativePageTextFn, attachOverlayFn, scheduleFn } = {}) {
    if (extractNativePageTextFn !== undefined) this._extractNativePageTextFn = extractNativePageTextFn;
    if (attachOverlayFn !== undefined) this._attachOverlayFn = attachOverlayFn;
    if (scheduleFn !== undefined) this._scheduleFn = scheduleFn;
  }

  /**
   * Resolve OCR traineddata independently for the given pageNum.
   * Never lets another page's per-page detection bleed onto sibling queued pages.
   */
  resolveLanguageConfig(overrideLang = null, pageNum = null) {
    const state = stateManager.getState();
    const pref = overrideLang || state.ocr.languageConfig || state.ocrLanguage || 'auto';
    const pageDet = pageNum ? state.detectedDocLanguage?.perPage?.[pageNum] : null;
    const fallbackDocDet =
      pageDet ||
      (state.detectedDocLanguage?.isMixed ? null : state.detectedDocLanguage);

    return resolveOcrModel(pref, {
      sourceLanguage: state.sourceLanguage,
      detectedPageLanguage: fallbackDocDet
    });
  }

  reprioritizeQueue() {
    const currentPage = stateManager.getState().currentPage;
    if (this._queue.length <= 1) return;
    this._queue.sort((a, b) => Math.abs(a.pageNum - currentPage) - Math.abs(b.pageNum - currentPage));
    stateManager.getState().ocr.queueLength = this._queue.length;
    perfMonitor.metrics.backgroundQueueLength = this._queue.length;
  }

  async enqueue(targetPage, options = {}) {
    const state = stateManager.getState();
    if (!state.pdfDoc) {
      eventBus.emit('toast', 'Please open a PDF first');
      return;
    }

    const { includeNeighbors = true, langOverride = null, forceRetry = false } = options;
    const preflight = this.resolveLanguageConfig(langOverride, targetPage);

    if (!preflight.supported) {
      const err = errorHandler.record(
        new AppError({
          category: ERROR_CATEGORIES.OCR_UNSUPPORTED_LANG,
          code: 'OCR_UNSUPPORTED',
          message: preflight.reason,
          userMessage: preflight.reason,
          retryable: false
        }),
        `ocr:page:${targetPage}`
      );
      state.ocr.pageMetadata[targetPage] = {
        pageNumber: targetPage,
        status: 'unsupported',
        error: err.userMessage,
        uncertain: true
      };
      eventBus.emit('ocr:pageError', { pageNum: targetPage, error: err });
      eventBus.emit('toast', { message: err.userMessage, type: 'error' });
      return;
    }

    const pages = [targetPage];
    if (includeNeighbors) {
      const radius = state.deviceProfile.ocrBatchSize || 1;
      for (let offset = 1; offset <= radius; offset++) {
        if (targetPage + offset <= state.totalPages) pages.push(targetPage + offset);
        if (targetPage - offset >= 1) pages.push(targetPage - offset);
      }
    }

    const docKey = state.documentId || state.pdfName || 'doc';

    for (const p of pages) {
      if (forceRetry) {
        state.ocr.completedPages.delete(p);
        delete state.ocr.pageMetadata[p];
        textExtractor.invalidatePage(p);
        ocrCache.invalidatePage(docKey, p);
        // Remove stale queued job for the same page so retry runs with fresh override
        this._queue = this._queue.filter((q) => q.pageNum !== p);
      }
      const alreadyQueued = this._queue.some((q) => q.pageNum === p);
      if (!state.ocr.completedPages.has(p) && !alreadyQueued && state.ocr.activePage !== p) {
        // Store the preference/override (e.g. 'auto' or explicit model), NEVER another page's resolved traineddata
        this._queue.push({ pageNum: p, langOverride, forceRetry });
      }
    }

    this.reprioritizeQueue();

    if (state.ocr.running) {
      if (state.ocr.paused) this.togglePause();
      return;
    }

    this._sessionId += 1;
    state.ocr.running = true;
    state.ocr.paused = false;
    perfMonitor.metrics.activeWorkers = 1;

    eventBus.emit('ocr:status', {
      visible: true,
      paused: false,
      pageNum: targetPage,
      langConfig: preflight.traineddata,
      text: `Initializing OCR (${preflight.traineddata}) for Page ${targetPage}...`
    });

    this._processQueue(this._sessionId);
  }

  togglePause() {
    const state = stateManager.getState();
    if (!state.ocr.running) return;
    state.ocr.paused = !state.ocr.paused;
    eventBus.emit('ocr:status', {
      visible: true,
      paused: state.ocr.paused,
      text: state.ocr.paused
        ? `OCR Paused (${this._queue.length} pages queued)`
        : `Resuming OCR near Page ${state.currentPage}...`
    });
    if (!state.ocr.paused) {
      this._processQueue(this._sessionId);
    }
  }

  cancel(silent = false) {
    const state = stateManager.getState();
    this._sessionId += 1;
    if (state.ocr.running) perfMonitor.recordCancellation();
    state.ocr.running = false;
    state.ocr.paused = false;
    state.ocr.activePage = null;
    state.ocr.queueLength = 0;
    this._queue = [];
    perfMonitor.metrics.activeWorkers = 0;
    perfMonitor.metrics.backgroundQueueLength = 0;
    clearTimeout(this._idleTimer);

    eventBus.emit('ocr:status', { visible: false, paused: false, text: '' });
    if (!silent) eventBus.emit('toast', 'OCR cancelled');
  }

  async _processQueue(sessionId) {
    const state = stateManager.getState();
    if (sessionId !== this._sessionId || !state.ocr.running || state.ocr.paused) return;

    if (this._queue.length === 0) {
      state.ocr.running = false;
      state.ocr.activePage = null;
      state.ocr.queueLength = 0;
      perfMonitor.metrics.activeWorkers = 0;
      perfMonitor.metrics.backgroundQueueLength = 0;

      eventBus.emit('ocr:status', { visible: false, paused: false, text: '' });
      eventBus.emit('ocr:completed', { pagesDone: perfMonitor.metrics.ocrPagesDone });

      clearTimeout(this._idleTimer);
      this._idleTimer = setTimeout(() => {
        if (!stateManager.getState().ocr.running) {
          ocrWorkerWrapper.terminate();
        }
      }, 45000);
      return;
    }

    this.reprioritizeQueue();
    const job = this._queue.shift();
    const { pageNum, langOverride, forceRetry } = job;
    state.ocr.activePage = pageNum;
    state.ocr.queueLength = this._queue.length;
    perfMonitor.metrics.backgroundQueueLength = this._queue.length;

    const docKey = state.documentId || state.pdfName || 'doc';
    const ocrScale = state.deviceProfile.ocrScale || 1.65;
    const scheduleNext = (delay = 0) => {
      if (typeof this._scheduleFn === 'function') {
        this._scheduleFn(() => this._processQueue(sessionId));
      } else {
        setTimeout(() => this._processQueue(sessionId), delay);
      }
    };

    try {
      // 1. Skip OCR if page already has usable native text (unless user explicitly forced Retry OCR)
      if (!forceRetry && this._extractNativePageTextFn) {
        const native = await this._extractNativePageTextFn(pageNum, { skipOcrFallback: true });
        if (native?.isUsable) {
          state.ocr.completedPages.add(pageNum);
          state.ocr.pageMetadata[pageNum] = {
            pageNumber: pageNum,
            status: 'native-text-usable',
            languageConfig: 'native',
            confidence: 100,
            uncertain: false,
            text: native.text
          };
          state.ocr.activePage = null;
          scheduleNext(0);
          return;
        }
      }

      // 2. Resolve OCR model independently for THIS specific pageNum
      const resolution = this.resolveLanguageConfig(langOverride, pageNum);
      if (!resolution.supported) {
        const err = errorHandler.record(
          new AppError({
            category: ERROR_CATEGORIES.OCR_UNSUPPORTED_LANG,
            code: 'OCR_UNSUPPORTED',
            message: resolution.reason,
            userMessage: resolution.reason,
            retryable: false
          }),
          `ocr:page:${pageNum}`
        );
        state.ocr.pageMetadata[pageNum] = {
          pageNumber: pageNum,
          status: 'unsupported',
          error: err.userMessage,
          uncertain: true
        };
        eventBus.emit('ocr:pageError', { pageNum, error: err });
        state.ocr.activePage = null;
        scheduleNext(0);
        return;
      }

      const langConfig = resolution.traineddata;

      // 3. Unified OCR cache check
      if (!forceRetry) {
        const cached = await ocrCache.get(docKey, pageNum, langConfig, state.pdfName);
        if (cached && cached.text && cached.text.length >= 10) {
          state.ocr.completedPages.add(pageNum);
          state.ocr.pageMetadata[pageNum] = cached;
          textExtractor.setOcrResult(pageNum, cached);
          if (this._attachOverlayFn) this._attachOverlayFn(pageNum, cached.text);
          eventBus.emit('ocr:pageComplete', { pageNum, metadata: cached });
          state.ocr.activePage = null;
          scheduleNext(0);
          return;
        }
      }

      eventBus.emit('ocr:status', {
        visible: true,
        paused: false,
        pageNum,
        langConfig,
        text: `OCR (${langConfig}) scanning Page ${pageNum}/${state.totalPages} (${this._queue.length} queued)...`
      });

      const ocrStart = performance.now();
      const page = await state.pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: ocrScale });

      const offCanvas = document.createElement('canvas');
      offCanvas.width = Math.floor(viewport.width);
      offCanvas.height = Math.floor(viewport.height);
      const ctx = offCanvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, offCanvas.width, offCanvas.height);

      await page.render({ canvasContext: ctx, viewport }).promise;
      if (typeof page.cleanup === 'function') {
        try {
          page.cleanup();
        } catch {
          // Ignore
        }
      }

      if (sessionId !== this._sessionId) {
        offCanvas.width = 0;
        offCanvas.height = 0;
        return;
      }

      const ppResult = preprocessCanvasForOcr(offCanvas, {
        binarize: forceRetry,
        skipOnClean: state.deviceProfile.tier !== 'high'
      });

      const ocrOutput = await ocrWorkerWrapper.recognize(offCanvas, langConfig, (prog) => {
        if (sessionId === this._sessionId && prog.status === 'recognizing text') {
          const pct = Math.round((prog.progress || 0) * 100);
          eventBus.emit('ocr:status', {
            visible: true,
            paused: false,
            pageNum,
            langConfig,
            progress: pct,
            text: `OCR (${langConfig}) Page ${pageNum}/${state.totalPages} — ${pct}%`
          });
        }
      });

      offCanvas.width = 0;
      offCanvas.height = 0;

      if (sessionId !== this._sessionId) return;

      perfMonitor.recordOcrPage(performance.now() - ocrStart);

      const detected = detectTextLanguage(ocrOutput.text, { level: 'page' });
      const metadata = {
        documentId: docKey,
        pageNumber: pageNum,
        text: ocrOutput.text,
        usable: ocrOutput.usable,
        languageConfig: ocrOutput.languageConfig || langConfig,
        detectedLanguage: detected.language,
        confidence: ocrOutput.confidence,
        uncertain: ocrOutput.uncertain || detected.uncertain,
        status: !ocrOutput.usable ? 'low-text' : ocrOutput.uncertain ? 'uncertain' : 'completed',
        preprocessed: ppResult.preprocessed,
        scale: ocrScale,
        updatedAt: Date.now()
      };

      state.ocr.pageMetadata[pageNum] = metadata;
      state.ocr.completedPages.add(pageNum);

      if (ocrOutput.usable) {
        await ocrCache.set(docKey, pageNum, langConfig, metadata);
        textExtractor.setOcrResult(pageNum, metadata, detected);
        if (this._attachOverlayFn) this._attachOverlayFn(pageNum, ocrOutput.text);
      }

      if (detected.language) {
        state.detectedDocLanguage.perPage[pageNum] = detected;
      }
      eventBus.emit('ocr:pageComplete', { pageNum, metadata, detection: detected });
    } catch (err) {
      perfMonitor.recordError();
      const appErr = errorHandler.record(
        err instanceof AppError
          ? err
          : new AppError({
              category: ERROR_CATEGORIES.OCR_FAILURE,
              code: 'OCR_PAGE_FAILED',
              message: err?.message || `OCR failed on page ${pageNum}`,
              userMessage: `OCR failed on Page ${pageNum}. Try another OCR language or check network access.`
            }),
        `ocr:page:${pageNum}`
      );
      state.ocr.pageMetadata[pageNum] = {
        pageNumber: pageNum,
        status: 'failed',
        error: appErr.userMessage,
        uncertain: true
      };
      eventBus.emit('ocr:pageError', { pageNum, error: appErr });
    } finally {
      state.ocr.activePage = null;
    }

    scheduleNext(40);
  }

  async terminate() {
    this.cancel(true);
    await ocrWorkerWrapper.terminate();
  }
}

export const ocrManager = new OcrManager();
