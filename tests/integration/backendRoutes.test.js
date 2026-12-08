import test from 'node:test';
import assert from 'node:assert/strict';

import { ApiClient } from '../../js/api/apiClient.js';
import { eventBus } from '../../js/core/eventBus.js';
import { stateManager } from '../../js/core/stateManager.js';
import { AiAbuseGuard } from '../../backend/middleware/abuseControl.js';
import { sanitizePublicError } from '../../backend/routes/aiRoutes.js';
import { createApp, startServer } from '../../backend/server.js';
import { NeuralTtsService, normalizeTtsRate } from '../../backend/services/neuralTtsService.js';
import { buildThinkingConfig, GeminiServerService } from '../../backend/services/geminiService.js';
import { BanglaNeuralPlayer } from '../../js/utils/banglaNeuralPlayer.js';

async function withServer(overrides = {}, fn) {
  const { app, abuseGuard } = createApp({
    port: 9876,
    sessionSecret: 'test-session-secret-0123456789abcdef',
    ...overrides
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    return await fn({ baseUrl, abuseGuard });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

function makeMockProvider(mockImpl = {}) {
  const svc = new GeminiServerService({
    apiKey: mockImpl.apiKey !== undefined ? mockImpl.apiKey : 'test-mock-key-never-called-live',
    timeoutMs: mockImpl.timeoutMs || 1500,
    maxOutputTokens: mockImpl.maxOutputTokens || 512,
    fetchImpl:
      mockImpl.fetchImpl ||
      (async (_url, opts) => {
        const body = JSON.parse(opts.body);
        assert.ok(body.generationConfig.maxOutputTokens <= 512);
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'নূর-ই-চশম' }] } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
  });
  return { name: 'gemini', service: svc };
}

test('GeminiServerService refuses requests cleanly when GEMINI_API_KEY is missing', async () => {
  const svc = new GeminiServerService({ apiKey: '' });
  assert.equal(svc.isConfigured(), false);

  await assert.rejects(
    () => svc.generate({ userPrompt: 'Hello' }),
    (err) => err.httpStatus === 503 && err.code === 'BACKEND_NOT_CONFIGURED'
  );
});

test('sanitizePublicError redacts secrets and masks internal 500 stack details', () => {
  const secretErr = sanitizePublicError({
    httpStatus: 401,
    code: 'UNAUTHENTICATED',
    message: 'Invalid key AIzaSySecretKey1234567890123456789'
  });
  assert.equal(secretErr.message.includes('AIza'), false);
  assert.ok(secretErr.message.includes('[REDACTED]'));

  const internalErr = sanitizePublicError({
    httpStatus: 500,
    code: 'INTERNAL_ERROR',
    message: 'TypeError: sensitive stack info at /srv/secret'
  });
  assert.equal(internalErr.message, 'Unexpected server error processing AI request.');
});

test('buildThinkingConfig uses verified Gemini 2.5 GA models and omits unverified placeholders', () => {
  assert.deepEqual(buildThinkingConfig('gemini-2.5-flash', 'fast'), { thinkingBudget: 0 });
  assert.deepEqual(buildThinkingConfig('gemini-2.5-flash-lite', 'balanced'), { thinkingBudget: 1024 });
  assert.deepEqual(buildThinkingConfig('gemini-2.5-pro', 'fast'), { thinkingBudget: 128 });
  assert.equal(buildThinkingConfig('gemini-3.5-flash-lite', 'fast'), null);
  assert.equal(buildThinkingConfig('text-embedding-004', 'fast'), null);
});

test('valid request works and issues signed HttpOnly anonymous session cookie', async () => {
  await withServer({ providerEntry: makeMockProvider() }, async ({ baseUrl }) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const setCookie = healthRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('bp_anon_sid='));
    assert.ok(/HttpOnly/i.test(setCookie));

    const cookiePair = setCookie.split(';')[0];
    const genRes = await fetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
      body: JSON.stringify({
        model: 'gemini-2.5-flash',
        userPrompt: 'Translate: light of my eyes',
        systemInstruction: 'Translate naturally into Bangla.'
      })
    });
    assert.equal(genRes.status, 200);
    const data = await genRes.json();
    assert.equal(data.ok, true);
    assert.equal(data.model, 'gemini-2.5-flash');
    assert.equal(data.text, 'নূর-ই-চশম');
  });
});

test('rejects invalid bodies and disallowed or unverified model IDs with 400', async () => {
  await withServer({ providerEntry: makeMockProvider() }, async ({ baseUrl }) => {
    const emptyPromptRes = await fetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userPrompt: '   ' })
    });
    assert.equal(emptyPromptRes.status, 400);
    assert.equal((await emptyPromptRes.json()).code, 'MISSING_PROMPT');

    const arrayBodyRes = await fetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(['not', 'an', 'object'])
    });
    assert.equal(arrayBodyRes.status, 400);
    assert.equal((await arrayBodyRes.json()).code, 'INVALID_BODY');

    const badTempRes = await fetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userPrompt: 'hello', temperature: 99 })
    });
    assert.equal(badTempRes.status, 400);
    assert.equal((await badTempRes.json()).code, 'INVALID_TEMPERATURE');

    const unverifiedModelRes = await fetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userPrompt: 'hello', model: 'gemini-99-nonexistent' })
    });
    assert.equal(unverifiedModelRes.status, 400);
    assert.equal((await unverifiedModelRes.json()).code, 'INVALID_MODEL');

    const unknownModelRes = await fetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userPrompt: 'hello', model: 'gpt-4o-arbitrary' })
    });
    assert.equal(unknownModelRes.status, 400);
    assert.equal((await unknownModelRes.json()).code, 'INVALID_MODEL');
  });
});

test('rejects oversized request bodies and excessive prompt/token payloads with 413', async () => {
  await withServer(
    {
      providerEntry: makeMockProvider(),
      maxBodyKb: 8,
      guardConfig: { maxPromptChars: 300, maxInputTokens: 120 }
    },
    async ({ baseUrl }) => {
      const largeBodyRes = await fetch(`${baseUrl}/api/ai/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userPrompt: 'a'.repeat(12000) })
      });
      assert.equal(largeBodyRes.status, 413);
      assert.equal((await largeBodyRes.json()).code, 'PAYLOAD_TOO_LARGE');

      const promptCapRes = await fetch(`${baseUrl}/api/ai/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userPrompt: 'a'.repeat(500) })
      });
      assert.equal(promptCapRes.status, 413);
      assert.equal((await promptCapRes.json()).code, 'PAYLOAD_TOO_LARGE');
    }
  );
});

test('enforces per-IP rate limiting, per-session daily limit (tamper-proof), and global budget with 429', async () => {
  // 1. Per-IP limit
  await withServer(
    { providerEntry: makeMockProvider(), rateLimitMax: 2, rateLimitWindowMs: 60000 },
    async ({ baseUrl }) => {
      const post = () =>
        fetch(`${baseUrl}/api/ai/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userPrompt: 'Hello 1' })
        });
      assert.equal((await post()).status, 200);
      assert.equal((await post()).status, 200);
      const r3 = await post();
      assert.equal(r3.status, 429);
      assert.equal((await r3.json()).code, 'RATE_LIMIT_EXCEEDED');
    }
  );

  // 2. Signed session daily cap + tampered cookie cannot bypass
  await withServer(
    {
      providerEntry: makeMockProvider(),
      rateLimitMax: 50,
      abuseGuard: new AiAbuseGuard({ sessionDailyCap: 2, globalDailyRequestCap: 100 })
    },
    async ({ baseUrl }) => {
      const h = await fetch(`${baseUrl}/api/health`);
      const cookie = (h.headers.get('set-cookie') || '').split(';')[0];

      const callWithCookie = (c) =>
        fetch(`${baseUrl}/api/ai/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: c },
          body: JSON.stringify({ userPrompt: 'Short sentence.' })
        });

      assert.equal((await callWithCookie(cookie)).status, 200);
      assert.equal((await callWithCookie(cookie)).status, 200);
      const third = await callWithCookie(cookie);
      assert.equal(third.status, 429);
      assert.equal((await third.json()).code, 'SESSION_QUOTA_EXCEEDED');

      // Forged cookies share the IP fallback bucket (cap 2), so forging unlimited cookies fails after 2
      assert.equal((await callWithCookie('bp_anon_sid=forged.0000')).status, 200);
      assert.equal((await callWithCookie('bp_anon_sid=forged.1111')).status, 200);
      const forgedThird = await callWithCookie('bp_anon_sid=forged.2222');
      assert.equal(forgedThird.status, 429);
      assert.equal((await forgedThird.json()).code, 'SESSION_QUOTA_EXCEEDED');
    }
  );

  // 3. Global daily token budget exceeded
  await withServer(
    {
      providerEntry: makeMockProvider({ maxOutputTokens: 128 }),
      rateLimitMax: 50,
      abuseGuard: new AiAbuseGuard({
        sessionDailyCap: 50,
        globalDailyRequestCap: 50,
        globalDailyTokenBudget: 140,
        maxOutputTokens: 128
      })
    },
    async ({ baseUrl }) => {
      const send = () =>
        fetch(`${baseUrl}/api/ai/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userPrompt: 'Sentence with roughly 100 chars '.repeat(3), maxOutputTokens: 100 })
        });
      assert.equal((await send()).status, 200);
      const over = await send();
      assert.equal(over.status, 429);
      assert.equal((await over.json()).code, 'GLOBAL_TOKEN_BUDGET_EXCEEDED');
    }
  );
});

test('returns 503 when key missing or upstream returns 503, 504 on upstream timeout, and 429 on concurrency burst', async () => {
  // Missing key -> 503
  await withServer({ providerEntry: makeMockProvider({ apiKey: '' }) }, async ({ baseUrl }) => {
    const res = await fetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userPrompt: 'Hello' })
    });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'BACKEND_NOT_CONFIGURED');
  });

  // Deprecated 404 model auto-fallback to active defaultModel (gemini-3.5-flash-lite)
  await withServer(
    {
      providerEntry: makeMockProvider({
        defaultModel: 'gemini-3.5-flash-lite',
        fetchImpl: async (url) => {
          if (String(url).includes('gemini-2.5-flash')) {
            return new Response(
              JSON.stringify({ error: { status: 'NOT_FOUND', message: 'models/gemini-2.5-flash is no longer available' } }),
              { status: 404 }
            );
          }
          return new Response(
            JSON.stringify({ candidates: [{ content: { parts: [{ text: 'নূর-ই-চশম' }] } }] }),
            { status: 200 }
          );
        }
      })
    },
    async ({ baseUrl }) => {
      const res = await fetch(`${baseUrl}/api/ai/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gemini-2.5-flash', userPrompt: 'Translate: light of my eyes' })
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.model, 'gemini-3.5-flash-lite');
      assert.equal(body.text, 'নূর-ই-চশম');
    }
  );

  // Upstream 503 -> 503 sanitized
  await withServer(
    {
      providerEntry: makeMockProvider({
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { status: 'UNAVAILABLE', message: 'Upstream down for key AIzaSySecret123456789012345' } }), {
            status: 503
          })
      })
    },
    async ({ baseUrl }) => {
      const res = await fetch(`${baseUrl}/api/ai/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userPrompt: 'Hello' })
      });
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.error.includes('AIza'), false);
    }
  );

  // Upstream timeout -> 504
  await withServer(
    {
      providerEntry: makeMockProvider({
        timeoutMs: 600,
        fetchImpl: (_url, opts) =>
          new Promise((_resolve, reject) => {
            opts.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          })
      })
    },
    async ({ baseUrl }) => {
      const res = await fetch(`${baseUrl}/api/ai/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userPrompt: 'Hello timeout' })
      });
      assert.equal(res.status, 504);
      assert.equal((await res.json()).code, 'UPSTREAM_TIMEOUT');
    }
  );

  // Concurrency cap -> 429
  let releasePending;
  const pendingGate = new Promise((r) => {
    releasePending = r;
  });
  await withServer(
    {
      abuseGuard: new AiAbuseGuard({ maxConcurrent: 1 }),
      providerEntry: makeMockProvider({
        fetchImpl: async () => {
          await pendingGate;
          return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), {
            status: 200
          });
        }
      })
    },
    async ({ baseUrl }) => {
      const firstReq = fetch(`${baseUrl}/api/ai/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userPrompt: 'First in-flight' })
      });
      await new Promise((r) => setTimeout(r, 40));
      const burstReq = await fetch(`${baseUrl}/api/ai/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userPrompt: 'Second concurrent' })
      });
      assert.equal(burstReq.status, 429);
      assert.equal((await burstReq.json()).code, 'CONCURRENCY_LIMIT_EXCEEDED');

      releasePending();
      assert.equal((await firstReq).status, 200);
    }
  );
});

test('createApp permits same-origin crossorigin requests while rejecting untrusted origins', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const sameOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: baseUrl }
    });
    assert.equal(sameOriginRes.status, 200);
    assert.equal(sameOriginRes.headers.get('access-control-allow-origin'), baseUrl);

    const blockedRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' }
    });
    assert.equal(blockedRes.status, 403);
  });
});

test('ApiClient.checkHealth handles cold-start wake-up retries before resolving online status', async () => {
  const client = new ApiClient();
  const statuses = [];
  const off = eventBus.on('backend:status', (s) => statuses.push({ available: s.available, waking: Boolean(s.waking), message: s.message }));

  let calls = 0;
  try {
    const finalStatus = await client.checkHealth({
      attemptTimeoutsMs: [50, 50, 50],
      retryDelaysMs: [5, 5],
      fetchFn: async () => {
        calls += 1;
        if (calls < 3) {
          return new Response(JSON.stringify({ ok: false }), { status: 503 });
        }
        return new Response(JSON.stringify({ ok: true, provider: 'gemini', configured: true, defaultModel: 'gemini-2.5-flash' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    });

    assert.equal(calls, 3);
    assert.equal(finalStatus.available, true);
    assert.equal(finalStatus.waking, false);
    assert.ok(statuses.some((s) => s.waking && s.message.includes('Waking up AI server')));
    assert.equal(stateManager.getState().backendStatus.defaultModel, 'gemini-2.5-flash');
  } finally {
    off();
  }
});

test('Backend root GET /health and POST /api/ai/stream SSE endpoint respond properly', async () => {
  const mock = makeMockProvider();
  mock.service.defaultModel = 'gemini-3.5-flash-lite';
  mock.service.generateStream = async (_opts, onDelta) => {
    onDelta('{"translatedText":"স্বপ্নালু ', '{"translatedText":"স্বপ্নালু ');
    onDelta('আলো"}', '{"translatedText":"স্বপ্নালু আলো"}');
    return {
      provider: 'gemini',
      text: '{"translatedText":"স্বপ্নালু আলো"}',
      data: { translatedText: 'স্বপ্নালু আলো' },
      model: 'gemini-3.5-flash-lite',
      latencyMs: 18
    };
  };

  await withServer({ providerEntry: mock }, async ({ baseUrl }) => {
    const rootHealth = await fetch(`${baseUrl}/health`);
    assert.equal(rootHealth.status, 200);
    const rootData = await rootHealth.json();
    assert.equal(rootData.ok, true);
    assert.equal(rootData.version, '13.0.0');

    const streamRes = await fetch(`${baseUrl}/api/ai/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userPrompt: 'Translate "dreamlike light"',
        model: 'gemini-3.5-flash-lite',
        thinkingSpeed: 'fast'
      })
    });
    assert.equal(streamRes.status, 200);
    assert.ok((streamRes.headers.get('content-type') || '').includes('text/event-stream'));
    const bodyText = await streamRes.text();
    assert.ok(bodyText.includes('"delta":'));
    assert.ok(bodyText.includes('"done":true'));
    assert.ok(bodyText.includes('স্বপ্নালু আলো'));
  });
});

test('Neural TTS POST /api/tts validates input, clamps rate, serves SHA-256 LRU cache hits, and handles offline 503', async () => {
  assert.equal(normalizeTtsRate(0.94), '-6%');
  assert.equal(normalizeTtsRate('-99%'), '-25%');
  assert.equal(normalizeTtsRate('+99%'), '+40%');

  let synthCalls = 0;
  let forceOffline = false;
  const ttsSvc = new NeuralTtsService({
    maxCacheEntries: 3,
    synthesizeImpl: async ({ text, voice, rate }) => {
      if (forceOffline) {
        const err = new Error('Socket ECONNREFUSED');
        err.httpStatus = 503;
        err.code = 'TTS_OFFLINE_OR_UNREACHABLE';
        throw err;
      }
      synthCalls += 1;
      return Buffer.from(`MP3:${voice}:${rate}:${text}`, 'utf8');
    }
  });

  await withServer({ neuralTtsService: ttsSvc }, async ({ baseUrl }) => {
    const voicesRes = await fetch(`${baseUrl}/api/tts/voices`);
    assert.equal(voicesRes.status, 200);
    const voicesJson = await voicesRes.json();
    assert.equal(voicesJson.defaultVoice, 'bn-BD-NabanitaNeural');
    assert.equal(voicesJson.voices.length, 4);

    // Bad voice returns 400
    const badRes = await fetch(`${baseUrl}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'হ্যালো', voice: 'unknown-voice' })
    });
    assert.equal(badRes.status, 400);

    // First request -> cache MISS (returns MP3 bytes)
    const first = await fetch(`${baseUrl}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'বইপোকা স্টুডিওতে আপনাকে স্বাগতম।', voice: 'bn-BD-NabanitaNeural', rate: '-6%' })
    });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('content-type'), 'audio/mpeg');
    assert.equal(first.headers.get('x-tts-cache'), 'MISS');
    assert.equal(synthCalls, 1);

    // Identical replay -> cache HIT with zero extra synthesis calls
    const replay = await fetch(`${baseUrl}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'বইপোকা স্টুডিওতে আপনাকে স্বাগতম।', voice: 'bn-BD-NabanitaNeural', rate: '-6%' })
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.headers.get('x-tts-cache'), 'HIT');
    assert.equal(synthCalls, 1);

    // Offline upstream -> clean 503 JSON
    forceOffline = true;
    const offline = await fetch(`${baseUrl}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'অফলাইন পরীক্ষা।', voice: 'bn-BD-PradeepNeural', rate: '+0%' })
    });
    assert.equal(offline.status, 503);
    const errBody = await offline.json();
    assert.equal(errBody.code, 'TTS_OFFLINE_OR_UNREACHABLE');
  });
});

test('BanglaNeuralPlayer pre-fetches next chunk, revokes blob URLs & aborts on stop, and triggers fallback on 503', async () => {
  const fetchedChunks = [];
  const abortedSignals = [];
  const revokedUrls = [];
  let failRequests = false;
  let urlCounter = 0;

  const fakeAudios = [];
  const player = new BanglaNeuralPlayer({
    fetchFn: async (_url, init) => {
      const body = JSON.parse(init.body);
      fetchedChunks.push(body.text);
      init.signal?.addEventListener('abort', () => abortedSignals.push(body.text));
      if (failRequests) {
        return new Response(JSON.stringify({ ok: false }), { status: 503 });
      }
      return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x03]), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' }
      });
    },
    createUrlFn: () => `blob:mock-${++urlCounter}`,
    revokeUrlFn: (u) => revokedUrls.push(u),
    createAudioFn: (src) => {
      const a = {
        src,
        onended: null,
        onerror: null,
        pause() {},
        play() {
          return Promise.resolve();
        }
      };
      fakeAudios.push(a);
      return a;
    }
  });

  // Two distinct >140 char sentences so 2 chunks are created -> chunk 0 starts & chunk 1 immediately prefetches
  const longText =
    'প্রথম দীর্ঘ বাংলা অনুচ্ছেদটিতে গল্পের চরিত্রেরা ভোরের কুয়াশা ভেদ করে নদীর ঘাটের দিকে ধীরে ধীরে এগিয়ে যেতে থাকে এবং চারদিকে তখন নিস্তব্ধতা বিরাজ করছিল। ' +
    'দ্বিতীয় দীর্ঘ বাংলা অনুচ্ছেদটিতে সূর্যোদয়ের লাল আভা জলের বুকে ছড়িয়ে পড়ে এবং দূরের গ্রাম থেকে ভেসে আসে বাঁশির সুর যা সবার মন ছুঁয়ে যায়।';

  await player.play(longText, { id: 'test-player' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetchedChunks.length, 2, 'Chunk 1 must be pre-fetched as soon as chunk 0 begins playing');

  player.stop();
  assert.ok(revokedUrls.includes('blob:mock-1'), 'stop() must revoke active object URL');
  assert.ok(revokedUrls.includes('blob:mock-2'), 'stop() must revoke unused prefetched object URL');

  // Offline 503 triggers graceful fallback
  failRequests = true;
  let fallbackTriggered = false;
  const toasts = [];
  const offToast = eventBus.on('toast', (t) => toasts.push(typeof t === 'string' ? t : t?.message));
  try {
    await player.play('অফলাইন পরীক্ষা শুরু।', { id: 'test-offline' }, () => {
      fallbackTriggered = true;
      return true;
    });
    assert.equal(fallbackTriggered, true);
    assert.ok(toasts.some((m) => m.includes('Neural voice offline')));
  } finally {
    offToast();
  }
});

test('startServer handles EADDRINUSE gracefully and identifies active BoiPoka Studio server', async () => {
  const { app } = createApp({
    sessionSecret: 'test-session-secret-0123456789abcdef',
    providerEntry: makeMockProvider()
  });
  const blocker = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const occupiedPort = blocker.address().port;

  try {
    const errors = [];
    const result = await new Promise((resolve) => {
      startServer({
        port: occupiedPort,
        sessionSecret: 'test-session-secret-0123456789abcdef',
        providerEntry: makeMockProvider(),
        registerSignalHandlers: false,
        logger: {
          log() {},
          warn() {},
          error: (msg) => errors.push(String(msg))
        },
        onPortInUse: (err, existing) => resolve({ err, existing })
      });
    });

    assert.equal(result.err.code, 'EADDRINUSE');
    assert.equal(result.existing?.ok, true);
    assert.equal(result.existing?.version, '13.0.0');
    assert.ok(errors.some((m) => m.includes(`Port ${occupiedPort} is already in use`) && m.includes('13.0.0')));
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});
