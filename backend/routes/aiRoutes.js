/**
 * BoiPoka Studio v13 — Validated, Quota-Protected AI Proxy Routes
 */

import express from 'express';
import {
  AiAbuseGuard,
  estimateTokens,
  parseAllowedModels,
  validateGenerateRequest,
  validateModelSelection
} from '../middleware/abuseControl.js';
import { DEFAULT_NEURAL_VOICE, defaultNeuralTtsService } from '../services/neuralTtsService.js';

export function sanitizePublicError(err) {
  const status = Number(err?.httpStatus) || 500;
  const code = err?.code || 'INTERNAL_ERROR';
  let message = String(err?.message || 'Internal server error');
  // Scrub any accidental secret leakage
  message = message
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED]')
    .replace(/AQ\.[0-9A-Za-z\-_]{10,}/g, '[REDACTED]')
    .replace(/Bearer\s+[0-9A-Za-z\-._~+/]+=*/gi, 'Bearer [REDACTED]');

  if (status >= 500 && code === 'INTERNAL_ERROR') {
    message = 'Unexpected server error processing AI request.';
  }
  return { status, code, message };
}

export function createAiRouter(providerEntry, options = {}) {
  const router = express.Router();
  const { name: providerName, service } = providerEntry;
  const abuseGuard = options.abuseGuard || new AiAbuseGuard();
  const neuralTtsService = options.neuralTtsService || defaultNeuralTtsService;
  const allowedModels =
    options.allowedModels instanceof Set
      ? options.allowedModels
      : service.allowedModels instanceof Set
        ? service.allowedModels
        : parseAllowedModels();

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      provider: providerName,
      configured: service.isConfigured(),
      defaultModel: service.defaultModel,
      allowedModels: Array.from(allowedModels),
      limits: abuseGuard.getLimitsSummary()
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
    const body = req.body ?? {};
    if (typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ ok: false, code: 'INVALID_BODY', error: 'JSON object request body is required.' });
    }

    const modelCheck = validateModelSelection(body.model, allowedModels, service.defaultModel);
    if (!modelCheck.ok) {
      return res.status(modelCheck.status).json({ ok: false, code: modelCheck.code, error: modelCheck.error });
    }

    const trackingKey = req.anonSession?.trackingKey || `ip:${req.ip || 'unknown'}`;
    const slot = abuseGuard.acquireQuotaSlot({
      trackingKey,
      inputTokens: estimateTokens('Translate: "both the noor of my eyes"') + 16,
      reservedOutputTokens: Math.min(256, abuseGuard.maxOutputTokens)
    });
    if (!slot.ok) {
      return res.status(slot.status).json({ ok: false, code: slot.code, error: slot.error });
    }

    try {
      const result = await service.generate({
        model: modelCheck.model,
        thinkingSpeed: 'fast',
        systemInstruction: 'Respond with ONLY the natural literary Bengali translation.',
        userPrompt: 'Translate: "both the noor of my eyes"',
        temperature: 0.2,
        maxOutputTokens: Math.min(256, abuseGuard.maxOutputTokens)
      });
      slot.release(result.estimatedOutputTokens ?? null);
      return res.json({
        ok: true,
        provider: result.provider,
        model: result.model,
        latencyMs: result.latencyMs,
        sampleOutput: result.text
      });
    } catch (err) {
      slot.release(0);
      const safe = sanitizePublicError(err);
      return res.status(safe.status).json({ ok: false, code: safe.code, error: safe.message });
    }
  });

  router.post('/ai/generate', async (req, res) => {
    const validated = validateGenerateRequest(
      req.body,
      abuseGuard.getLimitsSummary(),
      allowedModels,
      service.defaultModel
    );
    if (!validated.ok) {
      return res.status(validated.status).json({
        ok: false,
        code: validated.code,
        error: validated.error
      });
    }

    const trackingKey = req.anonSession?.trackingKey || `ip:${req.ip || 'unknown'}`;
    const slot = abuseGuard.acquireQuotaSlot({
      trackingKey,
      inputTokens: validated.value.inputTokens,
      reservedOutputTokens: validated.value.maxOutputTokens
    });
    if (!slot.ok) {
      return res.status(slot.status).json({
        ok: false,
        code: slot.code,
        error: slot.error
      });
    }

    try {
      const result = await service.generate({
        model: validated.value.model,
        thinkingSpeed: validated.value.thinkingSpeed,
        systemInstruction: validated.value.systemInstruction,
        userPrompt: validated.value.userPrompt,
        responseSchema: validated.value.responseSchema,
        temperature: validated.value.temperature,
        maxOutputTokens: validated.value.maxOutputTokens
      });
      slot.release(result.estimatedOutputTokens ?? null);
      return res.json({
        ok: true,
        provider: result.provider,
        model: result.model,
        latencyMs: result.latencyMs,
        text: result.text,
        data: result.data
      });
    } catch (err) {
      slot.release(0);
      const safe = sanitizePublicError(err);
      return res.status(safe.status).json({ ok: false, code: safe.code, error: safe.message });
    }
  });

  // Multimodal Printed Book & Study Note Vision OCR + Translation endpoint
  router.post('/ai/vision', async (req, res) => {
    const body = req.body ?? {};
    if (typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ ok: false, code: 'INVALID_BODY', error: 'JSON object request body is required.' });
    }

    const mimeType = String(body.mimeType || '').trim().toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_IMAGE_MIME',
        error: 'Supported image formats are JPEG, PNG, and WEBP.'
      });
    }

    const rawBase64 = String(body.imageBase64 || '').replace(/^data:image\/[a-z+]+;base64,/i, '').trim();
    if (!rawBase64 || rawBase64.length < 32) {
      return res.status(400).json({ ok: false, code: 'EMPTY_IMAGE', error: 'Image payload is missing or empty.' });
    }
    if (rawBase64.length > 3_800_000) {
      return res.status(413).json({
        ok: false,
        code: 'IMAGE_TOO_LARGE',
        error: 'Compressed image payload exceeds 3.5 MB limit.'
      });
    }

    const modelCheck = validateModelSelection(body.model, allowedModels, service.defaultModel);
    if (!modelCheck.ok) {
      return res.status(modelCheck.status).json({ ok: false, code: modelCheck.code, error: modelCheck.error });
    }

    const targetLanguage = String(body.targetLanguage || 'bn').slice(0, 24);
    const targetLanguageName = String(body.targetLanguageName || 'Bangla (বাংলা)').slice(0, 64);

    const trackingKey = req.anonSession?.trackingKey || `ip:${req.ip || 'unknown'}`;
    const slot = abuseGuard.acquireQuotaSlot({
      trackingKey,
      inputTokens: 650,
      reservedOutputTokens: Math.min(2048, abuseGuard.maxOutputTokens)
    });
    if (!slot.ok) {
      return res.status(slot.status).json({ ok: false, code: slot.code, error: slot.error });
    }

    try {
      const result = await service.generate({
        model: modelCheck.model,
        thinkingSpeed: 'fast',
        systemInstruction: `You are BoiPoka Studio v13 Printed Book & Study Note Vision Reader. Accurately transcribe all visible printed or handwritten text from the image, identify its language, translate it into natural literary ${targetLanguageName} [${targetLanguage}], provide a brief literary/contextual study note in ${targetLanguageName}, and extract up to 6 key vocabulary words with ${targetLanguageName} meanings.`,
        userPrompt: `Extract text, detect source language, translate into ${targetLanguageName} [${targetLanguage}], add contextual notes, and list key vocabulary. Return strict JSON.`,
        inlineImage: {
          mimeType,
          data: rawBase64
        },
        responseSchema: {
          type: 'OBJECT',
          properties: {
            detectedLanguage: { type: 'STRING' },
            extractedText: { type: 'STRING' },
            translation: { type: 'STRING' },
            notes: { type: 'STRING' },
            vocabulary: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  word: { type: 'STRING' },
                  pos: { type: 'STRING' },
                  meaning: { type: 'STRING' }
                },
                required: ['word', 'meaning']
              }
            }
          },
          required: ['detectedLanguage', 'extractedText', 'translation']
        },
        temperature: 0.2,
        maxOutputTokens: Math.min(2048, abuseGuard.maxOutputTokens)
      });
      slot.release(result.estimatedOutputTokens ?? null);
      return res.json({
        ok: true,
        provider: result.provider,
        model: result.model,
        latencyMs: result.latencyMs,
        text: result.text,
        data: result.data
      });
    } catch (err) {
      slot.release(0);
      const safe = sanitizePublicError(err);
      return res.status(safe.status).json({ ok: false, code: safe.code, error: safe.message });
    }
  });

  // Streaming SSE endpoint for progressive AI translation rendering
  router.post('/ai/stream', async (req, res) => {
    const validated = validateGenerateRequest(
      req.body,
      abuseGuard.getLimitsSummary(),
      allowedModels,
      service.defaultModel
    );
    if (!validated.ok) {
      return res.status(validated.status).json({
        ok: false,
        code: validated.code,
        error: validated.error
      });
    }

    const trackingKey = req.anonSession?.trackingKey || `ip:${req.ip || 'unknown'}`;
    const slot = abuseGuard.acquireQuotaSlot({
      trackingKey,
      inputTokens: validated.value.inputTokens,
      reservedOutputTokens: validated.value.maxOutputTokens
    });
    if (!slot.ok) {
      return res.status(slot.status).json({ ok: false, code: slot.code, error: slot.error });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    const writeEvent = (payload) => {
      if (!closed) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const reqOpts = {
        model: validated.value.model,
        thinkingSpeed: validated.value.thinkingSpeed,
        systemInstruction: validated.value.systemInstruction,
        userPrompt: validated.value.userPrompt,
        responseSchema: validated.value.responseSchema,
        temperature: validated.value.temperature,
        maxOutputTokens: validated.value.maxOutputTokens
      };

      const result =
        typeof service.generateStream === 'function'
          ? await service.generateStream(reqOpts, (delta) => writeEvent({ delta }))
          : await service.generate(reqOpts);

      if (typeof service.generateStream !== 'function' && result?.text) {
        writeEvent({ delta: result.text });
      }

      slot.release(result.estimatedOutputTokens ?? null);
      writeEvent({
        done: true,
        ok: true,
        provider: result.provider,
        model: result.model,
        latencyMs: result.latencyMs,
        text: result.text,
        data: result.data
      });
      return res.end();
    } catch (err) {
      slot.release(0);
      const safe = sanitizePublicError(err);
      writeEvent({ done: true, ok: false, status: safe.status, code: safe.code, error: safe.message });
      return res.end();
    }
  });

  // Supported Neural Bangladeshi/Kolkata Bengali TTS Voices
  router.get('/tts/voices', (_req, res) => {
    res.json({
      ok: true,
      defaultVoice: DEFAULT_NEURAL_VOICE,
      voices: neuralTtsService.getVoices()
    });
  });

  // High-quality Bangladeshi Bengali Neural TTS (msedge-tts + SHA-256 LRU Cache)
  router.post('/tts', async (req, res) => {
    const validated = neuralTtsService.validateRequest(req.body);
    if (!validated.ok) {
      return res.status(validated.status).json({
        ok: false,
        code: validated.code,
        error: validated.error
      });
    }

    try {
      const { buffer, cacheHit } = await neuralTtsService.synthesize(validated.value);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('X-TTS-Cache', cacheHit ? 'HIT' : 'MISS');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.send(buffer);
    } catch (err) {
      const status = Number(err?.httpStatus) || 503;
      const code = err?.code || 'TTS_OFFLINE_OR_UNREACHABLE';
      const safeMsg = sanitizePublicError(err).message;
      return res.status(status).json({ ok: false, code, error: safeMsg });
    }
  });

  // Legacy GET Server-side TTS proxy
  router.get('/tts', async (req, res) => {
    const q = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
    const lang = req.query?.lang === 'en' ? 'en' : 'bn';
    if (!q || q.length > 300) {
      return res.status(400).json({ ok: false, code: 'INVALID_TTS_QUERY', error: 'Query "q" must be 1-300 characters.' });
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

    return res.status(502).json({ ok: false, code: 'TTS_UNAVAILABLE', error: 'Upstream TTS unavailable.' });
  });

  return router;
}
