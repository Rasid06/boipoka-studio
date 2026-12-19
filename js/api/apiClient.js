/**
 * BoiPoka Studio v13 — Secure Backend Proxy API Client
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
   * Pings /health (when same-origin /api base) and emits "Waking up AI server..." if >2.5s elapses.
   */
  async checkHealth(options = {}) {
    const state = stateManager.getState();
    const base = this.getBaseUrl();
    const url = options.healthUrl || (base === '/api' ? '/health' : `${base}/health`);
    const attemptTimeouts = Array.isArray(options.attemptTimeoutsMs) && options.attemptTimeoutsMs.length > 0
      ? options.attemptTimeoutsMs
      : DEFAULT_HEALTH_ATTEMPT_TIMEOUTS_MS;
    const retryDelays = Array.isArray(options.retryDelaysMs)
      ? options.retryDelaysMs
      : DEFAULT_HEALTH_RETRY_DELAYS_MS;
    const wakingDelayMs = Number(options.wakingBannerDelayMs ?? 2500);
    const fetchFn = options.fetchFn || globalThis.fetch;

    let wakingTimer = null;
    const scheduleWakingBanner = () => {
      if (wakingTimer || wakingDelayMs <= 0) return;
      wakingTimer = setTimeout(() => {
        if (!state.backendStatus?.available) {
          state.backendStatus = {
            available: null,
            waking: true,
            configured: false,
            provider: state.backendStatus?.provider || 'gemini',
            defaultModel: state.model,
            message: 'Waking up AI server...'
          };
          eventBus.emit('backend:status', state.backendStatus);
        }
      }, wakingDelayMs);
    };
    const clearWakingTimer = () => {
      if (wakingTimer) {
        clearTimeout(wakingTimer);
        wakingTimer = null;
      }
    };

    scheduleWakingBanner();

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
              message: 'Waking up AI server...'
            };
            eventBus.emit('backend:status', state.backendStatus);
            await waitMs(retryDelays[Math.min(i, retryDelays.length - 1)] ?? 1000);
            continue;
          }
          throw new Error(`HTTP ${res.status}`);
        }

        clearWakingTimer();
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
            message: 'Waking up AI server...'
          };
          eventBus.emit('backend:status', state.backendStatus);
          await waitMs(retryDelays[Math.min(i, retryDelays.length - 1)] ?? 1000);
          continue;
        }
      }
    }

    clearWakingTimer();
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
    return this._postOrGet('/ai/test', 'POST', { model }, null, { maxRetries: 1 });
  }

  async generate(payload, signal = null) {
    return this._postOrGet('/ai/generate', 'POST', payload, signal);
  }

  async generateVision(payload, signal = null) {
    return this._postOrGet('/ai/vision', 'POST', payload, signal, { maxRetries: 1 });
  }

  /**
   * Stream progressive SSE chunks from /api/ai/stream, falling back cleanly to /api/ai/generate if unsupported.
   */
  async streamGenerate(payload, onChunk = null, signal = null) {
    const url = `${this.getBaseUrl()}/ai/stream`;
    const opts = {
      method: 'POST',
      credentials: this._getCredentialsMode(),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    };
    if (signal) opts.signal = signal;

    const startTs = performance.now();
    let response;
    try {
      response = await fetch(url, opts);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      return this.generate(payload, signal);
    }

    if (response.status === 404 || response.status === 405 || !response.body || typeof response.body.getReader !== 'function') {
      return this.generate(payload, signal);
    }

    if (!response.ok) {
      let parsed = null;
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }
      if (response.status >= 500 && response.status <= 504 && parsed?.code !== 'BACKEND_NOT_CONFIGURED') {
        return this.generate(payload, signal);
      }
      const errCode = parsed?.code || 'API_ERROR';
      const errMsg = parsed?.error || `Backend stream request failed (HTTP ${response.status})`;
      const appErr = new AppError({
        category: response.status === 429 ? ERROR_CATEGORIES.API_RATE_LIMIT : ERROR_CATEGORIES.API_ERROR,
        code: errCode,
        httpStatus: response.status,
        message: errMsg,
        userMessage: errMsg,
        fixHint: buildDiagnosticHint(response.status, errCode, errMsg)
      });
      errorHandler.record(appErr, '/ai/stream');
      throw appErr;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    let accumulated = '';
    let finalMeta = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      const lines = sseBuf.split(/\r?\n/);
      sseBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) continue;
        try {
          const evt = JSON.parse(jsonStr);
          if (evt.delta) {
            accumulated += evt.delta;
            if (typeof onChunk === 'function') onChunk(accumulated, evt.delta);
          }
          if (evt.done) {
            if (!evt.ok) {
              const status = evt.status || 503;
              const code = evt.code || 'UPSTREAM_ERROR';
              if (status >= 500 && code !== 'BACKEND_NOT_CONFIGURED') {
                return this.generate(payload, signal);
              }
              const msg = evt.error || 'AI streaming request failed.';
              const streamErr = new AppError({
                category: status === 429 ? ERROR_CATEGORIES.API_RATE_LIMIT : status >= 500 ? ERROR_CATEGORIES.BACKEND_UNAVAILABLE : ERROR_CATEGORIES.API_ERROR,
                code,
                httpStatus: status,
                message: msg,
                userMessage: msg,
                fixHint: buildDiagnosticHint(status, code, msg)
              });
              errorHandler.record(streamErr, '/ai/stream');
              throw streamErr;
            }
            finalMeta = evt;
          }
        } catch (parseErr) {
          if (parseErr instanceof AppError) throw parseErr;
        }
      }
    }

    return {
      ok: true,
      provider: finalMeta?.provider || 'gemini',
      model: finalMeta?.model || payload.model,
      latencyMs: finalMeta?.latencyMs || Math.round(performance.now() - startTs),
      text: finalMeta?.text || accumulated,
      data: finalMeta?.data ?? null
    };
  }

  async _postOrGet(path, method = 'POST', body = null, signal = null, options = {}) {
    const url = `${this.getBaseUrl()}${path}`;
    const maxRetries = Math.max(0, Math.min(2, Number(options.maxRetries ?? 2)));
    const retryBackoffMs = [450, 1000];
    const startTs = performance.now();

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const opts = {
        method,
        credentials: this._getCredentialsMode(),
        headers: { 'Content-Type': 'application/json' }
      };
      if (body !== null && method !== 'GET') {
        opts.body = JSON.stringify(body);
      }
      if (signal) opts.signal = signal;

      let response;
      try {
        response = await fetch(url, opts);
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        if (attempt < maxRetries) {
          await waitMs(retryBackoffMs[Math.min(attempt, retryBackoffMs.length - 1)]);
          continue;
        }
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
        const isTransient = response.status === 502 || response.status === 503 || response.status === 504;
        if (isTransient && attempt < maxRetries) {
          await waitMs(retryBackoffMs[Math.min(attempt, retryBackoffMs.length - 1)]);
          continue;
        }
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
}

export const apiClient = new ApiClient();
