/**
 * BoiPoka Studio v7 — Validated AI Proxy Routes
 */

import express from 'express';

const MAX_PROMPT_CHARS = 24000;
const MAX_SYSTEM_CHARS = 4000;

export function sanitizePublicError(err) {
  const status = Number(err?.httpStatus) || 500;
  const code = err?.code || 'INTERNAL_ERROR';
  let message = String(err?.message || 'Internal server error');
  // Scrub any accidental secret leakage
  message = message
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED]')
    .replace(/AQ\.[0-9A-Za-z\-_]{10,}/g, '[REDACTED]');

  if (status >= 500 && code === 'INTERNAL_ERROR') {
    message = 'Unexpected server error processing AI request.';
  }
  return { status, code, message };
}

export function createAiRouter(providerEntry) {
  const router = express.Router();
  const { name: providerName, service } = providerEntry;

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      provider: providerName,
      configured: service.isConfigured(),
      defaultModel: service.defaultModel
    });
  });

  router.get('/ai/models', async (_req, res) => {
    try {
      const models = await service.listModels();
      res.json({ ok: true, provider: providerName, models });
    } catch (err) {
      const safe = sanitizePublicError(err);
      res.status(safe.status).json({ ok: false, code: safe.code, error: safe.message });
    }
  });

  router.post('/ai/test', async (req, res) => {
    try {
      const model = typeof req.body?.model === 'string' ? req.body.model.slice(0, 80) : null;
      const result = await service.generate({
        model,
        thinkingSpeed: 'fast',
        systemInstruction: 'Respond with ONLY the natural literary Bengali translation.',
        userPrompt: 'Translate: "both the noor of my eyes"',
        temperature: 0.2
      });
      res.json({
        ok: true,
        provider: result.provider,
        model: result.model,
        latencyMs: result.latencyMs,
        sampleOutput: result.text
      });
    } catch (err) {
      const safe = sanitizePublicError(err);
      res.status(safe.status).json({ ok: false, code: safe.code, error: safe.message });
    }
  });

  router.post('/ai/generate', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ ok: false, code: 'INVALID_BODY', error: 'JSON request body required.' });
    }

    const userPrompt = typeof body.userPrompt === 'string' ? body.userPrompt.trim() : '';
    const systemInstruction = typeof body.systemInstruction === 'string' ? body.systemInstruction.trim() : '';

    if (!userPrompt) {
      return res.status(400).json({ ok: false, code: 'MISSING_PROMPT', error: 'userPrompt is required.' });
    }
    if (userPrompt.length > MAX_PROMPT_CHARS || systemInstruction.length > MAX_SYSTEM_CHARS) {
      return res.status(413).json({
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        error: `Prompt exceeds maximum allowed size (${MAX_PROMPT_CHARS} chars).`
      });
    }

    const model = typeof body.model === 'string' ? body.model.slice(0, 80) : null;
    const thinkingSpeed = ['fast', 'balanced', 'deep'].includes(body.thinkingSpeed) ? body.thinkingSpeed : 'fast';
    const responseSchema = body.responseSchema && typeof body.responseSchema === 'object' ? body.responseSchema : null;
    const temperature = body.temperature ?? 0.25;

    try {
      const result = await service.generate({
        model,
        thinkingSpeed,
        systemInstruction,
        userPrompt,
        responseSchema,
        temperature
      });
      return res.json({
        ok: true,
        provider: result.provider,
        model: result.model,
        latencyMs: result.latencyMs,
        text: result.text,
        data: result.data
      });
    } catch (err) {
      const safe = sanitizePublicError(err);
      return res.status(safe.status).json({ ok: false, code: safe.code, error: safe.message });
    }
  });

  // Server-side TTS proxy to avoid browser Referer / Tracking Prevention blocks on Cloud TTS
  router.get('/tts', async (req, res) => {
    const q = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
    const lang = req.query?.lang === 'en' ? 'en' : 'bn';
    if (!q || q.length > 300) {
      return res.status(400).json({ ok: false, error: 'Query "q" must be 1-300 characters.' });
    }

    const candidates = [
      `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${lang}&q=${encodeURIComponent(q)}`,
      `https://translate.google.com/translate_tts?ie=UTF-8&client=gtx&tl=${lang}&q=${encodeURIComponent(q)}`
    ];

    for (const url of candidates) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const upstream = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: ctrl.signal
        });
        clearTimeout(timer);
        if (upstream.ok) {
          const buf = Buffer.from(await upstream.arrayBuffer());
          if (buf.length > 0) {
            res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            return res.send(buf);
          }
        }
      } catch {
        clearTimeout(timer);
      }
    }

    return res.status(502).json({ ok: false, error: 'Upstream TTS unavailable.' });
  });

  return router;
}
