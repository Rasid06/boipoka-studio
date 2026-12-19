/**
 * BoiPoka Studio v13 — Server-Side Gemini AI Provider Service
 * Keeps GEMINI_API_KEY strictly on the server; enforces verified models, maxOutputTokens,
 * thinkingConfig, timeouts, and sanitized upstream errors.
 */

import { DEFAULT_APPROVED_GEMINI_MODELS, normalizeModelId, parseAllowedModels } from '../middleware/abuseControl.js';

export { normalizeModelId };

const noThinkingModels = new Set();

export function buildThinkingConfig(modelId, speedMode = 'fast') {
  const id = normalizeModelId(modelId).toLowerCase();
  if (!id || noThinkingModels.has(id)) return null;
  if (id.includes('embedding') || id.includes('imagen') || id.includes('tts') || id.includes('aqa')) return null;

  if (id.includes('gemini-2.5')) {
    if (id.includes('pro')) {
      if (speedMode === 'fast') return { thinkingBudget: 128 };
      if (speedMode === 'balanced') return { thinkingBudget: 1024 };
      return null;
    }
    if (speedMode === 'fast') return { thinkingBudget: 0 };
    if (speedMode === 'balanced') return { thinkingBudget: 1024 };
    return null;
  }

  return null;
}

function parseStructuredJsonOutput(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (firstErr) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw firstErr;
  }
}

export class GeminiServerService {
  constructor(config = {}) {
    this.apiKey = String(
      config.apiKey !== undefined ? config.apiKey : process.env.GEMINI_API_KEY ?? ''
    ).trim();
    this.allowedModels = config.allowedModels instanceof Set
      ? config.allowedModels
      : parseAllowedModels(config.allowedModels);
    const candidateDefault = normalizeModelId(
      config.defaultModel || process.env.DEFAULT_AI_MODEL || 'gemini-3.5-flash-lite'
    );
    this.defaultModel = this.allowedModels.has(candidateDefault)
      ? candidateDefault
      : (this.allowedModels.values().next().value || DEFAULT_APPROVED_GEMINI_MODELS[0]);
    this.timeoutMs = Math.max(500, Number(config.timeoutMs || process.env.AI_REQUEST_TIMEOUT_MS || 45000) || 45000);
    this.maxOutputTokens = Math.max(64, Number(config.maxOutputTokens || process.env.AI_MAX_OUTPUT_TOKENS || 2048) || 2048);
    this.fetchImpl = config.fetchImpl || globalThis.fetch;
  }

  isConfigured() {
    return Boolean(this.apiKey && this.apiKey !== 'your_gemini_api_key_here');
  }

  async listModels() {
    if (!this.isConfigured()) {
      const err = new Error('Server GEMINI_API_KEY is not configured.');
      err.httpStatus = 503;
      err.code = 'BACKEND_NOT_CONFIGURED';
      throw err;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
        method: 'GET',
        headers: { 'x-goog-api-key': this.apiKey },
        signal: ctrl.signal
      });
      const body = await res.json();
      if (!res.ok) {
        const err = new Error(body?.error?.message || `Upstream error HTTP ${res.status}`);
        err.httpStatus = res.status;
        err.code = body?.error?.status || 'UPSTREAM_ERROR';
        throw err;
      }

      return (body.models || [])
        .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => ({
          id: normalizeModelId(m.name),
          displayName: m.displayName || normalizeModelId(m.name)
        }))
        .filter((m) => this.allowedModels.has(m.id));
    } catch (err) {
      if (err?.name === 'AbortError') {
        const timeoutErr = new Error('AI model list request timed out on server.');
        timeoutErr.httpStatus = 504;
        timeoutErr.code = 'UPSTREAM_TIMEOUT';
        throw timeoutErr;
      }
      if (!err?.httpStatus) {
        const netErr = new Error('AI provider is temporarily unreachable.');
        netErr.httpStatus = 503;
        netErr.code = 'UPSTREAM_UNAVAILABLE';
        throw netErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async generate({
    model = null,
    thinkingSpeed = 'fast',
    systemInstruction = '',
    userPrompt = '',
    inlineImage = null,
    responseSchema = null,
    temperature = 0.25,
    maxOutputTokens = null,
    skipThinking = false,
    triedModels = null
  }) {
    if (!this.isConfigured()) {
      const err = new Error('Server GEMINI_API_KEY is not configured in environment variables.');
      err.httpStatus = 503;
      err.code = 'BACKEND_NOT_CONFIGURED';
      throw err;
    }

    const targetModel = normalizeModelId(model || this.defaultModel);
    if (!this.allowedModels.has(targetModel)) {
      const err = new Error(`Model "${targetModel}" is not allowed.`);
      err.httpStatus = 400;
      err.code = 'INVALID_MODEL';
      throw err;
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent`;
    const clampedOut = Math.max(
      1,
      Math.min(Number(maxOutputTokens) || this.maxOutputTokens, this.maxOutputTokens)
    );

    const generationConfig = {
      temperature: Math.max(0, Math.min(1.5, Number(temperature) || 0.25)),
      maxOutputTokens: clampedOut
    };

    if (!skipThinking) {
      const thinkingCfg = buildThinkingConfig(targetModel, thinkingSpeed);
      if (thinkingCfg) generationConfig.thinkingConfig = thinkingCfg;
    }

    if (responseSchema && typeof responseSchema === 'object') {
      generationConfig.responseMimeType = 'application/json';
      generationConfig.responseSchema = responseSchema;
    }

    const userParts = [];
    if (inlineImage && inlineImage.mimeType && inlineImage.data) {
      userParts.push({
        inlineData: {
          mimeType: String(inlineImage.mimeType),
          data: String(inlineImage.data)
        }
      });
    }
    userParts.push({ text: userPrompt });

    const payload = {
      contents: [{ role: 'user', parts: userParts }],
      generationConfig
    };
    if (systemInstruction) {
      payload.systemInstruction = { parts: [{ text: systemInstruction }] };
    }

    const startTs = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);

    try {
      const res = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal
      });

      const rawText = await res.text();
      let parsed = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      if (!res.ok) {
        const apiErr = parsed?.error || {};
        const apiMsg = apiErr.message || `Upstream Gemini request failed (HTTP ${res.status})`;

        if (!skipThinking && res.status === 400 && /thinking/i.test(apiMsg)) {
          noThinkingModels.add(targetModel.toLowerCase());
          return this.generate({
            model: targetModel,
            thinkingSpeed,
            systemInstruction,
            userPrompt,
            inlineImage,
            responseSchema,
            temperature,
            maxOutputTokens: clampedOut,
            skipThinking: true,
            triedModels
          });
        }

        // Auto-fallback on 404 deprecated/unavailable model (e.g., cached gemini-2.5-flash for new API keys)
        if (res.status === 404 || (res.status === 400 && /no longer available|not found/i.test(apiMsg))) {
          const seen = triedModels instanceof Set ? new Set(triedModels) : new Set();
          seen.add(targetModel);
          const fallbacks = [this.defaultModel, 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash'];
          const nextModel = fallbacks.find((m) => m && this.allowedModels.has(m) && !seen.has(m));
          if (nextModel) {
            return this.generate({
              model: nextModel,
              thinkingSpeed,
              systemInstruction,
              userPrompt,
              inlineImage,
              responseSchema,
              temperature,
              maxOutputTokens: clampedOut,
              skipThinking: false,
              triedModels: seen
            });
          }
        }

        const err = new Error(apiMsg);
        err.httpStatus = res.status;
        err.code = apiErr.status || (res.status === 503 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR');
        throw err;
      }

      const textPart = parsed?.candidates?.[0]?.content?.parts?.find((p) => typeof p.text === 'string')?.text;
      if (!textPart) {
        const err = new Error('AI provider returned an empty response.');
        err.httpStatus = 502;
        err.code = 'EMPTY_UPSTREAM_RESPONSE';
        throw err;
      }

      const latencyMs = Date.now() - startTs;
      const estimatedOutputTokens = Math.ceil(textPart.length / 4);
      if (!responseSchema) {
        return {
          text: textPart.trim(),
          data: null,
          model: targetModel,
          provider: 'gemini',
          latencyMs,
          estimatedOutputTokens
        };
      }

      const data = parseStructuredJsonOutput(textPart);
      return {
        text: textPart.trim(),
        data,
        model: targetModel,
        provider: 'gemini',
        latencyMs,
        estimatedOutputTokens
      };
    } catch (err) {
      if (err?.name === 'AbortError') {
        const timeoutErr = new Error('AI request timed out on server.');
        timeoutErr.httpStatus = 504;
        timeoutErr.code = 'UPSTREAM_TIMEOUT';
        throw timeoutErr;
      }
      if (!err?.httpStatus) {
        const unavailableErr = new Error('Upstream AI service is currently unreachable.');
        unavailableErr.httpStatus = 503;
        unavailableErr.code = 'UPSTREAM_UNAVAILABLE';
        throw unavailableErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Stream token deltas from Gemini streamGenerateContent?alt=sse with clean 404/thinking fallbacks.
   */
  async generateStream(options = {}, onDelta = null) {
    const {
      model = null,
      thinkingSpeed = 'fast',
      systemInstruction = '',
      userPrompt = '',
      inlineImage = null,
      responseSchema = null,
      temperature = 0.25,
      maxOutputTokens = null,
      skipThinking = false,
      triedModels = null
    } = options;

    if (!this.isConfigured()) {
      const err = new Error('Server GEMINI_API_KEY is not configured in environment variables.');
      err.httpStatus = 503;
      err.code = 'BACKEND_NOT_CONFIGURED';
      throw err;
    }

    const targetModel = normalizeModelId(model || this.defaultModel);
    if (!this.allowedModels.has(targetModel)) {
      const err = new Error(`Model "${targetModel}" is not allowed.`);
      err.httpStatus = 400;
      err.code = 'INVALID_MODEL';
      throw err;
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:streamGenerateContent?alt=sse`;
    const clampedOut = Math.max(
      1,
      Math.min(Number(maxOutputTokens) || this.maxOutputTokens, this.maxOutputTokens)
    );

    const generationConfig = {
      temperature: Math.max(0, Math.min(1.5, Number(temperature) || 0.25)),
      maxOutputTokens: clampedOut
    };
    if (!skipThinking) {
      const thinkingCfg = buildThinkingConfig(targetModel, thinkingSpeed);
      if (thinkingCfg) generationConfig.thinkingConfig = thinkingCfg;
    }
    if (responseSchema && typeof responseSchema === 'object') {
      generationConfig.responseMimeType = 'application/json';
      generationConfig.responseSchema = responseSchema;
    }

    const userParts = [];
    if (inlineImage && inlineImage.mimeType && inlineImage.data) {
      userParts.push({
        inlineData: {
          mimeType: String(inlineImage.mimeType),
          data: String(inlineImage.data)
        }
      });
    }
    userParts.push({ text: userPrompt });

    const payload = {
      contents: [{ role: 'user', parts: userParts }],
      generationConfig
    };
    if (systemInstruction) {
      payload.systemInstruction = { parts: [{ text: systemInstruction }] };
    }

    const startTs = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);

    try {
      const res = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal
      });

      if (!res.ok) {
        const rawErr = await res.text();
        let parsedErr = null;
        try {
          parsedErr = rawErr ? JSON.parse(rawErr) : null;
        } catch {
          parsedErr = null;
        }
        const apiErr = parsedErr?.error || {};
        const apiMsg = apiErr.message || `Upstream Gemini stream failed (HTTP ${res.status})`;

        if (!skipThinking && res.status === 400 && /thinking/i.test(apiMsg)) {
          noThinkingModels.add(targetModel.toLowerCase());
          return this.generateStream({ ...options, model: targetModel, skipThinking: true }, onDelta);
        }

        if (res.status === 404 || (res.status === 400 && /no longer available|not found/i.test(apiMsg))) {
          const seen = triedModels instanceof Set ? new Set(triedModels) : new Set();
          seen.add(targetModel);
          const fallbacks = [this.defaultModel, 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash'];
          const nextModel = fallbacks.find((m) => m && this.allowedModels.has(m) && !seen.has(m));
          if (nextModel) {
            return this.generateStream({ ...options, model: nextModel, skipThinking: false, triedModels: seen }, onDelta);
          }
        }

        const err = new Error(apiMsg);
        err.httpStatus = res.status;
        err.code = apiErr.status || (res.status === 503 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR');
        throw err;
      }

      if (!res.body || typeof res.body.getReader !== 'function') {
        const fallback = await this.generate({ ...options, model: targetModel });
        if (typeof onDelta === 'function' && fallback.text) onDelta(fallback.text);
        return fallback;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let fullText = '';

      const processSseLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') return;
        try {
          const evt = JSON.parse(jsonStr);
          const delta =
            evt?.candidates?.[0]?.content?.parts
              ?.map((p) => (typeof p.text === 'string' ? p.text : ''))
              .join('') || '';
          if (delta) {
            fullText += delta;
            if (typeof onDelta === 'function') onDelta(delta, fullText);
          }
        } catch {
          // Skip incomplete SSE chunk
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          sseBuffer += decoder.decode();
          if (sseBuffer.trim()) {
            for (const tailLine of sseBuffer.split(/\r?\n/)) {
              processSseLine(tailLine);
            }
          }
          break;
        }
        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split(/\r?\n/);
        sseBuffer = lines.pop() || '';
        for (const line of lines) {
          processSseLine(line);
        }
      }

      if (!fullText.trim()) {
        return this.generate({ ...options, model: targetModel, skipThinking, triedModels });
      }

      const latencyMs = Date.now() - startTs;
      const estimatedOutputTokens = Math.ceil(fullText.length / 4);
      let data = null;
      if (responseSchema) {
        try {
          data = parseStructuredJsonOutput(fullText);
        } catch {
          // If SSE truncated structured JSON, recover transparently via single-shot generate()
          return this.generate({ ...options, model: targetModel, skipThinking, triedModels });
        }
      }

      return {
        text: fullText.trim(),
        data,
        model: targetModel,
        provider: 'gemini',
        latencyMs,
        estimatedOutputTokens
      };
    } catch (err) {
      if (err?.name === 'AbortError') {
        const timeoutErr = new Error('AI stream request timed out on server.');
        timeoutErr.httpStatus = 504;
        timeoutErr.code = 'UPSTREAM_TIMEOUT';
        throw timeoutErr;
      }
      if (!err?.httpStatus) {
        const unavailableErr = new Error('Upstream AI service is currently unreachable.');
        unavailableErr.httpStatus = 503;
        unavailableErr.code = 'UPSTREAM_UNAVAILABLE';
        throw unavailableErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}
