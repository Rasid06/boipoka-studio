/**
 * BoiPoka Studio v13 — Lazy Reusable Tesseract.js v5 Worker Wrapper
 * Uses bundled tesseract.js ESM + same-origin worker/WASM core assets (/vendor/tesseract/*),
 * while keeping .traineddata.gz language packs on-demand lazy-fetched & cached by Tesseract.
 */

import { AppError, ERROR_CATEGORIES } from '../core/errorHandler.js';
import { perfMonitor } from '../utils/performance.js';
import { isVerifiedTraineddata } from './ocrCapabilityMatrix.js';

export class OcrWorkerWrapper {
  constructor() {
    this.worker = null;
    this.workerPromise = null;
    this.currentLang = null;
    this.tesseractModule = null;
    this.modelStatus = new Map(); // traineddata -> 'unloaded' | 'loading' | 'ready' | 'failed'
  }

  validateLang(langConfig) {
    const normalized = String(langConfig || 'eng').trim();
    if (!isVerifiedTraineddata(normalized)) {
      throw new AppError({
        category: ERROR_CATEGORIES.OCR_UNSUPPORTED_LANG,
        code: 'UNSUPPORTED_OCR_LANG',
        message: `OCR traineddata "${normalized}" is unavailable or unverified.`,
        userMessage: `Local OCR is not available for "${normalized}". Choose a supported OCR language (e.g. eng, ben, ara, fra, hin, etc.).`,
        retryable: false
      });
    }
    return normalized;
  }

  async loadTesseractModule() {
    if (this.tesseractModule) return this.tesseractModule;
    try {
      const mod = await import('tesseract.js');
      this.tesseractModule = mod?.createWorker ? mod : mod?.default || mod;
      return this.tesseractModule;
    } catch {
      throw new AppError({
        category: ERROR_CATEGORIES.OCR_FAILURE,
        code: 'OCR_SCRIPT_LOAD_FAILED',
        message: 'Failed to load bundled Tesseract.js OCR engine.',
        userMessage: 'Could not initialize the local OCR engine. Please reload and retry.'
      });
    }
  }

  async ensureWorker(langConfig = 'eng', onProgress = null) {
    const targetLang = this.validateLang(langConfig);

    if (this.worker && this.currentLang === targetLang) {
      return this.worker;
    }

    if (this.workerPromise) {
      await this.workerPromise;
      if (this.worker && this.currentLang === targetLang) return this.worker;
    }

    if (this.worker && this.currentLang !== targetLang) {
      await this.terminate();
    }

    this.modelStatus.set(targetLang, 'loading');
    this.workerPromise = (async () => {
      const initStart = performance.now();
      try {
        const tess = await this.loadTesseractModule();
        const origin = typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
          ? window.location.origin
          : '';
        const worker = await tess.createWorker(targetLang, 1, {
          workerPath: `${origin}/vendor/tesseract/worker.min.js`,
          corePath: `${origin}/vendor/tesseract`,
          workerBlobURL: false,
          logger: (m) => {
            if (typeof onProgress === 'function' && m?.status) {
              onProgress({
                status: m.status,
                progress: typeof m.progress === 'number' ? m.progress : 0
              });
            }
          }
        });
        perfMonitor.metrics.ocrWorkerInitMs = Math.round(performance.now() - initStart);
        this.worker = worker;
        this.currentLang = targetLang;
        this.modelStatus.set(targetLang, 'ready');
        this.workerPromise = null;
        return worker;
      } catch (err) {
        this.modelStatus.set(targetLang, 'failed');
        this.workerPromise = null;
        throw err;
      }
    })();

    return this.workerPromise;
  }

  async recognize(canvas, langConfig = 'eng', onProgress = null) {
    const worker = await this.ensureWorker(langConfig, onProgress);
    const result = await worker.recognize(canvas);
    const text = (result?.data?.text || '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    const rawConf = Number(result?.data?.confidence);
    const confidence = Number.isFinite(rawConf) ? Math.round(rawConf) : null;
    const meaningfulChars = (text.match(/[\p{L}\p{N}]/gu) || []).length;
    const usable = meaningfulChars >= 10;
    const uncertain = !usable || (confidence !== null ? confidence < 65 : text.length < 15);

    return {
      text,
      usable,
      confidence,
      uncertain,
      languageConfig: this.currentLang
    };
  }

  async terminate() {
    if (this.worker) {
      try {
        await this.worker.terminate();
      } catch {
        // Ignore
      }
      this.worker = null;
      this.currentLang = null;
    }
    this.workerPromise = null;
  }
}

export const ocrWorkerWrapper = new OcrWorkerWrapper();
