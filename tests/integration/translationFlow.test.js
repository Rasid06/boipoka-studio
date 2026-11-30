import test from 'node:test';
import assert from 'node:assert/strict';

import { aiProvider } from '../../js/api/aiProvider.js';
import { LANGUAGE_CODES } from '../../js/config/constants.js';
import { stateManager } from '../../js/core/stateManager.js';
import { glossaryManager } from '../../js/quality/glossaryManager.js';
import { translationCache } from '../../js/translation/translationCache.js';
import { TranslationManager } from '../../js/translation/translationManager.js';

test('integration: multilingual translation pairs, target-language change refresh, mixed segments & capability reporting', async () => {
  await translationCache.clearAll();
  const state = stateManager.getState();
  state.sourceLanguage = LANGUAGE_CODES.AUTO;
  state.targetLanguage = 'bn';
  state.targetVariant = '';
  state.translationMode = 'book-ai';
  state.enableAsyncQc = false;
  state.documentId = 'doc_v8_int';

  await glossaryManager.addOrUpdate(
    {
      documentId: 'doc_v8_int',
      sourceTerm: 'bibliothèque',
      targetTerm: 'গ্রন্থাগার',
      sourceLanguage: 'fr',
      targetLanguage: 'bn',
      approved: true,
      locked: true
    },
    false
  );

  const origGenerate = aiProvider.generateStructured.bind(aiProvider);
  const calls = [];
  aiProvider.generateStructured = async (opts) => {
    calls.push(opts);
    if (opts.systemInstruction.includes('Bangla') || opts.systemInstruction.includes('[bn]')) {
      return { data: { translatedText: 'এই গ্রন্থাগারে অনেক বই আছে।', nuanceNote: '' }, model: 'gemini-3.5-flash-lite', provider: 'gemini', latencyMs: 10 };
    }
    if (opts.systemInstruction.includes('Arabic') || opts.systemInstruction.includes('[ar]')) {
      return { data: { translatedText: 'هذه المكتبة تحتوي على كتب كثيرة.', nuanceNote: '' }, model: 'gemini-3.5-flash-lite', provider: 'gemini', latencyMs: 10 };
    }
    if (opts.systemInstruction.includes('Japanese') || opts.systemInstruction.includes('[ja]')) {
      return { data: { translatedText: 'この図書館には多くの本があります。', nuanceNote: '' }, model: 'gemini-3.5-flash-lite', provider: 'gemini', latencyMs: 10 };
    }
    return { data: { translatedText: 'There are many books in this library.', nuanceNote: '' }, model: 'gemini-3.5-flash-lite', provider: 'gemini', latencyMs: 10 };
  };

  try {
    const tm = new TranslationManager();

    // 1. French -> Bangla (auto-detected French, default Bangla target, glossary injected)
    const frToBn = await tm.lookup('Dans cette bibliothèque ancienne il y a beaucoup de livres.');
    assert.equal(frToBn.sourceLanguage, 'fr');
    assert.equal(frToBn.targetLanguage, 'bn');
    assert.equal(frToBn.direction, 'ltr');
    assert.ok(calls[0].userPrompt.includes('গ্রন্থাগার'));

    // 2. Switch target to Arabic -> onTargetLanguageChanged cancels stale work & refreshes active lookup!
    state.targetLanguage = 'ar';
    await tm.onTargetLanguageChanged('ar');
    assert.equal(state.currentLookup.targetLanguage, 'ar');
    assert.equal(state.currentLookup.direction, 'rtl');
    assert.equal(state.currentLookup.bangla, 'هذه المكتبة تحتوي على كتب كثيرة.');

    // 3. Arabic source when target is Arabic -> skips redundant AI call
    const beforeSkip = calls.length;
    const arSame = await tm.lookup('في هذه المكتبة القديمة توجد كتب نادرة يقرأها الباحثون.');
    assert.equal(arSame.sameLanguageSkipped, true);
    assert.equal(calls.length, beforeSkip);

    // 4. German -> Japanese
    state.targetLanguage = 'ja';
    const deToJa = await tm.lookup('In dieser alten Bibliothek werden die Bücher jeden Tag gelesen.');
    assert.equal(deToJa.sourceLanguage, 'de');
    assert.equal(deToJa.targetLanguage, 'ja');
    assert.equal(deToJa.bangla, 'この図書館には多くの本があります。');

    // 5. Instant mode capability check blocks Berber/Quechua honestly
    const capInstant = aiProvider.checkPairCapability('zgh', 'es', 'basic');
    assert.equal(capInstant.supported, false);
    const capAi = aiProvider.checkPairCapability('zgh', 'es', 'book-ai');
    assert.equal(capAi.supported, true);
  } finally {
    aiProvider.generateStructured = origGenerate;
  }
});
