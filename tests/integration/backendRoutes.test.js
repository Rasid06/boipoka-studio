import test from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../backend/server.js';
import { sanitizePublicError } from '../../backend/routes/aiRoutes.js';
import { buildThinkingConfig, GeminiServerService } from '../../backend/services/geminiService.js';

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

test('buildThinkingConfig adapts cleanly across Gemini 2.5, 3.x, and 4 models', () => {
  assert.deepEqual(buildThinkingConfig('gemini-2.5-flash', 'fast'), { thinkingBudget: 0 });
  assert.deepEqual(buildThinkingConfig('gemini-3.5-flash-lite', 'fast'), { thinkingLevel: 'minimal' });
  assert.deepEqual(buildThinkingConfig('gemini-4-hydrogen', 'balanced'), { thinkingLevel: 'low' });
  assert.equal(buildThinkingConfig('text-embedding-004', 'fast'), null);
});

test('createApp permits same-origin crossorigin requests while rejecting untrusted origins', async () => {
  const { app } = createApp({ port: 9876 });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;
    const sameOriginRes = await fetch(`${origin}/api/health`, {
      headers: { Origin: origin }
    });
    assert.equal(sameOriginRes.status, 200);
    assert.equal(sameOriginRes.headers.get('access-control-allow-origin'), origin);

    const blockedRes = await fetch(`${origin}/api/health`, {
      headers: { Origin: 'https://evil.example' }
    });
    assert.equal(blockedRes.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
