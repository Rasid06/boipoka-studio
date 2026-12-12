/**
 * BoiPoka Studio v13 — Page Navigation, Zoom & Reading Progress Manager
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { database } from '../storage/database.js';
import { bookStore } from '../library/bookStore.js';
import { readingStats } from '../library/readingStats.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { audiobookController } from '../audio/audiobookController.js';
import { epubReader } from '../epub/epubReader.js';
import { pdfRenderer } from './pdfRenderer.js';
import { textExtractor } from './textExtractor.js';

class PageManager {
  constructor() {
    this.zoomDebounceTimer = null;
  }

  scrollToPage(pageNum, behavior = null, options = {}) {
    const state = stateManager.getState();
    if (!state.pdfDoc && state.activeFormat !== 'EPUB') return;
    if (!options.keepAudio) {
      if (audiobookController.isActive) audiobookController.stop();
      else audioPlayer.stop();
    }

    const prevPage = state.currentPage || 1;
    const clamped = Math.max(1, Math.min(state.totalPages, Number(pageNum) || 1));

    if (state.activeFormat === 'EPUB') {
      state.currentPage = clamped;
      epubReader.renderChapter(clamped, { scrollTop: true });
      this.onPageChanged(clamped);
      return;
    }

    const resolvedBehavior = behavior || (Math.abs(clamped - prevPage) > 4 ? 'auto' : 'smooth');
    pdfRenderer.lockVisibleTracking(resolvedBehavior === 'smooth' ? 500 : 180);

    state.currentPage = clamped;
    this.onPageChanged(clamped);

    const target = pdfRenderer.containerEl?.querySelector(`.pdf-page-wrapper[data-page-number="${clamped}"]`);
    if (target) {
      target.scrollIntoView({ behavior: resolvedBehavior, block: 'start' });
      pdfRenderer.ensureVisiblePagesRendered(clamped);
    }
  }

  onPageChanged(pageNum) {
    const state = stateManager.getState();
    state.currentPage = pageNum;
    if (state.documentId) {
      database.saveReadingProgress(state.documentId, pageNum, state.pdfName, state.scale).catch(() => {});
      readingStats.recordPageVisit(state.documentId, pageNum, state.totalPages);
      bookStore.hydrate().catch(() => {});
    }
    if (state.activeFormat !== 'EPUB') {
      pdfRenderer.evictDistantCanvases(pageNum);
      pdfRenderer.ensureVisiblePagesRendered(pageNum);
      textExtractor.evictFarPages(pageNum);
      this.prewarmAdjacentPage(pageNum);
    }
    eventBus.emit('page:changed', { pageNum, totalPages: state.totalPages });
  }

  prewarmAdjacentPage(pageNum) {
    const state = stateManager.getState();
    if (!state.pdfDoc || state.deviceProfile.tier === 'low') return;
    const nextPage = pageNum + 1;
    if (nextPage > state.totalPages || textExtractor.pageTextCache.has(nextPage)) return;
    const runIdle = typeof window !== 'undefined' && window.requestIdleCallback
      ? window.requestIdleCallback
      : (cb) => setTimeout(cb, 260);
    runIdle(() => {
      const latest = stateManager.getState();
      if (latest.pdfDoc) {
        textExtractor.extractPage(latest.pdfDoc, latest.documentId || latest.pdfName, nextPage).catch(() => {});
      }
    });
  }

  setZoom(newScale) {
    const state = stateManager.getState();
    if (!state.pdfDoc && state.activeFormat !== 'EPUB') return;
    state.scale = Math.max(0.35, Math.min(3.0, Math.round(newScale * 100) / 100));
    if (state.documentId) {
      database.saveReadingProgress(state.documentId, state.currentPage, state.pdfName, state.scale).catch(() => {});
    }
    eventBus.emit('zoom:changed', state.scale);

    if (state.activeFormat === 'EPUB') {
      epubReader.renderChapter(state.currentPage, { scrollTop: false });
      return;
    }

    clearTimeout(this.zoomDebounceTimer);
    this.zoomDebounceTimer = setTimeout(async () => {
      if (!stateManager.getState().pdfDoc) return;
      pdfRenderer.cancelAllTasks();
      const keepPage = stateManager.getState().currentPage;
      await pdfRenderer.buildSkeletons();
      this.scrollToPage(keepPage, 'auto', { keepAudio: true });
    }, 130);
  }

  async fitToWidth() {
    const state = stateManager.getState();
    if (state.activeFormat === 'EPUB') {
      this.setZoom(1.25);
      return;
    }
    if (!state.pdfDoc || !pdfRenderer.viewportEl) return;
    const firstPage = await state.pdfDoc.getPage(1);
    const unscaled = firstPage.getViewport({ scale: 1 });
    const pad = window.innerWidth < 640 ? 16 : 72;
    const availableWidth = Math.max(240, (pdfRenderer.viewportEl.clientWidth || window.innerWidth) - pad);
    this.setZoom(availableWidth / unscaled.width);
  }
}

export const pageManager = new PageManager();
