import test from 'node:test';
import assert from 'node:assert/strict';

import { RequestManager } from '../../js/api/requestManager.js';
import { sanitizeErrorMessage } from '../../js/core/errorHandler.js';
import { evaluateTextUsability, reconstructTextOrder } from '../../js/pdf/textExtractor.js';
import { chunkTextBySentences } from '../../js/translation/chunkManager.js';

test('evaluateTextUsability distinguishes usable text from scanned/empty/corrupted text', () => {
  assert.equal(evaluateTextUsability('').isUsable, false);
  assert.equal(evaluateTextUsability('   12   ').isUsable, false);
  assert.equal(evaluateTextUsability('\uFFFD\uFFFD\uFFFD\uFFFD ab').isUsable, false);
  assert.equal(
    evaluateTextUsability('This is a clean English paragraph extracted from a PDF page.').isUsable,
    true
  );
  assert.equal(
    evaluateTextUsability('এটি একটি পরিষ্কার বাংলা অনুচ্ছেদ যা পিডিএফ থেকে নেওয়া হয়েছে।').isUsable,
    true
  );
});

test('reconstructTextOrder preserves reading order and paragraph breaks', () => {
  const text = reconstructTextOrder([
    { str: 'First', transform: [1, 0, 0, 1, 0, 700] },
    { str: 'sentence.', transform: [1, 0, 0, 1, 40, 700], hasEOL: true },
    { str: 'Second paragraph.', transform: [1, 0, 0, 1, 0, 650] }
  ]);
  assert.ok(text.includes('First sentence.'));
  assert.ok(text.includes('Second paragraph.'));
  assert.ok(text.includes('\n'));
});

test('chunkTextBySentences splits long text without breaking sentences unnecessarily', () => {
  const longText =
    'Sentence one is moderately long and clear. Sentence two continues the story cleanly. Sentence three wraps up the thought nicely.';
  const chunks = chunkTextBySentences(longText, 80);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.every((c) => c.length <= 95));
});

test('requestManager deduplicates concurrent identical keys and supports AbortController cancellation', async () => {
  const rm = new RequestManager(2);
  let calls = 0;

  const task = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return 'ok';
  };

  const [r1, r2] = await Promise.all([
    rm.run('same-key', task),
    rm.run('same-key', task)
  ]);

  assert.equal(r1, 'ok');
  assert.equal(r2, 'ok');
  assert.equal(calls, 1);

  const c1 = rm.replaceController('lookup');
  const c2 = rm.replaceController('lookup');
  assert.equal(c1.signal.aborted, true);
  assert.equal(c2.signal.aborted, false);
});

test('sanitizeErrorMessage redacts leaked API key patterns', () => {
  const cleaned = sanitizeErrorMessage('Failed with key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz123456');
  assert.equal(cleaned.includes('AIza'), false);
  assert.ok(cleaned.includes('[REDACTED_KEY]'));
});
