/**
 * BoiPoka Studio v7 — Server-Side Gemini AI Provider Service
 * Keeps GEMINI_API_KEY strictly on the server; handles thinkingConfig, retries, timeouts, and safe errors.
 */

const noThinkingModels = new Set();

export function normalizeModelId(id) {
  return String(id || '').trim().replace(/^models\//i, '');
}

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

  if (id.includes('gemini-3') || id.includes('gemini-4') || id.includes('-latest')) {
    if (speedMode === 'deep') return { thinkingLevel: 'high' };
    if (speedMode === 'balanced') return { thinkingLevel: 'low' };
    if (id.includes('flash-lite') || id === 'gemini-3-flash-preview' || id === 'gemini-flash-latest') {
      return { thinkingLevel: 'minimal' };
    }
    return { thinkingLevel: 'low' };
  }
  return null;
}

export class GeminiServerService {
  constructor(config = {}) {
    this.apiKey = String(
      config.apiKey !== undefined ? config.apiKey : process.env.GEMINI_API_KEY ?? ''
    ).trim();
    this.defaultModel = normalizeModelId(config.defaultModel || process.env.DEFAULT_AI_MODEL || 'gemini-3.5-flash-lite');
    this.timeoutMs = Number(config.timeoutMs || process.env.AI_REQUEST_TIMEOUT_MS || 45000);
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
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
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
        .filter((m) => m.id.startsWith('gemini-'));
    } finally {
      clearTimeout(timer);
    }
  }

  async generate({
    model = null,
    thinkingSpeed = 'fast',
    systemInstruction = '',
    userPrompt = '',
    responseSchema = null,
    temperature = 0.25,
    skipThinking = false
  }) {
    if (!this.isConfigured()) {
      const err = new Error('Server GEMINI_API_KEY is not configured in environment variables.');
      err.httpStatus = 503;
      err.code = 'BACKEND_NOT_CONFIGURED';
      throw err;
    }

    const targetModel = normalizeModelId(model || this.defaultModel);
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent`;

    const generationConfig = {
      temperature: Math.max(0, Math.min(1.5, Number(temperature) || 0.25))
    };

    if (!skipThinking) {
      const thinkingCfg = buildThinkingConfig(targetModel, thinkingSpeed);
      if (thinkingCfg) generationConfig.thinkingConfig = thinkingCfg;
    }

    if (responseSchema && typeof responseSchema === 'object') {
      generationConfig.responseMimeType = 'application/json';
      generationConfig.responseSchema = responseSchema;
    }

    const payload = {
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig
    };
    if (systemInstruction) {
      payload.systemInstruction = { parts: [{ text: systemInstruction }] };
    }

    const startTs = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);

    try {
      const res = await fetch(endpoint, {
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
            responseSchema,
            temperature,
            skipThinking: true
          });
        }

        const err = new Error(apiMsg);
        err.httpStatus = res.status;
        err.code = apiErr.status || 'UPSTREAM_ERROR';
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
      if (!responseSchema) {
        return { text: textPart.trim(), data: null, model: targetModel, provider: 'gemini', latencyMs };
      }

      const cleanedJson = textPart
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const data = JSON.parse(cleanedJson);
      return { text: textPart.trim(), data, model: targetModel, provider: 'gemini', latencyMs };
    } catch (err) {
      if (err?.name === 'AbortError') {
        const timeoutErr = new Error('AI request timed out on server.');
        timeoutErr.httpStatus = 504;
        timeoutErr.code = 'UPSTREAM_TIMEOUT';
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}
