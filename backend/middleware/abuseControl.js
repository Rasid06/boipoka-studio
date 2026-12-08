/**
 * BoiPoka Studio v13 — No-Login Proxy Abuse Controls, Signed Anonymous Sessions & Request Validation
 */

import crypto from 'node:crypto';

export const DEFAULT_APPROVED_GEMINI_MODELS = Object.freeze([
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-flash-latest',
  'gemini-pro-latest',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.1-pro-preview',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro'
]);

function parsePositiveInt(val, fallback) {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function normalizeModelId(id) {
  return String(id || '').trim().replace(/^models\//i, '');
}

export function parseAllowedModels(overrideList = null) {
  const raw = Array.isArray(overrideList)
    ? overrideList.join(',')
    : String(overrideList ?? process.env.ALLOWED_GEMINI_MODELS ?? '');
  const list = raw
    .split(',')
    .map((s) => normalizeModelId(s))
    .filter(Boolean);
  return new Set(list.length > 0 ? list : DEFAULT_APPROVED_GEMINI_MODELS);
}

export function estimateTokens(text) {
  const str = String(text || '');
  return str ? Math.ceil(str.length / 4) : 0;
}

function parseCookies(headerValue) {
  const cookies = {};
  if (!headerValue) return cookies;
  const parts = String(headerValue).split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function signSessionId(sid, secret) {
  const sig = crypto.createHmac('sha256', secret).update(sid).digest('hex');
  return `${sid}.${sig}`;
}

function verifySignedToken(token, secret) {
  if (typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const sid = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^[a-f0-9]{32}$/.test(sid) || !/^[a-f0-9]{64}$/.test(sig)) return null;

  const expected = crypto.createHmac('sha256', secret).update(sid).digest('hex');
  const a = Buffer.from(sig, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return null;
  return crypto.timingSafeEqual(a, b) ? sid : null;
}

export function createAnonymousSessionMiddleware(options = {}) {
  const cookieName = options.cookieName || 'bp_anon_sid';
  const rawSecret = options.sessionSecret ?? process.env.SESSION_COOKIE_SECRET ?? '';
  const secret =
    rawSecret && rawSecret !== 'replace_with_random_32_char_secret'
      ? String(rawSecret)
      : crypto.randomBytes(32).toString('hex');

  return function anonymousSessionMiddleware(req, res, next) {
    const cookies = parseCookies(req.headers?.cookie);
    const verifiedSid = verifySignedToken(cookies[cookieName], secret);
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';

    if (verifiedSid) {
      req.anonSession = {
        sessionId: verifiedSid,
        verifiedCookie: true,
        trackingKey: `sid:${verifiedSid}`
      };
      return next();
    }

    const freshSid = crypto.randomBytes(16).toString('hex');
    const signedToken = signSessionId(freshSid, secret);
    const isHttps = Boolean(req.secure || req.headers?.['x-forwarded-proto'] === 'https');
    const attrs = [
      `${cookieName}=${encodeURIComponent(signedToken)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      'Max-Age=86400'
    ];
    if (isHttps) attrs.push('Secure');
    res.append('Set-Cookie', attrs.join('; '));

    // Clients without a verified signed cookie share an IP-scoped fallback bucket
    // so omitting/tampering cookies never mints unlimited daily quotas.
    req.anonSession = {
      sessionId: freshSid,
      verifiedCookie: false,
      trackingKey: `ip:${clientIp}`
    };
    return next();
  };
}

export class AiAbuseGuard {
  constructor(config = {}) {
    this.sessionDailyCap = parsePositiveInt(
      config.sessionDailyCap ?? process.env.SESSION_DAILY_REQUEST_CAP,
      120
    );
    this.globalDailyRequestCap = parsePositiveInt(
      config.globalDailyRequestCap ?? process.env.GLOBAL_DAILY_REQUEST_CAP,
      2000
    );
    this.globalDailyTokenBudget = parsePositiveInt(
      config.globalDailyTokenBudget ?? process.env.GLOBAL_DAILY_TOKEN_BUDGET,
      1500000
    );
    this.maxConcurrent = parsePositiveInt(
      config.maxConcurrent ?? process.env.AI_MAX_CONCURRENT_REQUESTS,
      6
    );
    this.maxPromptChars = parsePositiveInt(
      config.maxPromptChars ?? process.env.AI_MAX_PROMPT_CHARS,
      12000
    );
    this.maxSystemChars = parsePositiveInt(
      config.maxSystemChars ?? process.env.AI_MAX_SYSTEM_CHARS,
      3000
    );
    this.maxInputTokens = parsePositiveInt(
      config.maxInputTokens ?? process.env.AI_MAX_INPUT_TOKENS,
      4000
    );
    this.maxOutputTokens = parsePositiveInt(
      config.maxOutputTokens ?? process.env.AI_MAX_OUTPUT_TOKENS,
      2048
    );

    this.dayKey = this._currentUtcDay();
    this.sessionCounts = new Map();
    this.globalRequests = 0;
    this.globalTokens = 0;
    this.activeCount = 0;
  }

  _currentUtcDay() {
    return new Date().toISOString().slice(0, 10);
  }

  _rolloverIfNeeded() {
    const today = this._currentUtcDay();
    if (today !== this.dayKey) {
      this.dayKey = today;
      this.sessionCounts.clear();
      this.globalRequests = 0;
      this.globalTokens = 0;
    }
  }

  getLimitsSummary() {
    this._rolloverIfNeeded();
    return {
      sessionDailyCap: this.sessionDailyCap,
      globalDailyRequestCap: this.globalDailyRequestCap,
      globalDailyTokenBudget: this.globalDailyTokenBudget,
      maxConcurrent: this.maxConcurrent,
      maxPromptChars: this.maxPromptChars,
      maxSystemChars: this.maxSystemChars,
      maxInputTokens: this.maxInputTokens,
      maxOutputTokens: this.maxOutputTokens
    };
  }

  acquireQuotaSlot({ trackingKey, inputTokens = 0, reservedOutputTokens = 0 }) {
    this._rolloverIfNeeded();

    if (this.activeCount >= this.maxConcurrent) {
      return {
        ok: false,
        status: 429,
        code: 'CONCURRENCY_LIMIT_EXCEEDED',
        error: 'Too many simultaneous AI requests. Please retry in a few seconds.'
      };
    }

    const prevSession = this.sessionCounts.get(trackingKey) || 0;
    if (prevSession >= this.sessionDailyCap) {
      return {
        ok: false,
        status: 429,
        code: 'SESSION_QUOTA_EXCEEDED',
        error: `Daily anonymous session AI quota (${this.sessionDailyCap} requests/day) reached. Switch to Instant mode or try again tomorrow.`
      };
    }

    if (this.globalRequests >= this.globalDailyRequestCap) {
      return {
        ok: false,
        status: 429,
        code: 'GLOBAL_QUOTA_EXCEEDED',
        error: 'Daily server AI request budget reached. Switch to Instant mode or try again tomorrow.'
      };
    }

    const totalEstimated = Math.max(1, inputTokens + reservedOutputTokens);
    if (this.globalTokens + totalEstimated > this.globalDailyTokenBudget) {
      return {
        ok: false,
        status: 429,
        code: 'GLOBAL_TOKEN_BUDGET_EXCEEDED',
        error: 'Daily server AI token budget reached. Switch to Instant mode or try again tomorrow.'
      };
    }

    this.activeCount += 1;
    this.sessionCounts.set(trackingKey, prevSession + 1);
    this.globalRequests += 1;
    this.globalTokens += totalEstimated;

    let released = false;
    return {
      ok: true,
      release: (actualOutputTokens = null) => {
        if (released) return;
        released = true;
        this.activeCount = Math.max(0, this.activeCount - 1);
        if (actualOutputTokens !== null && Number.isFinite(actualOutputTokens)) {
          const delta = reservedOutputTokens - Math.max(0, Math.min(reservedOutputTokens, actualOutputTokens));
          if (delta > 0) {
            this.globalTokens = Math.max(0, this.globalTokens - delta);
          }
        }
      }
    };
  }
}

export function validateModelSelection(rawModel, allowedModels, defaultModel) {
  if (rawModel === undefined || rawModel === null || rawModel === '') {
    return { ok: true, model: normalizeModelId(defaultModel) };
  }
  if (typeof rawModel !== 'string') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_MODEL',
      error: 'Model must be a string identifier.'
    };
  }
  const normalized = normalizeModelId(rawModel);
  if (!normalized || normalized.length > 80 || !/^[a-z0-9][a-z0-9._-]*$/i.test(normalized) || !allowedModels.has(normalized)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_MODEL',
      error: `Model "${normalized || '(empty)'}" is not in the server's approved Gemini allowlist.`
    };
  }
  return { ok: true, model: normalized };
}

export function validateGenerateRequest(body, limits, allowedModels, defaultModel) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, code: 'INVALID_BODY', error: 'JSON object request body is required.' };
  }

  if (typeof body.userPrompt !== 'string' || !body.userPrompt.trim()) {
    return { ok: false, status: 400, code: 'MISSING_PROMPT', error: 'userPrompt must be a non-empty string.' };
  }

  if (body.systemInstruction !== undefined && body.systemInstruction !== null && typeof body.systemInstruction !== 'string') {
    return { ok: false, status: 400, code: 'INVALID_SYSTEM_INSTRUCTION', error: 'systemInstruction must be a string.' };
  }

  const userPrompt = body.userPrompt.trim();
  const systemInstruction = typeof body.systemInstruction === 'string' ? body.systemInstruction.trim() : '';

  if (userPrompt.length > limits.maxPromptChars || systemInstruction.length > limits.maxSystemChars) {
    return {
      ok: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      error: `Input exceeds maximum allowed size (${limits.maxPromptChars} prompt / ${limits.maxSystemChars} system chars).`
    };
  }

  const inputTokens = estimateTokens(userPrompt) + estimateTokens(systemInstruction);
  if (inputTokens > limits.maxInputTokens) {
    return {
      ok: false,
      status: 413,
      code: 'INPUT_TOKEN_LIMIT_EXCEEDED',
      error: `Input exceeds maximum allowed token budget (~${limits.maxInputTokens} tokens).`
    };
  }

  const modelCheck = validateModelSelection(body.model, allowedModels, defaultModel);
  if (!modelCheck.ok) return modelCheck;

  let thinkingSpeed = 'fast';
  if (body.thinkingSpeed !== undefined && body.thinkingSpeed !== null) {
    if (!['fast', 'balanced', 'deep'].includes(body.thinkingSpeed)) {
      return { ok: false, status: 400, code: 'INVALID_THINKING_SPEED', error: 'thinkingSpeed must be fast, balanced, or deep.' };
    }
    thinkingSpeed = body.thinkingSpeed;
  }

  let temperature = 0.25;
  if (body.temperature !== undefined && body.temperature !== null) {
    const t = Number(body.temperature);
    if (!Number.isFinite(t) || t < 0 || t > 1.5) {
      return { ok: false, status: 400, code: 'INVALID_TEMPERATURE', error: 'temperature must be a number between 0 and 1.5.' };
    }
    temperature = t;
  }

  let responseSchema = null;
  if (body.responseSchema !== undefined && body.responseSchema !== null) {
    if (typeof body.responseSchema !== 'object' || Array.isArray(body.responseSchema)) {
      return { ok: false, status: 400, code: 'INVALID_RESPONSE_SCHEMA', error: 'responseSchema must be a plain JSON object.' };
    }
    if (JSON.stringify(body.responseSchema).length > 8192) {
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'responseSchema exceeds maximum allowed size.' };
    }
    responseSchema = body.responseSchema;
  }

  let requestedOutputTokens = limits.maxOutputTokens;
  if (body.maxOutputTokens !== undefined && body.maxOutputTokens !== null) {
    const out = Number(body.maxOutputTokens);
    if (!Number.isFinite(out) || out < 1) {
      return { ok: false, status: 400, code: 'INVALID_MAX_OUTPUT_TOKENS', error: 'maxOutputTokens must be a positive number.' };
    }
    requestedOutputTokens = Math.min(Math.floor(out), limits.maxOutputTokens);
  }

  return {
    ok: true,
    value: {
      model: modelCheck.model,
      userPrompt,
      systemInstruction,
      thinkingSpeed,
      temperature,
      responseSchema,
      maxOutputTokens: requestedOutputTokens,
      inputTokens
    }
  };
}
