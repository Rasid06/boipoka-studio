/**
 * BoiPoka Studio v7 — Page Navigation, Zoom & Reading Progress Manager
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { database } from '../storage/database.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { pdfRenderer } from './pdfRenderer.js';
import { textExtractor } from './textExtractor.js';

class PageManager {
  constructor() {
    this.zoomDebounceTimer = null;
  }

  scrollToPage(pageNum, behavior = 'smooth', options = {}) {
    const state = stateManager.getState();
    if (!state.pdfDoc) return;
    if (!options.keepAudio) audioPlayer.stop();

    const clamped = Math.max(1, Math.min(state.totalPages, Number(pageNum) || 1));
    state.currentPage = clamped;
    this.onPageChanged(clamped);

    const target = pdfRenderer.containerEl?.querySelector(`.pdf-page-wrapper[data-page-number="${clamped}"]`);
    if (target) {
      target.scrollIntoView({ behavior, block: 'start' });
      pdfRenderer.enqueuePage(clamped, target, pdfRenderer.renderGeneration);
    }
  }

  onPageChanged(pageNum) {
    const state = stateManager.getState();
    state.currentPage = pageNum;
    if (state.documentId) {
      database.saveReadingProgress(state.documentId, pageNum, state.pdfName).catch(() => {});
    }
    pdfRenderer.evictDistantCanvases(pageNum);
    textExtractor.evictFarPages(pageNum);
    this.prewarmAdjacentPage(pageNum);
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
    if (!state.pdfDoc) return;
    state.scale = Math.max(0.35, Math.min(3.0, Math.round(newScale * 100) / 100));
    eventBus.emit('zoom:changed', state.scale);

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
    if (!state.pdfDoc || !pdfRenderer.viewportEl) return;
    const firstPage = await state.pdfDoc.getPage(1);
    const unscaled = firstPage.getViewport({ scale: 1 });
    const pad = window.innerWidth < 640 ? 24 : 72;
    const availableWidth = Math.max(240, (pdfRenderer.viewportEl.clientWidth || window.innerWidth) - pad);
    this.setZoom(availableWidth / unscaled.width);
  }
}

export const pageManager = new PageManager();
