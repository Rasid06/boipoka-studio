/**
 * BoiPoka Studio v13 — Application Lifecycle & Cleanup Manager
 */

export class LifecycleManager {
  constructor() {
    this._cleanupCallbacks = new Set();
    this._boundUnload = false;
  }

  registerCleanup(fn) {
    if (typeof fn !== 'function') return () => {};
    this._cleanupCallbacks.add(fn);
    return () => this._cleanupCallbacks.delete(fn);
  }

  attachUnloadListeners() {
    if (this._boundUnload || typeof window === 'undefined') return;
    this._boundUnload = true;
    window.addEventListener('beforeunload', () => {
      this.cleanupAll();
    });
  }

  cleanupAll() {
    for (const fn of this._cleanupCallbacks) {
      try {
        fn();
      } catch (err) {
        console.warn('[LifecycleManager] Cleanup error:', err);
      }
    }
  }
}

export const lifecycleManager = new LifecycleManager();
