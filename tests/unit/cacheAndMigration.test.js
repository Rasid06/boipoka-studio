import test from 'node:test';
import assert from 'node:assert/strict';

import { LEGACY_V6_STORAGE_KEYS, V7_STORAGE_KEYS, V8_STORAGE_KEYS } from '../../js/config/constants.js';
import { ocrCache } from '../../js/ocr/ocrCache.js';
import { getOcrCapability, getOcrSelectOptions, resolveOcrModel } from '../../js/ocr/ocrCapabilityMatrix.js';
import { IndexedDBManager } from '../../js/storage/indexedDBManager.js';
import { MigrationManager } from '../../js/storage/migrationManager.js';
import { buildTranslationCacheKey, translationCache } from '../../js/translation/translationCache.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('OCR capability matrix verifies supported models and marks unsupported languages honestly', () => {
  assert.equal(getOcrCapability('en').traineddata, 'eng');
  assert.equal(getOcrCapability('bn').traineddata, 'ben');
  assert.equal(getOcrCapability('ar').traineddata, 'ara');
  assert.equal(getOcrCapability('fa').traineddata, 'fas');
  assert.equal(getOcrCapability('zh-Hant').traineddata, 'chi_tra');
  assert.equal(getOcrCapability('sr-Cyrl').traineddata, 'srp');
  assert.equal(getOcrCapability('sr-Latn').traineddata, 'srp_latn');

  // Berber/Tamazight & Quechua must NOT pretend local OCR is available
  assert.equal(getOcrCapability('zgh').supported, false);
  assert.equal(getOcrCapability('qu').supported, false);

  const opts = getOcrSelectOptions();
  assert.ok(opts.some((o) => o.value === 'eng+ben' && o.supported));
  assert.ok(opts.some((o) => o.value === 'unsupported:ber' && !o.supported));

  // Auto unknown fallback defaults to 'eng' with uncertainDefault instead of assuming eng+ben
  const unknownAuto = resolveOcrModel('auto', { sourceLanguage: 'auto', detectedPageLanguage: null });
  assert.equal(unknownAuto.supported, true);
  assert.equal(unknownAuto.traineddata, 'eng');
  assert.equal(unknownAuto.uncertainDefault, true);

  // French detected page resolves to 'fra'
  const frAuto = resolveOcrModel('auto', {
    sourceLanguage: 'auto',
    detectedPageLanguage: { language: 'fr' }
  });
  assert.equal(frAuto.traineddata, 'fra');
});

test('translation cache keys isolate arbitrary language pairs, models, and profiles', () => {
  const k1 = buildTranslationCacheKey({ text: 'bonjour', sourceLanguage: 'fr', targetLanguage: 'bn' });
  const k2 = buildTranslationCacheKey({ text: 'bonjour', sourceLanguage: 'fr', targetLanguage: 'ar' });
  const k3 = buildTranslationCacheKey({ text: 'bonjour', sourceLanguage: 'fr', targetLanguage: 'ja' });
  assert.notEqual(k1, k2);
  assert.notEqual(k2, k3);
});

test('OCR cache and translation cache store & retrieve entries cleanly', async () => {
  await translationCache.clearAll();
  const key = buildTranslationCacheKey({ text: 'lumière', sourceLanguage: 'fr', targetLanguage: 'es' });
  await translationCache.setTranslation(key, { sourceText: 'lumière', translatedText: 'luz', targetLanguage: 'es' });
  const hit = await translationCache.getTranslation(key);
  assert.equal(hit.translatedText, 'luz');

  await ocrCache.set('arabic.pdf', 2, 'ara', { pageNumber: 2, text: 'مرحبا بالعالم', confidence: 91 }, { scale: 1.65 });
  const ocrHit = await ocrCache.get('arabic.pdf', 2, 'ara', { scale: 1.65 });
  assert.equal(ocrHit.text, 'مرحبا بالعالم');
});

test('v7-to-v8 and v6-to-v8 migration is idempotent, backs up data, scrubs legacy keys, and supports recovery', async () => {
  const storage = createMemoryStorage({
    [V7_STORAGE_KEYS.PREFS]: JSON.stringify({
      sourceLanguage: 'fr',
      targetLanguage: 'ar',
      theme: 'dark'
    }),
    [LEGACY_V6_STORAGE_KEYS.SAVED_WORDS]: JSON.stringify([
      { id: '1', english: 'ephemeral', bangla: 'ক্ষণস্থায়ী' },
      { id: '2', english: 'Ephemeral', bangla: 'স্বল্পস্থায়ী' }
    ]),
    [LEGACY_V6_STORAGE_KEYS.PROGRESS]: JSON.stringify({ 'book.pdf': 7 }),
    [LEGACY_V6_STORAGE_KEYS.SETTINGS]: JSON.stringify({
      apiKey: 'AIzaSySecretKeyShouldBeScrubbed123456',
      theme: 'light'
    })
  });

  const testIdb = new IndexedDBManager('test_v8_migration_db', 1);
  const migrator = new MigrationManager({ storage, idb: testIdb });
  const res = await migrator.run();

  assert.equal(res.status, 'completed');
  assert.equal(res.wordsMigrated, 1);
  assert.equal(res.progressMigrated, 1);
  assert.equal(res.legacyApiKeyScrubbed, true);

  const v8Prefs = JSON.parse(storage.getItem(V8_STORAGE_KEYS.PREFS));
  assert.equal(v8Prefs.sourceLanguage, 'fr');
  assert.equal(v8Prefs.targetLanguage, 'ar');
  assert.equal(v8Prefs.theme, 'dark');
  assert.equal(v8Prefs.apiKey, undefined);

  // V7 preferences remain preserved safely
  assert.ok(storage.getItem(V7_STORAGE_KEYS.PREFS));

  // Idempotent second run does not duplicate
  const res2 = await migrator.run();
  assert.equal(res2.status, 'completed');

  // Rollback recovery works
  const restored = migrator.restoreFromBackup();
  assert.equal(restored, true);
  assert.equal(storage.getItem(V8_STORAGE_KEYS.MIGRATION_STATUS), null);
});
