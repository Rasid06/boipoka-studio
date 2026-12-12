/**
 * BoiPoka Studio v13 — Per-Session TTS Circuit Breaker
 * Prevents repeated network retries against unavailable (404 / 501 / MODEL_NOT_FOUND)
 * TTS endpoints within a session, routing immediately (0ms) to Web Speech API fallback.
 */

export class TtsCircuitBreaker {
  constructor(options = {}) {
    this.permanentStatuses = new Set(options.permanentStatuses || [404, 410, 501]);
    this.transientThreshold = Math.max(1, Number(options.transientThreshold) || 3);
    this.cooldownMs = Math.max(1000, Number(options.cooldownMs) || 45000);
    this.reset();
  }

  reset() {
    this.trippedPermanently = false;
    this.trippedUntil = 0;
    this.consecutiveFailures = 0;
    this.lastErrorStatus = null;
    this.lastErrorReason = '';
    this.totalTrips = 0;
  }

  isOpen(now = Date.now()) {
    if (this.trippedPermanently) return true;
    if (this.trippedUntil > 0) {
      if (now < this.trippedUntil) return true;
      this.trippedUntil = 0;
      this.consecutiveFailures = 0;
    }
    return false;
  }

  recordSuccess() {
    if (this.trippedPermanently) return;
    this.consecutiveFailures = 0;
    this.trippedUntil = 0;
    this.lastErrorStatus = null;
    this.lastErrorReason = '';
  }

  recordFailure(errorOrStatus, now = Date.now()) {
    const status =
      typeof errorOrStatus === 'number'
        ? errorOrStatus
        : Number(errorOrStatus?.status || errorOrStatus?.httpStatus || 0);
    const code = String(errorOrStatus?.code || '');
    const msg = String(errorOrStatus?.message || '');

    this.lastErrorStatus = status || null;
    this.lastErrorReason = msg || code || (status ? `HTTP ${status}` : 'TTS_ERROR');

    const isModelUnavailable =
      this.permanentStatuses.has(status) ||
      /MODEL_NOT_FOUND|MODEL_UNAVAILABLE|no longer available|not found/i.test(`${code} ${msg}`);

    if (isModelUnavailable) {
      if (!this.trippedPermanently) this.totalTrips += 1;
      this.trippedPermanently = true;
      return { open: true, permanent: true, reason: this.lastErrorReason };
    }

    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.transientThreshold) {
      this.trippedUntil = now + this.cooldownMs;
      this.totalTrips += 1;
      return { open: true, permanent: false, reason: this.lastErrorReason };
    }

    return { open: false, permanent: false, reason: this.lastErrorReason };
  }

  getDiagnostics(now = Date.now()) {
    return {
      open: this.isOpen(now),
      permanent: this.trippedPermanently,
      consecutiveFailures: this.consecutiveFailures,
      cooldownRemainingMs: this.trippedUntil > now ? this.trippedUntil - now : 0,
      lastErrorStatus: this.lastErrorStatus,
      lastErrorReason: this.lastErrorReason,
      totalTrips: this.totalTrips
    };
  }
}

export const ttsCircuitBreaker = new TtsCircuitBreaker();
