/**
 * BoiPoka Studio v10 — Free Microsoft Edge Neural TTS Service (Bangladeshi & Kolkata Bengali)
 * Lazily connects per request, escapes SSML input, caches last 100 MP3 clips via SHA-256 LRU,
 * and returns HTTP 503 cleanly when offline or unreachable.
 */

import crypto from 'node:crypto';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

export const DEFAULT_NEURAL_VOICE = 'bn-BD-NabanitaNeural';

export const SUPPORTED_NEURAL_VOICES = [
  {
    id: 'bn-BD-NabanitaNeural',
    label: 'নবনীতা (বাংলাদেশ - নারী)',
    locale: 'bn-BD',
    gender: 'Female',
    isDefault: true
  },
  {
    id: 'bn-BD-PradeepNeural',
    label: 'প্রদীপ (বাংলাদেশ - পুরুষ)',
    locale: 'bn-BD',
    gender: 'Male',
    isDefault: false
  },
  {
    id: 'bn-IN-TanishaaNeural',
    label: 'তানিশা (কলকাতা - নারী)',
    locale: 'bn-IN',
    gender: 'Female',
    isDefault: false
  },
  {
    id: 'bn-IN-BashkarNeural',
    label: 'ভাস্কর (কলকাতা - পুরুষ)',
    locale: 'bn-IN',
    gender: 'Male',
    isDefault: false
  }
];

const ALLOWED_VOICE_IDS = new Set(SUPPORTED_NEURAL_VOICES.map((v) => v.id));

function escapeXmlForSsml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function normalizeTtsRate(rawRate = '-6%') {
  if (typeof rawRate === 'number' && Number.isFinite(rawRate)) {
    const pct = Math.round((rawRate - 1) * 100);
    const clamped = Math.max(-25, Math.min(40, pct));
    return `${clamped >= 0 ? '+' : ''}${clamped}%`;
  }
  const str = String(rawRate ?? '-6%').trim();
  const pctMatch = str.match(/^([+-]?\d+(?:\.\d+)?)\s*%$/);
  if (pctMatch) {
    const clamped = Math.max(-25, Math.min(40, Math.round(Number(pctMatch[1]))));
    return `${clamped >= 0 ? '+' : ''}${clamped}%`;
  }
  const num = Number(str);
  if (Number.isFinite(num) && num > 0 && num <= 4) {
    const clamped = Math.max(-25, Math.min(40, Math.round((num - 1) * 100)));
    return `${clamped >= 0 ? '+' : ''}${clamped}%`;
  }
  return '-6%';
}

export function normalizeTtsPitch(rawPitch = '+0Hz') {
  const str = String(rawPitch ?? '+0Hz').trim();
  const hzMatch = str.match(/^([+-]?\d+)\s*hz$/i);
  if (hzMatch) {
    const clamped = Math.max(-50, Math.min(50, parseInt(hzMatch[1], 10)));
    return `${clamped >= 0 ? '+' : ''}${clamped}Hz`;
  }
  return '+0Hz';
}

export class NeuralTtsService {
  constructor(options = {}) {
    this.maxCacheEntries = Math.max(10, Number(options.maxCacheEntries) || 100);
    this.maxTextChars = Math.max(100, Number(options.maxTextChars) || 600);
    this.timeoutMs = Math.max(1500, Number(options.timeoutMs) || 10000);
    this.synthesizeImpl = options.synthesizeImpl || null;
    this.cache = new Map(); // cacheKey -> Buffer (LRU order: oldest first, newest last)
    this.inFlight = new Map();
  }

  getVoices() {
    return SUPPORTED_NEURAL_VOICES;
  }

  validateRequest(body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { ok: false, status: 400, code: 'INVALID_TTS_BODY', error: 'Request body must be a JSON object.' };
    }
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      return { ok: false, status: 400, code: 'MISSING_TTS_TEXT', error: '"text" must be a non-empty string.' };
    }
    if (text.length > this.maxTextChars) {
      return {
        ok: false,
        status: 400,
        code: 'TTS_TEXT_TOO_LONG',
        error: `"text" exceeds maximum chunk size (${this.maxTextChars} characters).`
      };
    }

    const rawVoice = typeof body.voice === 'string' && body.voice.trim() ? body.voice.trim() : DEFAULT_NEURAL_VOICE;
    if (!ALLOWED_VOICE_IDS.has(rawVoice)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_TTS_VOICE',
        error: `Unsupported voice "${rawVoice}". Choose one of: ${Array.from(ALLOWED_VOICE_IDS).join(', ')}.`
      };
    }

    const rate = normalizeTtsRate(body.rate);
    const pitch = normalizeTtsPitch(body.pitch);
    return { ok: true, value: { text, voice: rawVoice, rate, pitch } };
  }

  buildCacheKey({ voice, rate, pitch, text }) {
    return crypto.createHash('sha256').update(`${voice}|${rate}|${pitch}|${text}`).digest('hex');
  }

  _getFromCache(key) {
    if (!this.cache.has(key)) return null;
    const buf = this.cache.get(key);
    // Refresh LRU recency
    this.cache.delete(key);
    this.cache.set(key, buf);
    return buf;
  }

  _setCache(key, buf) {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(key, buf);
  }

  async _synthesizeWithMsEdge({ text, voice, rate, pitch }) {
    const tts = new MsEdgeTTS({
      connectionTimeoutMs: Math.min(this.timeoutMs, 7000),
      synthesisTimeoutMs: this.timeoutMs
    });
    let timer = null;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error('Neural TTS synthesis timed out.');
          err.code = 'TTS_TIMEOUT';
          err.httpStatus = 503;
          reject(err);
        }, this.timeoutMs);
      });

      const synthPromise = (async () => {
        await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
        const safeText = escapeXmlForSsml(text);
        const { audioStream } = tts.toStream(safeText, { rate, pitch });
        const chunks = [];
        for await (const chunk of audioStream) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const buf = Buffer.concat(chunks);
        if (!buf || buf.length === 0) {
          const emptyErr = new Error('Neural TTS returned empty audio stream.');
          emptyErr.code = 'TTS_EMPTY_STREAM';
          emptyErr.httpStatus = 503;
          throw emptyErr;
        }
        return buf;
      })();

      return await Promise.race([synthPromise, timeoutPromise]);
    } finally {
      clearTimeout(timer);
      try {
        tts.close();
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  async synthesize({ text, voice, rate, pitch }) {
    const cacheKey = this.buildCacheKey({ voice, rate, pitch, text });
    const cached = this._getFromCache(cacheKey);
    if (cached) {
      return { buffer: cached, cacheHit: true, cacheKey };
    }

    if (this.inFlight.has(cacheKey)) {
      const sharedBuf = await this.inFlight.get(cacheKey);
      return { buffer: sharedBuf, cacheHit: true, cacheKey };
    }

    const work = (async () => {
      try {
        const buf = this.synthesizeImpl
          ? await this.synthesizeImpl({ text, voice, rate, pitch })
          : await this._synthesizeWithMsEdge({ text, voice, rate, pitch });
        const normalized = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || '');
        if (normalized.length === 0) {
          const err = new Error('Neural TTS service unavailable.');
          err.code = 'TTS_OFFLINE_OR_UNREACHABLE';
          err.httpStatus = 503;
          throw err;
        }
        this._setCache(cacheKey, normalized);
        return normalized;
      } catch (err) {
        if (!err?.httpStatus) {
          const wrapped = new Error('Neural TTS service unavailable (offline or upstream unreachable).');
          wrapped.code = err?.code || 'TTS_OFFLINE_OR_UNREACHABLE';
          wrapped.httpStatus = 503;
          throw wrapped;
        }
        throw err;
      } finally {
        this.inFlight.delete(cacheKey);
      }
    })();

    this.inFlight.set(cacheKey, work);
    const buffer = await work;
    return { buffer, cacheHit: false, cacheKey };
  }
}

export const defaultNeuralTtsService = new NeuralTtsService();
