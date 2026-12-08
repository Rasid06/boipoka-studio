/**
 * BoiPoka Studio v13 — Centralized Error Handling & Recovery System
 * Never swallows errors silently; never leaks raw credentials or sensitive stack traces.
 */

import { eventBus } from './eventBus.js';

export const ERROR_CATEGORIES = {
  PDF_INVALID: 'PDF_INVALID',
  PDF_CORRUPT: 'PDF_CORRUPT',
  PDF_PASSWORD: 'PDF_PASSWORD',
  TEXT_EXTRACT: 'TEXT_EXTRACT',
  OCR_FAILURE: 'OCR_FAILURE',
  OCR_UNSUPPORTED_LANG: 'OCR_UNSUPPORTED_LANG',
  LANG_UNCERTAIN: 'LANG_UNCERTAIN',
  API_ERROR: 'API_ERROR',
  API_RATE_LIMIT: 'API_RATE_LIMIT',
  BACKEND_UNAVAILABLE: 'BACKEND_UNAVAILABLE',
  NETWORK_ERROR: 'NETWORK_ERROR',
  STORAGE_ERROR: 'STORAGE_ERROR',
  CANCELLED: 'CANCELLED',
  UNKNOWN: 'UNKNOWN'
};

export class AppError extends Error {
  constructor({
    category = ERROR_CATEGORIES.UNKNOWN,
    code = 'APP_ERROR',
    message = 'An unexpected error occurred.',
    userMessage = '',
    fixHint = '',
    httpStatus = null,
    recoverable = true,
    retryable = true,
    meta = {}
  }) {
    super(message);
    this.name = 'AppError';
    this.category = category;
    this.code = code;
    this.userMessage = userMessage || message;
    this.fixHint = fixHint;
    this.httpStatus = httpStatus;
    this.recoverable = recoverable;
    this.retryable = retryable;
    this.meta = meta;
    this.timestamp = new Date().toISOString();
  }
}

export function sanitizeErrorMessage(raw) {
  const str = String(raw || '');
  // Scrub any accidental API key patterns (AIza..., AQ...., Bearer ...)
  return str
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/AQ\.[0-9A-Za-z\-_]{10,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z\-._~+/]+=*/gi, 'Bearer [REDACTED]');
}

export function buildDiagnosticHint(httpStatus, apiStatusStr, message) {
  const combined = `${apiStatusStr || ''} ${message || ''}`.toUpperCase();
  if (httpStatus === 0 || combined.includes('FAILED TO FETCH') || combined.includes('ECONNREFUSED') || combined.includes('BACKEND_UNAVAILABLE')) {
    return 'Ensure the BoiPoka Studio backend server is running (npm run server) and reachable from your frontend.';
  }
  if (httpStatus === 503 && combined.includes('NOT_CONFIGURED')) {
    return 'Configure GEMINI_API_KEY in the backend .env file on your server and restart the backend proxy.';
  }
  if (httpStatus === 401 || httpStatus === 403 || combined.includes('UNAUTHENTICATED') || combined.includes('PERMISSION_DENIED')) {
    return 'Server-side AI provider credentials were rejected. Check GEMINI_API_KEY on the backend server.';
  }
  if (httpStatus === 413 || combined.includes('PAYLOAD_TOO_LARGE') || combined.includes('TOKEN_LIMIT')) {
    return 'Input text is too large for a single AI request. Select a smaller passage or retry.';
  }
  if (httpStatus === 504 || combined.includes('UPSTREAM_TIMEOUT')) {
    return 'AI request timed out on the server. Retry shortly or switch to a faster model / Instant mode.';
  }
  if (httpStatus === 404 || combined.includes('NOT_FOUND')) {
    return 'Selected AI model ID is unavailable. Open Settings and switch to "gemini-3.5-flash-lite" or click Fetch Models.';
  }
  if (httpStatus === 429 || combined.includes('RESOURCE_EXHAUSTED') || combined.includes('RATE_LIMIT')) {
    return 'Rate limit or API quota reached. Wait briefly and retry, or switch to Instant fallback mode.';
  }
  return 'Check your connection and backend proxy health in Settings, or switch to Instant mode.';
}

export function classifyPdfError(err) {
  const msg = sanitizeErrorMessage(err?.message || '');
  const name = err?.name || '';
  if (name === 'PasswordException' || /password/i.test(msg)) {
    return new AppError({
      category: ERROR_CATEGORIES.PDF_PASSWORD,
      code: 'PDF_PASSWORD_PROTECTED',
      message: msg || 'PDF is password protected.',
      userMessage: 'This PDF is password-protected and cannot be opened without unlocking it first.',
      fixHint: 'Remove the PDF password protection or open an unlocked copy.',
      retryable: false
    });
  }
  if (name === 'InvalidPDFException' || /invalid pdf/i.test(msg)) {
    return new AppError({
      category: ERROR_CATEGORIES.PDF_INVALID,
      code: 'PDF_INVALID',
      message: msg || 'Invalid PDF structure.',
      userMessage: 'This file is not a valid PDF document.',
      fixHint: 'Choose a valid .pdf file and try again.',
      retryable: false
    });
  }
  return new AppError({
    category: ERROR_CATEGORIES.PDF_CORRUPT,
    code: 'PDF_LOAD_FAILED',
    message: msg || 'Failed to read PDF.',
    userMessage: 'Unable to load this PDF. The file may be corrupted or incomplete.',
    fixHint: 'Try re-downloading the PDF or testing with the built-in Sample Book.',
    retryable: true
  });
}

class ErrorHandler {
  constructor() {
    this.recentErrors = [];
  }

  record(err, context = '') {
    const normalized = err instanceof AppError
      ? err
      : new AppError({
          category: err?.name === 'AbortError' ? ERROR_CATEGORIES.CANCELLED : ERROR_CATEGORIES.UNKNOWN,
          code: err?.code || err?.name || 'ERROR',
          message: sanitizeErrorMessage(err?.message || String(err)),
          fixHint: err?.fixHint || '',
          httpStatus: err?.httpStatus ?? null
        });

    if (normalized.category === ERROR_CATEGORIES.CANCELLED) {
      return normalized;
    }

    this.recentErrors.unshift({
      category: normalized.category,
      code: normalized.code,
      message: normalized.userMessage,
      context,
      timestamp: normalized.timestamp
    });
    if (this.recentErrors.length > 30) this.recentErrors.length = 30;

    eventBus.emit('error:recorded', { error: normalized, context });
    return normalized;
  }

  getErrorCount() {
    return this.recentErrors.length;
  }

  getRecent() {
    return [...this.recentErrors];
  }

  clear() {
    this.recentErrors = [];
  }
}

export const errorHandler = new ErrorHandler();
