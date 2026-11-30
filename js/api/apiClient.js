/**
 * BoiPoka Studio v7 — Secure Backend Proxy API Client
 *
 * Security Principle:
 * Secret API keys NEVER live in frontend JS or localStorage.
 * All AI requests flow through the server-side proxy (/api/ai/*).
 */

import { AppError, ERROR_CATEGORIES, buildDiagnosticHint, errorHandler } from '../core/errorHandler.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { perfMonitor } from '../utils/performance.js';

export class ApiClient {
  getBaseUrl() {
    return (stateManager.getState().backendBaseUrl || '/api').replace(/\/+$/, '');
  }

  async checkHealth() {
    const state = stateManager.getState();
    const url = `${this.getBaseUrl()}/health`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      const res = await fetch(url, { method: 'GET', signal: ctrl.signal });
      clearTimeout(timer);

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      state.backendStatus = {
        available: true,
        configured: Boolean(data.configured),
        provider: data.provider || 'gemini',
        defaultModel: data.defaultModel || state.model,
        message: data.configured
          ? `Backend proxy connected (${data.provider || 'gemini'})`
          : 'Backend running, but server GEMINI_API_KEY is not configured yet'
      };
    } catch {
      state.backendStatus = {
        available: false,
        configured: false,
        provider: 'gemini',
        defaultModel: state.model,
        message: 'Backend proxy unavailable. Run "npm run server" or use Instant mode.'
      };
    }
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
        userMessage: 'Backend API server is unreachable. Start the server (npm run server) or switch to Instant mode.',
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
          : errCode === 'BACKEND_NOT_CONFIGURED'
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
