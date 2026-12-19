import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  APP_NAME,
  APP_VERSION,
  APP_VERSION_BADGE,
  DETECTOR_VERSION,
  LANGUAGE_REGISTRY_VERSION,
  PROMPT_VERSION
} from '../../js/config/version.js';
import { ACCENT_PRESETS, VALID_THEMES } from '../../js/config/appConfig.js';
import {
  cleanJoinedSelectionString,
  extractWordAroundOffset,
  mergeSelectionRects
} from '../../js/pdf/selectionManager.js';
import {
  normalizeTextContentForSelection,
  reconstructTextOrder
} from '../../js/pdf/textExtractor.js';
import { buildTranslationContext } from '../../js/translation/contextBuilder.js';
import {
  FUZZY_DEDUP_WINDOW,
  FUZZY_SIMILARITY_THRESHOLD,
  MAX_LOOKUP_HISTORY,
  SELECTION_DEBOUNCE_MS,
  createDebouncedLookupTrigger,
  isFuzzyDuplicateLookup,
  isValidLookupCandidate,
  snapToWordBoundaries,
  upsertLookupHistory
} from '../../js/translation/lookupHistory.js';
import { StreamingSentenceDrainer } from '../../js/audio/sentenceStreamer.js';
import { TtsCircuitBreaker, ttsCircuitBreaker } from '../../js/audio/ttsCircuitBreaker.js';
import { BanglaNeuralPlayer } from '../../js/utils/banglaNeuralPlayer.js';
import { SETTINGS_CATEGORIES, searchSettingsCatalog } from '../../js/settings/settingsSchema.js';
import { IDB_STORES, indexedDBManager } from '../../js/storage/indexedDBManager.js';
import { database } from '../../js/storage/database.js';
import { translationCache } from '../../js/translation/translationCache.js';
import { buildGroundedFallbackQuiz, gradeQuizSubmission } from '../../js/ui/quizUI.js';
import { getWordOfTheDay } from '../../js/library/wordOfDay.js';
import {
  countDueCards,
  createInitialSm2State,
  isCardDue,
  previewNextIntervals,
  scheduleSm2Review
} from '../../js/learning/sm2.js';
import {
  generateSampleEpubBuffer,
  hasZipMagicHeader,
  isEpubFile,
  parseXhtmlToBlocks
} from '../../js/epub/epubReader.js';
import { getSpoilerFreeSamplePages } from '../../js/ui/recapUI.js';
import { QUOTE_CARD_THEMES, renderQuoteCardToCanvas } from '../../js/ui/quoteCardUI.js';
import { SplitViewUI, splitTranslationSentences } from '../../js/ui/splitViewUI.js';
import { GeminiServerService } from '../../backend/services/geminiService.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

function collectSourceFiles(relDir) {
  const fullDir = path.join(ROOT_DIR, relDir);
  const out = [];
  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    const abs = path.join(fullDir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(path.join(relDir, entry.name)));
    } else if (/\.(js|mjs|html|json|webmanifest|md)$/i.test(entry.name)) {
      out.push(abs);
    }
  }
  return out;
}

test('v13 Suite 1: Version 13.0.0 metadata, 5 themes & zero stale v9/v10 or deprecated TTS strings', () => {
  assert.equal(APP_VERSION, '13.0.0');
  assert.equal(APP_VERSION_BADGE, 'v13');
  assert.equal(APP_NAME, 'BoiPoka Studio v13');
  assert.ok(PROMPT_VERSION.startsWith('v13'));
  assert.equal(LANGUAGE_REGISTRY_VERSION, '13.0.0');
  assert.ok(DETECTOR_VERSION.startsWith('v13'));

  // All 5 theme modes + 5 accent color presets exist
  for (const mode of ['amoled', 'dark', 'sepia', 'light', 'system']) {
    assert.equal(VALID_THEMES.includes(mode), true, `Missing theme mode: ${mode}`);
  }
  assert.ok(ACCENT_PRESETS.emerald && ACCENT_PRESETS.emerald.hex === '#10B981');

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '13.0.0');

  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'public', 'manifest.webmanifest'), 'utf8')
  );
  assert.ok(manifest.name.includes('BoiPoka Studio v13'));

  // Scan all UI, backend, and AI prompt files for stale v9/v10/10.0.0 or deprecated TTS model
  const filesToAudit = [
    path.join(ROOT_DIR, 'index.html'),
    path.join(ROOT_DIR, 'package.json'),
    path.join(ROOT_DIR, 'README.md'),
    path.join(ROOT_DIR, 'public', 'manifest.webmanifest'),
    ...collectSourceFiles('js'),
    ...collectSourceFiles('backend')
  ];

  const staleBrandRe = /\bv(9|10)(\.0(\.0)?)?\b|10\.0\.0/i;
  const deprecatedTtsRe = new RegExp(['gemini-3\\.1-flash', 'tts-preview'].join('-'), 'i');

  for (const absPath of filesToAudit) {
    const content = fs.readFileSync(absPath, 'utf8');
    const rel = path.relative(ROOT_DIR, absPath);
    assert.equal(
      staleBrandRe.test(content),
      false,
      `Found stale v9/v10 branding or prompt string in ${rel}`
    );
    assert.equal(
      deprecatedTtsRe.test(content),
      false,
      `Found deprecated TTS preview model reference in ${rel}`
    );
  }
});

test('v13 Suite 2: Word, Sentence, and Paragraph selection accuracy preservation', () => {
  // 1. Word selection (curly apostrophes normalized cleanly, compound hyphens, double-hyphen boundaries, Bengali words)
  assert.equal(extractWordAroundOffset("Mariam’s mother waited.", 3, 'en')?.word, "Mariam's");
  assert.equal(extractWordAroundOffset('A well-known writer arrived.', 5, 'en')?.word, 'well-known');
  assert.equal(extractWordAroundOffset('wait--she whispered softly', 2, 'en')?.word, 'wait');
  assert.equal(extractWordAroundOffset('wait--she whispered softly', 7, 'en')?.word, 'she');
  assert.equal(extractWordAroundOffset('নদীর পাড়ে নিস্তব্ধ সন্ধ্যা।', 6, 'bn')?.word, 'পাড়ে');

  // 2. Sentence selection & surrounding context extraction
  const pageText =
    "Twilight settled quietly over the estuary. Nadia opened her grandfather's annotated journal by lantern light. Outside, the monsoon rain began to fall.";
  const cleanedSel = cleanJoinedSelectionString(
    'Nadia opened her grandfather’s\nannotated journal by lantern light.'
  );
  assert.equal(
    cleanedSel,
    "Nadia opened her grandfather's annotated journal by lantern light."
  );
  const ctx = buildTranslationContext({
    selectedText: 'annotated journal',
    pageText,
    sourceLanguage: 'en',
    targetLanguage: 'bn'
  });
  assert.equal(ctx.previousSentence, 'Twilight settled quietly over the estuary.');
  assert.ok(ctx.currentParagraph.includes('annotated journal by lantern light'));
  assert.equal(ctx.followingSentence, 'Outside, the monsoon rain began to fall.');

  // 3. Multi-line / paragraph selection geometry & reading-order preservation
  const mergedRects = mergeSelectionRects([
    { left: 40, top: 100, right: 160, bottom: 118, width: 120, height: 18 },
    { left: 162, top: 100, right: 310, bottom: 118, width: 148, height: 18 },
    { left: 40, top: 124, right: 280, bottom: 142, width: 240, height: 18 }
  ]);
  assert.equal(mergedRects.length, 2, 'Same-line fragments merge while multi-line geometry stays distinct');

  const vp = { scale: 1, width: 600, transform: [1, 0, 0, -1, 0, 800] };
  const ordered = normalizeTextContentForSelection(
    {
      items: [
        { str: 'Paragraph two.', dir: 'ltr', width: 90, transform: [12, 0, 0, 12, 72, 640], hasEOL: true },
        { str: 'Paragraph one.', dir: 'ltr', width: 90, transform: [12, 0, 0, 12, 72, 700], hasEOL: true }
      ]
    },
    vp
  );
  const fullOrder = reconstructTextOrder(ordered.items);
  assert.ok(fullOrder.indexOf('Paragraph one.') < fullOrder.indexOf('Paragraph two.'));
});

test('v13 Suite 3: Smart Recent Lookups (word-boundary snapping, 350ms debounce, <2 char filter, >=80% fuzzy dedup, 20-entry cap)', async () => {
  assert.equal(SELECTION_DEBOUNCE_MS, 350);
  assert.equal(MAX_LOOKUP_HISTORY, 20);
  assert.equal(FUZZY_DEDUP_WINDOW, 5);
  assert.equal(FUZZY_SIMILARITY_THRESHOLD, 0.8);

  // 1. Word-boundary snapping
  assert.equal(
    snapToWordBoundaries('First editio', 'First edition of the novel was printed in 1924.'),
    'First edition'
  );
  assert.equal(
    snapToWordBoundaries('st edition', 'First edition of the novel was printed in 1924.'),
    'First edition'
  );
  assert.equal(
    snapToWordBoundaries('novel', 'First edition of the novel was printed in 1924.'),
    'novel'
  );

  // 2. Minimum length (<2 chars) & punctuation-only rejection
  assert.equal(isValidLookupCandidate(''), false);
  assert.equal(isValidLookupCandidate('a'), false);
  assert.equal(isValidLookupCandidate('?!...'), false);
  assert.equal(isValidLookupCandidate('—'), false);
  assert.equal(isValidLookupCandidate('ab'), true);
  assert.equal(isValidLookupCandidate('夢'), true, 'Single CJK ideograph remains valid');

  // 3. 350ms debounce coalesces rapid selection drags into a single lookup call
  const fired = [];
  const debounced = createDebouncedLookupTrigger((val) => fired.push(val), SELECTION_DEBOUNCE_MS);
  debounced('First ed');
  await new Promise((r) => setTimeout(r, 80));
  debounced('First edit');
  await new Promise((r) => setTimeout(r, 80));
  debounced('First editio');
  assert.equal(fired.length, 0, 'Must not fire before 350ms quiet window');
  await new Promise((r) => setTimeout(r, 410));
  assert.deepEqual(fired, ['First editio']);

  // 4. >=80% fuzzy deduplication against last 5 entries updates & bumps instead of duplicating
  assert.equal(isFuzzyDuplicateLookup('First editio', 'First edition'), true);
  let history = [];
  history = upsertLookupHistory(history, {
    id: 'lk1',
    english: 'First editio',
    bangla: 'প্রথম সংস্করণ (খসড়া)',
    contextSentence: 'First edition of the novel',
    sourceLanguage: 'en',
    targetLanguage: 'bn'
  });
  assert.equal(history.length, 1);
  assert.equal(history[0].english, 'First edition', 'Partial drag snapped to full word boundary');

  history = upsertLookupHistory(history, {
    id: 'lk2',
    english: 'luminous',
    bangla: 'দীপ্তিময়',
    sourceLanguage: 'en',
    targetLanguage: 'bn'
  });
  assert.equal(history.length, 2);

  // Re-looking up >=80% similar string within last 5 entries bumps & updates existing entry (no duplicate)
  history = upsertLookupHistory(history, {
    id: 'lk3',
    english: 'First edition!',
    bangla: 'প্রথম সংস্করণ',
    sourceLanguage: 'en',
    targetLanguage: 'bn'
  });
  assert.equal(history.length, 2, 'Fuzzy duplicate must update & bump rather than adding a 3rd item');
  assert.equal(history[0].bangla, 'প্রথম সংস্করণ');

  // Punctuation-only / 1-char entries are ignored
  history = upsertLookupHistory(history, { english: '?', bangla: '?' });
  history = upsertLookupHistory(history, { english: 'x', bangla: 'এক্স' });
  assert.equal(history.length, 2);

  // 5. Rolling 20-entry cap across genuinely distinct literary terms
  const distinctWords = [
    'ephemeral',
    'equanimity',
    'harbinger',
    'fortitude',
    'sanctuary',
    'solitude',
    'nostalgia',
    'chronicle',
    'silhouette',
    'estuary',
    'monsoon',
    'lantern',
    'manuscript',
    'archipelago',
    'constellation',
    'labyrinth',
    'reverie',
    'crescendo',
    'wanderlust',
    'melancholy',
    'albatross',
    'tapestry',
    'quintessence',
    'serendipity',
    'eloquence'
  ];
  for (let i = 0; i < distinctWords.length; i++) {
    history = upsertLookupHistory(history, {
      id: `unique-${i}`,
      english: distinctWords[i],
      bangla: `শব্দার্থ ${i}`,
      sourceLanguage: 'en',
      targetLanguage: 'bn'
    });
  }
  assert.equal(history.length, 20, 'Recent Lookups must strictly cap at 20 entries');
  assert.equal(history[0].english, 'eloquence');
});

test('v13 Suite 4: Streaming audiobook sentence drainer, 404 circuit breaker & Web Speech TTS fallback', async () => {
  // 1. StreamingSentenceDrainer drains sentences incrementally on ।, !, ?, ., \n without breaking Mr. or 3.14
  const drainer = new StreamingSentenceDrainer();
  assert.deepEqual(drainer.push('নদীর বুকে ভোরের আলো '), []);
  const s1 = drainer.push('ছড়িয়ে পড়ল। তখন Dr. করিম ');
  assert.deepEqual(s1, ['নদীর বুকে ভোরের আলো ছড়িয়ে পড়ল।']);

  const s2 = drainer.push('বললেন ৩.১৪ কিমি দূরে ঘাট! কী অপূর্ব দৃশ্য? ');
  assert.deepEqual(s2, ['তখন Dr. করিম বললেন ৩.১৪ কিমি দূরে ঘাট!', 'কী অপূর্ব দৃশ্য?']);

  drainer.push('Mr. Roy waited quietly. Next line\nFinal tail without punctuation');
  assert.deepEqual(drainer.flush(), ['Final tail without punctuation']);
  assert.equal(drainer.getAllSentences().length, 6);

  // 2. Standalone TtsCircuitBreaker permanent 404 trip + transient cooldown
  const cb = new TtsCircuitBreaker({ transientThreshold: 2, cooldownMs: 5000 });
  assert.equal(cb.isOpen(1000), false);
  cb.recordFailure(503, 1000);
  assert.equal(cb.isOpen(1000), false);
  cb.recordFailure(503, 1200);
  assert.equal(cb.isOpen(2000), true, 'Opens after reaching transient threshold');
  assert.equal(cb.isOpen(7000), false, 'Auto-recovers after cooldown window');

  const perm = cb.recordFailure({ status: 404, message: 'MODEL_NOT_FOUND' }, 8000);
  assert.equal(perm.open, true);
  assert.equal(perm.permanent, true);
  assert.equal(cb.isOpen(99999999), true, '404 model-unavailable trip stays open for entire session');

  // 3. BanglaNeuralPlayer + singleton circuit breaker: 404 trips breaker & routes immediately to Web Speech fallback with 0 repeat fetches
  ttsCircuitBreaker.reset();
  let networkCalls = 0;
  let fallbackCalls = 0;
  try {
    const player = new BanglaNeuralPlayer({
      circuitBreaker: ttsCircuitBreaker,
      fetchFn: async () => {
        networkCalls += 1;
        return new Response(JSON.stringify({ error: 'TTS endpoint 404' }), { status: 404 });
      }
    });

    await player.play('প্রথম বাক্যটি শোনানো হচ্ছে।', { id: 'cb-1' }, () => {
      fallbackCalls += 1;
      return true;
    });
    assert.equal(networkCalls, 1);
    assert.equal(fallbackCalls, 1);
    assert.equal(ttsCircuitBreaker.isOpen(), true);

    // Second play must NOT hit network again (0 repeat 404 retries) and must fall back immediately
    await player.play('দ্বিতীয় বাক্যটি শোনানো হচ্ছে।', { id: 'cb-2' }, () => {
      fallbackCalls += 1;
      return true;
    });
    assert.equal(networkCalls, 1, 'Circuit breaker must block repeat 404 TTS network retries');
    assert.equal(fallbackCalls, 2, 'Web Speech fallback must execute seamlessly');
  } finally {
    ttsCircuitBreaker.reset();
  }
});

test('v13 Suite 5: Offline Bangla/English Settings search & strict Developer Mode gating', () => {
  assert.equal(SETTINGS_CATEGORIES.length, 10, 'Settings must expose all 10 categories A-J');

  // Default state (developerMode: false) hides Category I from category list AND search results
  const defaultAll = searchSettingsCatalog('', { developerMode: false });
  assert.equal(defaultAll.visibleCategoryIds.length, 9);
  assert.equal(defaultAll.visibleCategoryIds.includes('cat-developer'), false);

  for (const devQuery of ['developer', 'ডেভেলপার', 'diagnostics', 'circuit breaker', 'backend']) {
    const gatedRes = searchSettingsCatalog(devQuery, { developerMode: false });
    assert.equal(
      gatedRes.hasMatches,
      false,
      `Developer query "${devQuery}" must be strictly hidden when developerMode is false`
    );
    assert.equal(gatedRes.visibleCategoryIds.includes('cat-developer'), false);
  }

  // Enabling Developer Mode unlocks Category I in both full view and Bangla/English search
  const unlockedDev = searchSettingsCatalog('ডেভেলপার', { developerMode: true });
  assert.equal(unlockedDev.hasMatches, true);
  assert.ok(unlockedDev.visibleCategoryIds.includes('cat-developer'));

  // Offline Bangla & English keyword search hits exact target categories
  const bnVoice = searchSettingsCatalog('কণ্ঠ', { developerMode: false });
  assert.equal(bnVoice.hasMatches, true);
  assert.ok(bnVoice.visibleCategoryIds.includes('cat-audio'));

  const bnTheme = searchSettingsCatalog('অ্যামোলেড', { developerMode: false });
  assert.equal(bnTheme.hasMatches, true);
  assert.ok(bnTheme.visibleCategoryIds.includes('cat-appearance'));

  const bnFont = searchSettingsCatalog('ফন্ট', { developerMode: false });
  assert.equal(bnFont.hasMatches, true);
  assert.ok(bnFont.visibleCategoryIds.includes('cat-reading'));

  const enCache = searchSettingsCatalog('cache', { developerMode: false });
  assert.equal(enCache.hasMatches, true);
  assert.ok(enCache.visibleCategoryIds.includes('cat-storage'));

  const emptySearch = searchSettingsCatalog('nonexistent-xyz-9999', { developerMode: true });
  assert.equal(emptySearch.hasMatches, false);
  assert.equal(emptySearch.matchedItems.length, 0);
});

test('v13 Suite 6: Safe Cache Clear strictly preserves books, progress, bookmarks, highlights, notes, wordbook & glossary', async () => {
  const docId = 'sha256_safe_cache_doc_v13';

  // Populate protected user data across all 7 user stores
  await database.savePdfMetadata(docId, { documentId: docId, fileName: 'Protected_Book.pdf', numPages: 42 });
  await indexedDBManager.put(IDB_STORES.BOOK_BINARIES, docId, { bytes: new Uint8Array([1, 2, 3, 4]) });
  await database.saveReadingProgress(docId, 19, 'Protected_Book.pdf', 1.35);
  await database.saveBookmark({ id: 'bm_safe_1', documentId: docId, pageNum: 19, label: 'Chapter 3' });
  await database.saveHighlight({ id: 'hl_safe_1', documentId: docId, pageNum: 19, text: 'Protected highlight', color: 'emerald' });
  await database.saveNote({ id: 'nt_safe_1', documentId: docId, pageNum: 19, content: 'Protected study note' });
  await database.saveWordbookEntry({ id: 'wb_safe_1', english: 'equanimity', bangla: 'অবিচলতা', savedAt: new Date().toISOString() });
  await database.saveGlossaryEntry({
    id: 'gl_safe_1',
    documentId: docId,
    sourceTerm: 'estuary',
    targetTerm: 'মোহনা',
    sourceLanguage: 'en',
    targetLanguage: 'bn',
    locked: true
  });

  // Populate disposable AI & OCR caches
  await indexedDBManager.put(IDB_STORES.TRANSLATION_CACHE, 'tc_temp_1', { bangla: 'অস্থায়ী' });
  await indexedDBManager.put(IDB_STORES.PAGE_AI_RESULTS, 'pai_temp_1', { translatedText: 'পৃষ্ঠা অনুবাদ' });
  await database.saveOcrResult('ocr_temp_1', { text: 'Scanned OCR line' });

  const before = await database.getCounts();
  assert.ok(before.translationCache >= 1);
  assert.ok(before.pageAiResults >= 1);
  assert.ok(before.ocrResults >= 1);

  // Execute Safe Cache Clear
  await database.clearCaches();
  await translationCache.clearAll();

  const after = await database.getCounts();
  assert.equal(after.translationCache, 0, 'Translation cache must be cleared');
  assert.equal(after.pageAiResults, 0, 'Page AI cache must be cleared');
  assert.equal(after.ocrResults, 0, 'OCR cache must be cleared');

  // Verify 100% of user data remains completely intact
  assert.equal((await database.getPdfMetadata(docId))?.fileName, 'Protected_Book.pdf');
  assert.ok((await indexedDBManager.get(IDB_STORES.BOOK_BINARIES, docId))?.bytes);
  assert.equal(await database.getReadingProgress(docId), 19);
  assert.equal((await database.getBookmarks(docId)).some((b) => b.id === 'bm_safe_1'), true);
  assert.equal((await database.getHighlights(docId)).some((h) => h.id === 'hl_safe_1'), true);
  assert.equal((await database.getNotes(docId)).some((n) => n.id === 'nt_safe_1'), true);
  assert.equal((await database.getAllWordbookEntries()).some((w) => w.id === 'wb_safe_1'), true);
  assert.equal((await database.getGlossaryEntries(docId)).some((g) => g.id === 'gl_safe_1'), true);
});

test('v13 Suite 7: Quiz grading, deterministic Word of the Day, SM-2 scheduling, EPUB, Spoiler-Free Recap, Quote Card & Split-View', async () => {
  // 1. Quiz generation & deterministic interactive grading
  const samplePassage =
    'Across the wide estuary of the Meghna, twilight arrived with a luminous hush that turned every wooden boat into a drifting silhouette. Nadia stood by the brass railing with an old leather notebook, contemplating how resilient rivers carry centuries of unspoken memory.';
  const fallbackQuiz = buildGroundedFallbackQuiz(samplePassage, 3, 'exam');
  assert.ok(fallbackQuiz.mcqs.length >= 2);
  assert.ok(fallbackQuiz.shortQa.length >= 1);

  const partialGrade = gradeQuizSubmission(fallbackQuiz, { 0: fallbackQuiz.mcqs[0].correctIndex });
  assert.equal(partialGrade.answeredCount, 1);
  assert.equal(partialGrade.score, 1);
  assert.equal(partialGrade.isComplete, false);

  const fullAnswers = {};
  fallbackQuiz.mcqs.forEach((q, idx) => {
    fullAnswers[idx] = idx === 0 ? q.correctIndex : (q.correctIndex + 1) % q.options.length;
  });
  const finalGrade = gradeQuizSubmission(fallbackQuiz, fullAnswers);
  assert.equal(finalGrade.isComplete, true);
  assert.equal(finalGrade.score, 1);
  assert.equal(finalGrade.totalQuestions, fallbackQuiz.mcqs.length);
  assert.equal(finalGrade.results[0].isCorrect, true);
  assert.equal(finalGrade.results[1].isCorrect, false);

  // 2. Deterministic Word of the Day rotation & empty-wordbook fallback
  const emptyFallbackA = getWordOfTheDay([], '2026-12-12');
  const emptyFallbackB = getWordOfTheDay([], '2026-12-12');
  assert.equal(emptyFallbackA.fromUserWordbook, false);
  assert.deepEqual(emptyFallbackA, emptyFallbackB, 'Same date must deterministically pick the exact same Word of the Day');

  const userWords = [
    { english: 'solitude', bangla: 'নির্জনতা' },
    { english: 'resilience', bangla: 'সহনশীলতা' },
    { english: 'epiphany', bangla: 'আকস্মিক উপলব্ধি' },
    { english: 'sanctuary', bangla: 'আশ্রয়স্থল' }
  ];
  const userWodA = getWordOfTheDay(userWords, '2026-12-12');
  const userWodB = getWordOfTheDay(userWords, '2026-12-12');
  assert.equal(userWodA.fromUserWordbook, true);
  assert.equal(userWodA.word.english, userWodB.word.english);
  const distinctAcrossMonth = new Set(
    Array.from({ length: 14 }, (_, d) => getWordOfTheDay(userWords, `2026-12-${String(d + 1).padStart(2, '0')}`).word.english)
  );
  assert.ok(distinctAcrossMonth.size >= 2, 'Word of the Day must rotate across calendar days');

  // 3. SM-2 Spaced Repetition scheduling & due-card counting
  const t0 = 1_700_000_000_000;
  const initSm2 = createInitialSm2State(t0);
  assert.equal(isCardDue({ sm2: initSm2 }, t0), true);

  const afterGood1 = scheduleSm2Review(initSm2, 'good', t0);
  assert.equal(afterGood1.repetitions, 1);
  assert.equal(afterGood1.intervalDays, 1);
  assert.equal(isCardDue({ sm2: afterGood1 }, t0 + 1000), false);
  assert.equal(isCardDue({ sm2: afterGood1 }, afterGood1.dueAt), true);

  const afterGood2 = scheduleSm2Review(afterGood1, 'good', afterGood1.dueAt);
  assert.equal(afterGood2.repetitions, 2);
  assert.equal(afterGood2.intervalDays, 6);

  const afterEasy = scheduleSm2Review(afterGood2, 'easy', afterGood2.dueAt);
  assert.ok(afterEasy.intervalDays > afterGood2.intervalDays);
  assert.ok(afterEasy.easeFactor > afterGood2.easeFactor);

  const afterHard = scheduleSm2Review(afterEasy, 'hard', afterEasy.dueAt);
  assert.ok(afterHard.easeFactor < afterEasy.easeFactor);

  const afterAgain = scheduleSm2Review(afterHard, 'again', afterHard.dueAt);
  assert.equal(afterAgain.repetitions, 0);
  assert.equal(afterAgain.intervalDays, 0);

  const intervals = previewNextIntervals(afterGood1);
  assert.equal(intervals.again, '10m');
  assert.equal(intervals.good, '6d');
  assert.equal(
    countDueCards([{ sm2: afterGood1 }, { sm2: initSm2 }, {}], t0 + 1000),
    2,
    'Only cards with dueAt <= now or unreviewed cards count as due'
  );

  // 4. EPUB archive generator, magic header validation & XHTML block parser
  assert.equal(isEpubFile('Echoes.epub'), true);
  assert.equal(isEpubFile('Echoes.pdf'), false);
  const epubBuf = await generateSampleEpubBuffer();
  assert.equal(hasZipMagicHeader(epubBuf), true);
  const parsedChapter = parseXhtmlToBlocks(
    '<html><body><h1>Chapter 1</h1><p>First literary paragraph.</p><p>Second literary paragraph.</p></body></html>'
  );
  assert.equal(parsedChapter.title, 'Chapter 1');
  assert.ok(parsedChapter.blocks.length >= 2);

  // 5. Spoiler-Free Story Recap page guard (never accesses any page > currentPage)
  const sampledAtPage4 = getSpoilerFreeSamplePages(120, 4);
  assert.deepEqual(sampledAtPage4, [1, 2, 3, 4]);
  const sampledAtPage25 = getSpoilerFreeSamplePages(200, 25);
  assert.ok(sampledAtPage25.every((p) => p >= 1 && p <= 25), 'Recap sampler must NEVER exceed currentPage');

  // 6. Bilingual Quote Card Canvas renderer across all 4 themes
  const drawOps = [];
  const mockCanvas = {
    width: 0,
    height: 0,
    getContext() {
      return {
        font: '',
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        measureText: (s) => ({ width: String(s).length * 14 }),
        createLinearGradient: () => ({ addColorStop() {} }),
        fillRect: (...a) => drawOps.push(['fillRect', ...a]),
        strokeRect: (...a) => drawOps.push(['strokeRect', ...a]),
        fillText: (txt) => drawOps.push(['fillText', txt]),
        beginPath() {},
        moveTo() {},
        lineTo() {},
        stroke() {}
      };
    }
  };
  for (const themeId of Object.keys(QUOTE_CARD_THEMES)) {
    const dim = renderQuoteCardToCanvas(mockCanvas, {
      themeId,
      sourceText: 'Literature remains an enduring sanctuary.',
      banglaText: 'সাহিত্য চিরকালের এক নিরাপদ আশ্রয়স্থল।',
      bookTitle: 'Echoes of the Meghna',
      pageNum: 7
    });
    assert.equal(dim.width, 1080);
    assert.ok(dim.height >= 1080);
    assert.equal(dim.themeId, themeId);
  }
  assert.ok(drawOps.some((op) => op[0] === 'fillText' && String(op[1]).includes('BoiPoka Studio v13')));

  // 7. Bilingual Split-View sentence splitter & open/close state machine
  const splitSents = splitTranslationSentences('প্রথম বাংলা বাক্য। দ্বিতীয় বাক্যটি কি স্পষ্ট? তৃতীয় বাক্য!');
  assert.deepEqual(splitSents, ['প্রথম বাংলা বাক্য।', 'দ্বিতীয় বাক্যটি কি স্পষ্ট?', 'তৃতীয় বাক্য!']);
  const splitUi = new SplitViewUI();
  assert.equal(splitUi.isOpen, false);
});

test('v13 Suite 8: GeminiServerService.generateStream handles passage responseSchema, trailing SSE lines & truncated stream recovery without HTTP 500', async () => {
  const encoder = new TextEncoder();

  // 1. Structured passage translation via generateStream (no inlineImage passed -> must NOT throw ReferenceError)
  const sseChunks = [
    'data: {"candidates":[{"content":{"parts":[{"text":"{\\"translatedText\\":\\"এই বইটি আমার চোখের নূর হারিস ও ফারাহ"}]},"index":0}]}\n\n',
    // Final SSE line intentionally has NO trailing newline to verify stream tail flush
    'data: {"candidates":[{"content":{"parts":[{"text":" এবং আফগানিস্তানের নারীদের উদ্দেশ্যে উৎসর্গীকৃত।\\",\\"nuanceNote\\":\\"নূর অর্থ আলো।\\"}"}]},"index":0}]}'
  ];

  const geminiSvc = new GeminiServerService({
    apiKey: 'test-gemini-server-key',
    defaultModel: 'gemini-3.5-flash-lite',
    fetchImpl: async (url) => {
      assert.ok(String(url).includes(':streamGenerateContent?alt=sse'));
      let idx = 0;
      const stream = new ReadableStream({
        pull(controller) {
          if (idx < sseChunks.length) {
            controller.enqueue(encoder.encode(sseChunks[idx++]));
          } else {
            controller.close();
          }
        }
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' }
      });
    }
  });

  const deltas = [];
  const streamRes = await geminiSvc.generateStream(
    {
      model: 'gemini-flash-lite-latest',
      thinkingSpeed: 'fast',
      systemInstruction: 'Translate into literary Bangla JSON.',
      userPrompt: 'This book is dedicated to Haris and Farah, both the noor of my eyes, and to the women of Afghanistan.',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          translatedText: { type: 'STRING' },
          nuanceNote: { type: 'STRING' }
        },
        required: ['translatedText']
      }
    },
    (delta) => deltas.push(delta)
  );

  assert.equal(deltas.length, 2);
  assert.ok(streamRes.data?.translatedText.includes('আফগানিস্তানের নারীদের'));
  assert.equal(streamRes.model, 'gemini-flash-lite-latest');

  // 2. Truncated SSE structured JSON transparently recovers via single-shot generate()
  let fallbackGenerateCalled = false;
  const recoveringSvc = new GeminiServerService({
    apiKey: 'test-gemini-server-key',
    fetchImpl: async (url) => {
      if (String(url).includes(':streamGenerateContent')) {
        const brokenStream = new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"{\\"translatedText\\":\\"অসম্পূর্ণ"}]}]}\n\n')
            );
            controller.close();
          }
        });
        return new Response(brokenStream, { status: 200 });
      }
      fallbackGenerateCalled = true;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '{"translatedText":"সম্পূর্ণ বাংলা অনুবাদ।","nuanceNote":""}' }]
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
  });

  const recovered = await recoveringSvc.generateStream({
    model: 'gemini-flash-lite-latest',
    userPrompt: 'Test passage',
    responseSchema: {
      type: 'OBJECT',
      properties: { translatedText: { type: 'STRING' } }
    }
  });
  assert.equal(fallbackGenerateCalled, true, 'Truncated SSE JSON must recover via single-shot generate()');
  assert.equal(recovered.data?.translatedText, 'সম্পূর্ণ বাংলা অনুবাদ।');
});
