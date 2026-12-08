import test from 'node:test';
import assert from 'node:assert/strict';

import { RequestManager } from '../../js/api/requestManager.js';
import { sanitizeErrorMessage } from '../../js/core/errorHandler.js';
import {
  cleanExtractedText,
  evaluateTextUsability,
  normalizeTextContentForSelection,
  reconstructTextOrder,
  sanitizeExtractedText
} from '../../js/pdf/textExtractor.js';
import {
  cleanJoinedSelectionString,
  extractWordAroundOffset,
  inspectSelectionRange,
  mergeSelectionRects
} from '../../js/pdf/selectionManager.js';
import { chunkTextBySentences } from '../../js/translation/chunkManager.js';
import { prepareBanglaForTTS, sanitizeBanglaTtsText } from '../../js/utils/banglaTtsPrep.js';
import { isSingleWordSelection, normalizeWordToken } from '../../js/utils/helpers.js';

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

test('sanitizeExtractedText & cleanExtractedText repair PDF/OCR apostrophes, ligatures, italic boundaries, and line breaks', () => {
  const raw = "Jali l’ s fa9ade near the*kolba,* door \u200Bﬁxed ﬂoor Didi ?\nre-\nplanted";
  const clean = cleanExtractedText(raw);
  assert.ok(clean.includes("Jalil's"));
  assert.ok(clean.includes('façade'));
  assert.ok(clean.includes('the kolba,'));
  assert.ok(clean.includes('fixed floor'));
  assert.ok(clean.includes('Didi?'));
  assert.ok(clean.includes('replanted'));
  assert.equal(sanitizeExtractedText(raw), clean);

  // Tapping italicized word or beside leading/trailing punctuation strips punctuation cleanly
  const tapLeading = extractWordAroundOffset('*kolba,*', 0, 'en');
  assert.equal(tapLeading?.word, 'kolba');
  const tapTrailing = extractWordAroundOffset('a “harami.”', 9, 'en');
  assert.equal(tapTrailing?.word, 'harami');
});

test('prepareBanglaForTTS cleans markdown/URL noise and chunks strictly on sentence/clause boundaries', () => {
  const dirty =
    '# **অধ্যায় ১** [https://example.com]\n• প্রথম বাক্যে মারিয়াম ছোট্ট কলবার সামনে দাঁড়িয়ে ছিল। দ্বিতীয় বাক্যে সকালের হালকা রোদ পাইন বনের ওপর নেমে এল!\n• তৃতীয় বাক্যে নদীর পাড়ে দূরন্ত হাওয়া বইতে শুরু করল এবং পাখিরা ডেকে উঠল? চতুর্থ বাক্যটি আরও সুন্দর।';
  const sanitized = sanitizeBanglaTtsText(dirty);
  assert.equal(sanitized.includes('https://'), false);
  assert.equal(sanitized.includes('**'), false);
  assert.equal(sanitized.includes('#'), false);

  const chunks = prepareBanglaForTTS(dirty);
  assert.ok(chunks.length >= 1);
  assert.ok(chunks.every((c) => c.length <= 260));
  assert.ok(chunks.join(' ').includes('মারিয়াম'));

  // Very long single sentence without sentence terminators splits strictly on commas/spaces <= 260 chars
  const longClause =
    'এই দীর্ঘ বাক্যটি মূলত গল্পের বর্ণনায় ব্যবহার করা হয়েছে, যেখানে গ্রামের মেঠো পথ পেরিয়ে, বটগাছের ছায়া ঘেঁষে, পুরোনো নদীর পাড় ধরে, নীল আকাশের নিচে, সোনালি ধানের খেতের পাশ দিয়ে, মানুষজন হেঁটে চলেছে, এবং সন্ধ্যার ঠিক আগে বাড়ি ফিরে আসছে, সবার মনে তখন এক অদ্ভুত প্রশান্তি বিরাজ করছে।';
  const longChunks = prepareBanglaForTTS(longClause);
  assert.ok(longChunks.length >= 2);
  assert.ok(longChunks.every((c) => c.length <= 260));
});

test('normalizeTextContentForSelection reorders scrambled single-column PDF streams into reading order without scrambling 2-column pages', () => {
  const vp = { scale: 1, width: 600, transform: [1, 0, 0, -1, 0, 800] };
  const scrambled = {
    items: [
      { str: 'First', dir: 'ltr', width: 30, transform: [12, 0, 0, 12, 72, 700], hasEOL: false },
      { str: 'Bottom', dir: 'ltr', width: 40, transform: [12, 0, 0, 12, 72, 500], hasEOL: true },
      { str: 'top', dir: 'ltr', width: 25, transform: [12, 0, 0, 12, 140, 700], hasEOL: true },
      { str: 'Second', dir: 'ltr', width: 42, transform: [12, 0, 0, 12, 72, 680], hasEOL: true }
    ]
  };
  const norm = normalizeTextContentForSelection(scrambled, vp);
  assert.deepEqual(
    norm.items.map((i) => i.str),
    ['First', 'top', 'Second', 'Bottom']
  );

  // Clean 2-column academic page preserves column-major reading order (all left column before right column)
  const twoColItems = [];
  for (let i = 0; i < 8; i++) {
    twoColItems.push({ str: `L${i}`, dir: 'ltr', width: 120, transform: [12, 0, 0, 12, 60, 700 - i * 24], hasEOL: true });
  }
  for (let i = 0; i < 8; i++) {
    twoColItems.push({ str: `R${i}`, dir: 'ltr', width: 120, transform: [12, 0, 0, 12, 340, 700 - i * 24], hasEOL: true });
  }
  const normCol = normalizeTextContentForSelection({ items: twoColItems }, vp);
  assert.deepEqual(
    normCol.items.map((i) => i.str),
    ['L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']
  );

  // Word-by-word single-column novel (no item straddling midX, normal word gap across midX) must stay row-ordered, NOT split into left/right halves!
  const wordNovelItems = [];
  for (let row = 0; row < 5; row++) {
    const y = 700 - row * 22;
    wordNovelItems.push({ str: `W${row}a`, dir: 'ltr', width: 40, transform: [12, 0, 0, 12, 80, y], hasEOL: false });
    wordNovelItems.push({ str: `W${row}b`, dir: 'ltr', width: 40, transform: [12, 0, 0, 12, 240, y], hasEOL: false });
    wordNovelItems.push({ str: `W${row}c`, dir: 'ltr', width: 40, transform: [12, 0, 0, 12, 294, y], hasEOL: false });
    wordNovelItems.push({ str: `W${row}d`, dir: 'ltr', width: 40, transform: [12, 0, 0, 12, 460, y], hasEOL: true });
  }
  // Scramble one item upward to trigger reorder
  const tmp = wordNovelItems[2];
  wordNovelItems[2] = wordNovelItems[9];
  wordNovelItems[9] = tmp;
  const normNovel = normalizeTextContentForSelection({ items: wordNovelItems }, vp);
  assert.deepEqual(
    normNovel.items.slice(0, 4).map((i) => i.str),
    ['W0a', 'W0b', 'W0c', 'W0d']
  );

  // cleanJoinedSelectionString rejoins hyphenated breaks, normalizes spaces, and adds space after punctuation
  const cleaned = cleanJoinedSelectionString('She   hand-\n  grabbed   her eyes,both   looked  at  once.Her');
  assert.equal(cleaned, 'She handgrabbed her eyes, both looked at once. Her');

  // mergeSelectionRects merges word gaps on the same line without bridging separate lines or wide non-selected gaps
  const merged = mergeSelectionRects([
    { left: 20, top: 100, width: 30, height: 14 },
    { left: 55, top: 100, width: 40, height: 14 },
    { left: 160, top: 100, width: 35, height: 14 },
    { left: 20, top: 122, width: 80, height: 14 }
  ]);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged[0], { left: 20, top: 100, width: 75, height: 14 });
  assert.deepEqual(merged[1], { left: 160, top: 100, width: 35, height: 14 });
  assert.deepEqual(merged[2], { left: 20, top: 122, width: 80, height: 14 });

  // inspectSelectionRange rejects collapsed, single-char, and punctuation-only selections so translation never runs on invalid selections
  assert.equal(inspectSelectionRange(null).valid, false);
  assert.equal(inspectSelectionRange({ isCollapsed: true, rangeCount: 0 }).valid, false);
  assert.equal(
    inspectSelectionRange({
      isCollapsed: false,
      rangeCount: 1,
      getRangeAt: () => ({ collapsed: false }),
      toString: () => '  ... --  '
    }).valid,
    false
  );
});

test('word extraction handles curly apostrophes, compound hyphens, double-hyphen boundaries, and Bengali tokens', () => {
  assert.equal(normalizeWordToken('“didn’t,”'), "didn't");
  assert.equal(normalizeWordToken('‘Mariam’s’'), "Mariam's");
  assert.equal(isSingleWordSelection('didn’t'), true);
  assert.equal(isSingleWordSelection('Jalil’s'), true);
  assert.equal(isSingleWordSelection('blue-and-white'), true);
  assert.equal(isSingleWordSelection('harami--bastard--meant'), false);
  assert.equal(isSingleWordSelection('harami—bastard—meant'), false);

  // Tapping on curly apostrophe or trailing 't / 's extracts full contraction/possessive
  assert.equal(extractWordAroundOffset('But the jinn didn’t come', 17, 'en')?.word, "didn't");
  assert.equal(extractWordAroundOffset('But the jinn didn’t come', 18, 'en')?.word, "didn't");
  assert.equal(extractWordAroundOffset('slipped from Mariam’s fingers', 20, 'en')?.word, "Mariam's");

  // Single hyphen stays joined; double hyphen / em-dash splits distinct words cleanly
  assert.equal(extractWordAroundOffset('each blue-and-white porcelain', 9, 'en')?.word, 'blue-and-white');
  assert.equal(extractWordAroundOffset('word harami--bastard--meant Nor', 15, 'en')?.word, 'bastard');
  assert.equal(extractWordAroundOffset('word harami—bastard—meant Nor', 6, 'en')?.word, 'harami');

  // Bengali multi-char and 1-char standalone words
  assert.equal(extractWordAroundOffset('মারিয়াম ও নানা', 2, 'bn')?.word, 'মারিয়াম');
  assert.equal(extractWordAroundOffset('মারিয়াম ও নানা', 9, 'bn')?.word, 'ও');
});
