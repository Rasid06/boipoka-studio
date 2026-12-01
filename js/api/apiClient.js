/**
 * BoiPoka Studio v9 — Secure Backend Proxy API Client
 *
 * Security Principle:
 * Secret API keys NEVER live in frontend JS or localStorage.
 * All AI requests flow through the server-side proxy (/api/ai/*)
 * using signed HttpOnly anonymous session cookies.
 */

import { AppError, ERROR_CATEGORIES, buildDiagnosticHint, errorHandler } from '../core/errorHandler.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { perfMonitor } from '../utils/performance.js';

const DEFAULT_HEALTH_ATTEMPT_TIMEOUTS_MS = [7000, 10000, 14000, 18000];
const DEFAULT_HEALTH_RETRY_DELAYS_MS = [1200, 2200, 3500];

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ApiClient {
  getBaseUrl() {
    return (stateManager.getState().backendBaseUrl || '/api').replace(/\/+$/, '');
  }

  _getCredentialsMode() {
    const base = this.getBaseUrl();
    if (/^https?:\/\//i.test(base) && typeof window !== 'undefined' && window.location?.origin) {
      return base.startsWith(window.location.origin) ? 'same-origin' : 'include';
    }
    return 'same-origin';
  }

  /**
   * Checks backend health with retry + backoff for Render free-tier cold starts (30-60s).
   * Emits "Waking up backend server..." while retrying transient wake-up failures.
   */
  async checkHealth(options = {}) {
    const state = stateManager.getState();
    const url = `${this.getBaseUrl()}/health`;
    const attemptTimeouts = Array.isArray(options.attemptTimeoutsMs) && options.attemptTimeoutsMs.length > 0
      ? options.attemptTimeoutsMs
      : DEFAULT_HEALTH_ATTEMPT_TIMEOUTS_MS;
    const retryDelays = Array.isArray(options.retryDelaysMs)
      ? options.retryDelaysMs
      : DEFAULT_HEALTH_RETRY_DELAYS_MS;
    const fetchFn = options.fetchFn || globalThis.fetch;

    for (let i = 0; i < attemptTimeouts.length; i++) {
      const timeoutMs = attemptTimeouts[i];
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetchFn(url, {
          method: 'GET',
          credentials: this._getCredentialsMode(),
          signal: ctrl.signal
        });
        clearTimeout(timer);

        // Render edge returns 502/503 while instance is spinning up; retry until deadline
        if (!res.ok) {
          if (res.status >= 500 && i < attemptTimeouts.length - 1) {
            state.backendStatus = {
              available: null,
              waking: true,
              configured: false,
              provider: state.backendStatus?.provider || 'gemini',
              defaultModel: state.model,
              message: 'Waking up backend server...'
            };
            eventBus.emit('backend:status', state.backendStatus);
            await waitMs(retryDelays[Math.min(i, retryDelays.length - 1)] ?? 1000);
            continue;
          }
          throw new Error(`HTTP ${res.status}`);
        }

        const data = await res.json();
        state.backendStatus = {
          available: true,
          waking: false,
          configured: Boolean(data.configured),
          provider: data.provider || 'gemini',
          defaultModel: data.defaultModel || state.model,
          allowedModels: Array.isArray(data.allowedModels) ? data.allowedModels : [],
          limits: data.limits || null,
          message: data.configured
            ? `Backend proxy connected (${data.provider || 'gemini'})`
            : 'Backend running, but server GEMINI_API_KEY is not configured yet'
        };
        eventBus.emit('backend:status', state.backendStatus);
        return state.backendStatus;
      } catch {
        clearTimeout(timer);
        if (i < attemptTimeouts.length - 1) {
          state.backendStatus = {
            available: null,
            waking: true,
            configured: false,
            provider: state.backendStatus?.provider || 'gemini',
            defaultModel: state.model,
            message: 'Waking up backend server...'
          };
          eventBus.emit('backend:status', state.backendStatus);
          await waitMs(retryDelays[Math.min(i, retryDelays.length - 1)] ?? 1000);
          continue;
        }
      }
    }

    state.backendStatus = {
      available: false,
      waking: false,
      configured: false,
      provider: 'gemini',
      defaultModel: state.model,
      message: 'Backend proxy unavailable. Run "npm run server" or use Instant mode.'
    };
    eventBus.emit('backend:status', state.backendStatus);
    return state.backendStatus;
  }

  async fetchModels() {
    const res = await this._postOrGet('/ai/models', 'GET');
    return res.models || [];
  }

  async testConnection(model) {
    return this._postOrGet('/ai/test', 'POST', { model });
  }

  async generate(payload, signal = null) {
    return this._postOrGet('/ai/generate', 'POST', payload, signal);
  }

  async _postOrGet(path, method = 'POST', body = null, signal = null) {
    const url = `${this.getBaseUrl()}${path}`;
    const opts = {
      method,
      credentials: this._getCredentialsMode(),
      headers: { 'Content-Type': 'application/json' }
    };
    if (body !== null && method !== 'GET') {
      opts.body = JSON.stringify(body);
    }
    if (signal) opts.signal = signal;

    const startTs = performance.now();
    let response;
    try {
      response = await fetch(url, opts);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      perfMonitor.recordError();
      const appErr = new AppError({
        category: ERROR_CATEGORIES.BACKEND_UNAVAILABLE,
        code: 'BACKEND_UNAVAILABLE',
        httpStatus: 0,
        message: 'Unable to reach BoiPoka backend API proxy.',
        userMessage: 'Backend API server is unreachable or waking up. Retry shortly or switch to Instant mode.',
        fixHint: buildDiagnosticHint(0, 'BACKEND_UNAVAILABLE', '')
      });
      errorHandler.record(appErr, path);
      throw appErr;
    }

    const latencyMs = Math.round(performance.now() - startTs);
    let parsed = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      perfMonitor.recordError();
      const errCode = parsed?.code || 'API_ERROR';
      const errMsg = parsed?.error || parsed?.message || `Backend request failed (HTTP ${response.status})`;
      const category =
        response.status === 429
          ? ERROR_CATEGORIES.API_RATE_LIMIT
          : errCode === 'BACKEND_NOT_CONFIGURED' || response.status === 503
            ? ERROR_CATEGORIES.BACKEND_UNAVAILABLE
            : ERROR_CATEGORIES.API_ERROR;

      const appErr = new AppError({
        category,
        code: errCode,
        httpStatus: response.status,
        message: errMsg,
        userMessage: errMsg,
        fixHint: parsed?.fixHint || buildDiagnosticHint(response.status, errCode, errMsg)
      });
      errorHandler.record(appErr, path);
      throw appErr;
    }

    return {
      ...(parsed || {}),
      latencyMs: parsed?.latencyMs ?? latencyMs
    };
  }
}

export const apiClient = new ApiClient();
