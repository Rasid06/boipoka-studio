/**
 * BoiPoka Studio v13 — Performance Diagnostics & Resource Telemetry
 */

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

class PerformanceMonitor {
  constructor() {
    this.metrics = {
      scriptBootTs: now(),
      initialLoadMs: null,
      pdfOpenMs: null,
      firstVisiblePageRenderMs: null,
      lastPageRenderMs: null,
      pageRenderCount: 0,
      pageRenderTotalMs: 0,
      lastTextExtractMs: null,
      textExtractCount: 0,
      textExtractTotalMs: 0,
      ocrWorkerInitMs: null,
      lastOcrPageMs: null,
      ocrPagesDone: 0,
      lastLangDetectMs: null,
      langDetectCount: 0,
      lastTranslationMs: null,
      translationCount: 0,
      translationTotalMs: 0,
      lastQualityReviewMs: null,
      qualityReviewCount: 0,
      cacheHits: 0,
      cacheMisses: 0,
      dedupedRequests: 0,
      qcPolishesApplied: 0,
      activeWorkers: 0,
      backgroundQueueLength: 0,
      errorsCount: 0,
      cancellationsCount: 0,
      scrollFps: null,
      scrollDroppedFrames: 0,
      scrollSamples: 0,
      evictedCanvases: 0
    };
  }

  markInitialLoad() {
    this.metrics.initialLoadMs = Math.round(now() - this.metrics.scriptBootTs);
  }

  recordPdfOpen(ms) {
    this.metrics.pdfOpenMs = Math.round(ms);
  }

  recordPageRender(pageNum, ms, isFirstVisible = false) {
    const rounded = Math.round(ms);
    this.metrics.lastPageRenderMs = rounded;
    this.metrics.pageRenderCount += 1;
    this.metrics.pageRenderTotalMs += rounded;
    if (isFirstVisible && this.metrics.firstVisiblePageRenderMs === null) {
      this.metrics.firstVisiblePageRenderMs = rounded;
    }
  }

  recordTextExtract(ms) {
    const rounded = Math.round(ms);
    this.metrics.lastTextExtractMs = rounded;
    this.metrics.textExtractCount += 1;
    this.metrics.textExtractTotalMs += rounded;
  }

  recordLangDetect(ms) {
    this.metrics.lastLangDetectMs = Math.round(ms);
    this.metrics.langDetectCount += 1;
  }

  recordOcrPage(ms) {
    this.metrics.lastOcrPageMs = Math.round(ms);
    this.metrics.ocrPagesDone += 1;
  }

  recordTranslation(ms) {
    const rounded = Math.round(ms);
    this.metrics.lastTranslationMs = rounded;
    this.metrics.translationCount += 1;
    this.metrics.translationTotalMs += rounded;
  }

  recordQualityReview(ms, polished = false) {
    this.metrics.lastQualityReviewMs = Math.round(ms);
    this.metrics.qualityReviewCount += 1;
    if (polished) this.metrics.qcPolishesApplied += 1;
  }

  recordCacheHit() {
    this.metrics.cacheHits += 1;
  }

  recordCacheMiss() {
    this.metrics.cacheMisses += 1;
  }

  recordDedup() {
    this.metrics.dedupedRequests += 1;
  }

  recordError() {
    this.metrics.errorsCount += 1;
  }

  recordCancellation() {
    this.metrics.cancellationsCount += 1;
  }

  getSnapshot() {
    const totalCache = this.metrics.cacheHits + this.metrics.cacheMisses;
    const hitRate = totalCache > 0 ? Math.round((this.metrics.cacheHits / totalCache) * 100) : 0;
    const avgTranslationMs = this.metrics.translationCount > 0
      ? Math.round(this.metrics.translationTotalMs / this.metrics.translationCount)
      : null;
    const avgRenderMs = this.metrics.pageRenderCount > 0
      ? Math.round(this.metrics.pageRenderTotalMs / this.metrics.pageRenderCount)
      : null;

    return {
      ...this.metrics,
      cacheHitRatePct: hitRate,
      avgTranslationMs,
      avgRenderMs
    };
  }
}

export const perfMonitor = new PerformanceMonitor();
