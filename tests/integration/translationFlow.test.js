import test from 'node:test';
import assert from 'node:assert/strict';

import { aiProvider } from '../../js/api/aiProvider.js';
import { LANGUAGE_CODES } from '../../js/config/constants.js';
import { AppError, ERROR_CATEGORIES } from '../../js/core/errorHandler.js';
import { eventBus } from '../../js/core/eventBus.js';
import { stateManager } from '../../js/core/stateManager.js';
import { detectLanguageWithFallback, segmentMixedText } from '../../js/language/languageDetector.js';
import { getOcrCapability } from '../../js/ocr/ocrCapabilityMatrix.js';
import { extractWordAroundOffset } from '../../js/pdf/selectionManager.js';
import { textExtractor } from '../../js/pdf/textExtractor.js';
import { glossaryManager } from '../../js/quality/glossaryManager.js';
import { IDB_STORES, indexedDBManager } from '../../js/storage/indexedDBManager.js';
import { chunkTextBySentences } from '../../js/translation/chunkManager.js';
import { database } from '../../js/storage/database.js';
import { translationCache } from '../../js/translation/translationCache.js';
import { TranslationManager } from '../../js/translation/translationManager.js';
import { AppUI } from '../../js/ui/appUI.js';
import { audioPlayer, matchSpeechSynthesisVoice } from '../../js/utils/audioPlayer.js';

test('integration: multilingual translation pairs (bn->en, en->bn, fr->bn, ar->bn, de->ja) & closed-tooltip guard', async () => {
  await translationCache.clearAll();
  const state = stateManager.getState();
  state.sourceLanguage = LANGUAGE_CODES.AUTO;
  state.targetLanguage = 'bn';
  state.targetVariant = '';
  state.translationMode = 'book-ai';
  state.enableAsyncQc = false;
  state.documentId = 'doc_v9_int';
  state.ui = { tooltipVisible: true, activeTab: 'lookup', sidebarOpen: true };

  await glossaryManager.addOrUpdate(
    {
      documentId: 'doc_v9_int',
      sourceTerm: 'bibliothèque',
      targetTerm: 'গ্রন্থাগার',
      sourceLanguage: 'FR',
      targetLanguage: 'BN',
      approved: true,
      locked: true
    },
    false
  );

  const origGenerate = aiProvider.generateStructured.bind(aiProvider);
  const calls = [];
  aiProvider.generateStructured = async (opts) => {
    calls.push(opts);
    if (opts.systemInstruction.includes('[en]')) {
      return { data: { translatedText: 'This ancient library holds rare Bengali books.', nuanceNote: '' }, model: 'gemini-2.5-flash', provider: 'gemini', latencyMs: 10 };
    }
    if (opts.systemInstruction.includes('[bn]')) {
      return { data: { translatedText: 'এই গ্রন্থাগারে অনেক বই আছে।', nuanceNote: '' }, model: 'gemini-2.5-flash', provider: 'gemini', latencyMs: 10 };
    }
    if (opts.systemInstruction.includes('[ar]')) {
      return { data: { translatedText: 'هذه المكتبة تحتوي على كتب كثيرة.', nuanceNote: '' }, model: 'gemini-2.5-flash', provider: 'gemini', latencyMs: 10 };
    }
    if (opts.systemInstruction.includes('[ja]')) {
      return { data: { translatedText: 'この図書館には多くの本があります。', nuanceNote: '' }, model: 'gemini-2.5-flash', provider: 'gemini', latencyMs: 10 };
    }
    return { data: { translatedText: 'Translated fallback.', nuanceNote: '' }, model: 'gemini-2.5-flash', provider: 'gemini', latencyMs: 10 };
  };

  try {
    const tm = new TranslationManager();

    // Empty input does nothing
    assert.equal(await tm.lookup('   '), null);
    assert.equal(calls.length, 0);

    // 1. bn -> en
    state.targetLanguage = 'en';
    const bnToEn = await tm.lookup('এই প্রাচীন গ্রন্থাগারে অনেক দুর্লভ বাংলা বই সংরক্ষিত আছে।');
    assert.equal(bnToEn.sourceLanguage, 'bn');
    assert.equal(bnToEn.targetLanguage, 'en');

    // 2. en -> bn
    state.targetLanguage = 'bn';
    const enToBn = await tm.lookup('By late afternoon the sky above the wide river turned grey with rain.', { rect: { left: 10, top: 20, width: 40, height: 15 } });
    assert.equal(enToBn.sourceLanguage, 'en');
    assert.equal(enToBn.targetLanguage, 'bn');

    // 3. fr -> bn (glossary canonicalization + injection)
    const frToBn = await tm.lookup('Dans cette bibliothèque ancienne il y a beaucoup de livres.');
    assert.equal(frToBn.sourceLanguage, 'fr');
    assert.equal(frToBn.targetLanguage, 'bn');
    assert.ok(calls[calls.length - 1].userPrompt.includes('গ্রন্থাগার'));

    // 4. ar -> bn
    const arToBn = await tm.lookup('في هذه المكتبة القديمة توجد كتب نادرة يقرأها الباحثون كل يوم.');
    assert.equal(arToBn.sourceLanguage, 'ar');
    assert.equal(arToBn.targetLanguage, 'bn');

    // 5. Switch target to Arabic after a French lookup while tooltip IS open -> refreshes active lookup
    await tm.lookup('Dans cette bibliothèque ancienne il y a beaucoup de livres.', { rect: { left: 10, top: 20, width: 40, height: 15 } });
    state.targetLanguage = 'ar';
    state.ui.tooltipVisible = true;
    const callsBeforeOpenSwitch = calls.length;
    await tm.onTargetLanguageChanged('ar');
    assert.equal(calls.length, callsBeforeOpenSwitch + 1);
    assert.equal(state.currentLookup.targetLanguage, 'ar');
    assert.equal(state.currentLookup.direction, 'rtl');

    // 6. Close tooltip & keep Page AI inactive -> target language switch MUST burn ZERO API calls!
    state.ui.tooltipVisible = false;
    state.ui.activeTab = 'lookup';
    state.lastPageAiRenderedPage = 2;
    const callsBeforeClosedSwitch = calls.length;
    await tm.onTargetLanguageChanged('ja');
    assert.equal(calls.length, callsBeforeClosedSwitch);

    // 7. de -> ja
    state.targetLanguage = 'ja';
    const deToJa = await tm.lookup('In dieser alten Bibliothek werden die Bücher jeden Tag gelesen.');
    assert.equal(deToJa.sourceLanguage, 'de');
    assert.equal(deToJa.targetLanguage, 'ja');
    assert.equal(deToJa.bangla, 'この図書館には多くの本があります。');

    // 8. Arabic source when target is Arabic -> skips redundant AI call
    state.targetLanguage = 'ar';
    const beforeSkip = calls.length;
    const arSame = await tm.lookup('في هذه المكتبة القديمة توجد كتب نادرة يقرأها الباحثون.');
    assert.equal(arSame.sameLanguageSkipped, true);
    assert.equal(calls.length, beforeSkip);
  } finally {
    aiProvider.generateStructured = origGenerate;
  }
});

test('Page AI non-Latin chunking processes long Bangla/CJK text without 6500-char truncation & surfaces 429/network errors', async () => {
  await translationCache.clearAll();
  textExtractor.clear();

  const origGenerate = aiProvider.generateStructured.bind(aiProvider);
  const state = stateManager.getState();
  state.documentId = 'doc_long_nonlatin';
  state.pdfName = 'long-bn.pdf';
  state.totalPages = 2;
  state.currentPage = 1;
  state.sourceLanguage = 'auto';
  state.targetLanguage = 'en';
  state.translationMode = 'book-ai';

  // > 3200 chars of Bangla sentences with '।' and zero ASCII '. ' periods
  const bnSentence = 'এই প্রাচীন বাংলা গ্রন্থাগারে অনেক দুর্লভ এবং মূল্যবান ইতিহাস গ্রন্থ সংরক্ষিত আছে। ';
  const longBanglaText = bnSentence.repeat(48); // ~3800+ chars
  assert.ok(longBanglaText.length > 3200);

  // Also test spaceless CJK chunking > 5000 chars
  const longCjk = '今日は図書館でとても珍しい歴史書を静かに読みました。'.repeat(220); // > 5000 chars
  const cjkChunks = chunkTextBySentences(longCjk, 2400);
  assert.ok(cjkChunks.length >= 3);
  assert.ok(cjkChunks.every((c) => c.length <= 2400));

  state.pdfDoc = { numPages: 2 };
  textExtractor.pageTextCache.set(1, {
    pageNum: 1,
    text: longBanglaText,
    isUsable: true,
    needsOcr: false,
    source: 'native',
    detection: { language: 'bn', uncertain: false }
  });

  const chunkPrompts = [];
  const emittedErrors = [];
  const offErr = eventBus.on('pageAi:error', (p) => emittedErrors.push(p));

  try {
    aiProvider.generateStructured = async (opts) => {
      chunkPrompts.push(opts.userPrompt);
      return {
        data: { title: 'Ancient Library', paragraphs: [`Chunk ${chunkPrompts.length} translated.`] },
        model: 'gemini-2.5-flash',
        provider: 'gemini',
        latencyMs: 5
      };
    };

    const tm = new TranslationManager();
    const res = await tm.runPageAi('translate', 1);
    assert.ok(chunkPrompts.length >= 2, 'Long non-Latin text must split into multiple sentence chunks');
    assert.equal(res.paragraphs.length, chunkPrompts.length);

    // Network / 429 quota error must emit pageAi:error instead of returning untranslated source text
    aiProvider.generateStructured = async () => {
      throw new AppError({
        category: ERROR_CATEGORIES.API_RATE_LIMIT,
        code: 'SESSION_QUOTA_EXCEEDED',
        httpStatus: 429,
        message: 'Daily quota exceeded'
      });
    };
    const errRes = await tm.runPageAi('translate', 1, { skipCache: true });
    assert.equal(errRes, null);
    assert.equal(emittedErrors.length, 1);
    assert.equal(emittedErrors[0].error.httpStatus, 429);
  } finally {
    aiProvider.generateStructured = origGenerate;
    offErr();
    textExtractor.clear();
    state.pdfDoc = null;
  }
});

test('mixed-script splitting, single Latin word AI avoidance, CJK Intl.Segmenter tap, glossary boundaries, Wordbook dedup & capability matrix', async () => {
  // 1. Mixed-script boundaries across Arabic, Hindi, Cyrillic, Greek, Tamil <-> Latin
  const arMix = segmentMixedText('مرحبا Hello world.');
  assert.equal(arMix.length, 2);
  assert.equal(arMix[0].language, 'ar');

  const cyrMix = segmentMixedText('Привет мир hello friend.');
  assert.equal(cyrMix.length, 2);
  assert.equal(cyrMix[0].language, 'ru');

  const hiMix = segmentMixedText('नमस्ते भारत good morning.');
  assert.equal(hiMix.length, 2);
  assert.equal(hiMix[0].language, 'hi');

  // 2. Single ASCII Latin word avoids firing extra AI language-detection API call
  let aiDetectCalls = 0;
  const singleRes = await detectLanguageWithFallback(
    'ephemeral',
    async () => {
      aiDetectCalls += 1;
      return { language: 'en', confidence: 0.99 };
    },
    { level: 'selection' }
  );
  assert.equal(aiDetectCalls, 0);
  assert.equal(singleRes.language, 'en');

  // 3. CJK tap word segmentation via Intl.Segmenter
  const jaText = '今日は図書館で歴史の本を読みました。';
  const tapTok = extractWordAroundOffset(jaText, 4, 'ja'); // inside '図書館'
  assert.ok(tapTok);
  assert.ok(tapTok.word.length < jaText.length);
  assert.ok(['図書館', '図書', '館'].includes(tapTok.word) || tapTok.word.length <= 4);

  const zhText = '我们喜欢阅读古老的书籍。';
  const zhTap = extractWordAroundOffset(zhText, 5, 'zh'); // inside '阅读'
  assert.ok(zhTap);
  assert.ok(zhTap.word.length < zhText.length);

  // 4. Glossary canonicalization before duplicate check & Unicode boundary match
  const state = stateManager.getState();
  state.glossaryEntries = [];
  state.documentId = 'doc_gloss_v9';
  await glossaryManager.addOrUpdate(
    { documentId: 'doc_gloss_v9', sourceTerm: 'বাং', targetTerm: 'Bang', sourceLanguage: 'BN', targetLanguage: 'EN' },
    false
  );
  // Updating with canonical lowercase tags deduplicates instead of creating a second row
  await glossaryManager.addOrUpdate(
    { documentId: 'doc_gloss_v9', sourceTerm: 'বাং', targetTerm: 'Bang-updated', sourceLanguage: 'bn', targetLanguage: 'en' },
    false
  );
  assert.equal(state.glossaryEntries.length, 1);
  // Boundary-safe match must NOT false-hit 'বাং' inside 'বাংলাদেশ'
  assert.equal(glossaryManager.findMatchingTerms('বাংলাদেশ একটি সুন্দর দেশ।', { sourceLanguage: 'bn', targetLanguage: 'en', documentId: 'doc_gloss_v9' }).length, 0);

  // 5. Wordbook deduplication keyed by (sourceText, targetLanguage) + RTL preservation
  await indexedDBManager.clearStore(IDB_STORES.WORDBOOK);
  state.savedWords = [];
  const ui = new AppUI();
  ui.els = {};
  const bnSaved = await ui.saveWordToWordbook({ english: 'Book', bangla: 'বই', sourceLanguage: 'en', targetLanguage: 'bn' });
  const arSaved = await ui.saveWordToWordbook({ english: 'Book', bangla: 'كتاب', sourceLanguage: 'en', targetLanguage: 'ar' });
  const bnDup = await ui.saveWordToWordbook({ english: 'book', bangla: 'বই', sourceLanguage: 'en', targetLanguage: 'bn' });
  assert.ok(bnSaved);
  assert.ok(arSaved);
  assert.equal(arSaved.targetDir, 'rtl');
  assert.equal(bnDup, null);
  assert.equal(state.savedWords.length, 2);

  // 6. Capability matrix & TTS voice matching
  assert.equal(aiProvider.checkPairCapability('zgh', 'es', 'basic').supported, false);
  assert.equal(aiProvider.checkPairCapability('qu', 'en', 'basic').supported, false);
  assert.equal(aiProvider.checkPairCapability('zgh', 'es', 'book-ai').supported, true);
  assert.equal(getOcrCapability('zgh').supported, false);
  assert.equal(getOcrCapability('qu').supported, false);
  assert.equal(audioPlayer.speak('ⵜⴰⵎⴰⵣⵉⵖⵜ', 'zgh'), false);

  const voices = [
    { name: 'English US', lang: 'en-US' },
    { name: 'Bengali BD', lang: 'bn-BD' },
    { name: 'French FR', lang: 'fr-FR' }
  ];
  assert.equal(matchSpeechSynthesisVoice(voices, 'bn')?.name, 'Bengali BD');
  assert.equal(matchSpeechSynthesisVoice(voices, 'fr')?.name, 'French FR');
  assert.equal(matchSpeechSynthesisVoice(voices, 'de'), null);
});

test('integration v10: QC post-edit syncs active view, Context Nuance, Recent Lookups & Saved by ID + reading scale persistence', async () => {
  await translationCache.clearAll();
  const state = stateManager.getState();
  state.sourceLanguage = 'en';
  state.targetLanguage = 'bn';
  state.translationMode = 'book-ai';
  state.enableAsyncQc = true;
  state.history = [];
  state.savedWords = [];
  state.documentId = 'doc_v10_sync';

  const origGenerate = aiProvider.generateStructured.bind(aiProvider);
  let qcCalled = false;
  aiProvider.generateStructured = async (opts) => {
    // Validator prompt expects hasGenuineError + reviewedTranslation + contextNuance
    if (opts.systemInstruction.includes('Quality Control')) {
      qcCalled = true;
      return {
        data: {
          hasGenuineError: true,
          needsHumanReview: false,
          uncertain: false,
          reviewedTranslation: 'স্বপ্নালু আলোর মাঝে নানা ছিলেন শান্ত।',
          contextNuance: 'এখানে "স্বপ্নালু আলো" স্মৃতিকাতর আবহ বোঝায় এবং সম্মানসূচক "ছিলেন" ব্যবহৃত হয়েছে।',
          correctionType: 'error',
          notes: ['Refined "বিষণ্ণ আলো" to "স্বপ্নালু আলো" and fixed honorific register.'],
          subscores: {
            meaningAccuracy: 96,
            contextualAccuracy: 96,
            grammarFluency: 96,
            terminologyConsistency: 96,
            completeness: 96
          }
        },
        model: 'gemini-3.5-flash-lite',
        latencyMs: 15
      };
    }
    return {
      data: {
        translatedText: 'বিষণ্ণ অথচ দূরন্ত আলোর মাঝে নানা ছিল শান্ত।',
        nuanceNote: 'এখানে "বিষণ্ণ আলো" বলতে ম্লান আলো বোঝানো হয়েছে।'
      },
      model: 'gemini-3.5-flash-lite',
      latencyMs: 12
    };
  };

  try {
    const tm = new TranslationManager();
    const first = await tm.lookup('Jali l’ s fa9ade stood bathed in wistful light beside Grandfather.');
    assert.ok(first.id);
    // Sanitized text stored cleanly
    assert.ok(first.english.includes("Jalil's"));
    assert.ok(first.english.includes('façade'));

    // Save draft item to wordbook immediately (like user clicking Save before QC completes)
    const ui = new AppUI();
    ui.els = {};
    await ui.saveWordToWordbook(first);

    // Wait briefly for fire-and-forget reviewAsync QC pass to complete
    const deadline = Date.now() + 1500;
    while (!qcCalled && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(qcCalled, true);
    assert.equal(state.currentLookup.bangla, 'স্বপ্নালু আলোর মাঝে নানা ছিলেন শান্ত।');
    assert.equal(state.currentLookup.nuance, 'এখানে "স্বপ্নালু আলো" স্মৃতিকাতর আবহ বোঝায় এবং সম্মানসূচক "ছিলেন" ব্যবহৃত হয়েছে।');
    assert.equal(state.history[0].id, first.id);
    assert.equal(state.history[0].bangla, 'স্বপ্নালু আলোর মাঝে নানা ছিলেন শান্ত।');
    assert.equal(state.history[0].nuance, state.currentLookup.nuance);
    assert.equal(state.savedWords[0].bangla, 'স্বপ্নালু আলোর মাঝে নানা ছিলেন শান্ত।');

    // Reading progress persists both pageNum and zoom scale per documentId
    await database.saveReadingProgress('doc_v10_sync', 7, 'Sample_V10.pdf', 1.45);
    const rec = await database.getReadingProgressRecord('doc_v10_sync');
    assert.equal(rec.pageNum, 7);
    assert.equal(rec.scale, 1.45);
  } finally {
    aiProvider.generateStructured = origGenerate;
  }
});
