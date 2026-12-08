/**
 * BoiPoka Studio v13 — Request Deduplication, Concurrency Control & Cancellation Manager
 */

import { perfMonitor } from '../utils/performance.js';

export class RequestManager {
  constructor(maxConcurrent = 3) {
    this.maxConcurrent = maxConcurrent;
    this.activeCount = 0;
    this.inFlight = new Map();
    this.waitQueue = [];
    this.scopedControllers = new Map();
  }

  /**
   * Abort previous request for a named scope (e.g. 'lookup', 'qc', 'page-ai')
   * and return a fresh AbortController.
   */
  replaceController(scope) {
    const prev = this.scopedControllers.get(scope);
    if (prev) {
      try {
        prev.abort();
        perfMonitor.recordCancellation();
      } catch {
        // Ignore
      }
    }
    const ctrl = new AbortController();
    this.scopedControllers.set(scope, ctrl);
    return ctrl;
  }

  abortScope(scope) {
    const prev = this.scopedControllers.get(scope);
    if (prev) {
      try {
        prev.abort();
        perfMonitor.recordCancellation();
      } catch {
        // Ignore
      }
      this.scopedControllers.delete(scope);
    }
  }

  async _acquireSlot(signal) {
    if (this.activeCount < this.maxConcurrent) {
      this.activeCount += 1;
      return;
    }
    await new Promise((resolve, reject) => {
      const entry = { resolve, reject };
      if (signal) {
        if (signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            const idx = this.waitQueue.indexOf(entry);
            if (idx !== -1) this.waitQueue.splice(idx, 1);
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true }
        );
      }
      this.waitQueue.push(entry);
    });
    this.activeCount += 1;
  }

  _releaseSlot() {
    this.activeCount = Math.max(0, this.activeCount - 1);
    const next = this.waitQueue.shift();
    if (next) next.resolve();
  }

  /**
   * Deduplicate identical concurrent requests and enforce max concurrency.
   */
  async run(dedupeKey, taskFn, signal = null) {
    if (dedupeKey && this.inFlight.has(dedupeKey)) {
      perfMonitor.recordDedup();
      return this.inFlight.get(dedupeKey);
    }

    const promise = (async () => {
      await this._acquireSlot(signal);
      try {
        return await taskFn();
      } finally {
        this._releaseSlot();
      }
    })();

    if (dedupeKey) {
      this.inFlight.set(dedupeKey, promise);
      promise.finally(() => this.inFlight.delete(dedupeKey)).catch(() => {});
    }

    return promise;
  }
}

export const requestManager = new RequestManager(3);
