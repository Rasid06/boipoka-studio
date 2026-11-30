import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_USER_SETTINGS } from '../../js/config/appConfig.js';
import { LANGUAGE_CODES } from '../../js/config/constants.js';
import {
  LANGUAGE_REGISTRY,
  canonicalizeLanguageTag,
  filterLanguages,
  getTextDirection
} from '../../js/config/languageRegistry.js';
import {
  SOURCE_LANGUAGE_OPTIONS,
  TARGET_LANGUAGE_OPTIONS,
  isSameSourceAndTarget,
  resolveCanonicalSelectionTag
} from '../../js/language/languageConfig.js';
import {
  detectTextLanguage,
  segmentMixedText,
  summarizeDocumentLanguages
} from '../../js/language/languageDetector.js';

test('registry exposes all 24 choices with Auto Detect source default and Bangla target default', () => {
  assert.equal(LANGUAGE_REGISTRY.length, 24);
  assert.equal(SOURCE_LANGUAGE_OPTIONS.length, 25); // Auto + 24 choices
  assert.equal(SOURCE_LANGUAGE_OPTIONS[0].code, LANGUAGE_CODES.AUTO);
  assert.equal(TARGET_LANGUAGE_OPTIONS.length, 24); // Never includes Auto Detect
  assert.equal(TARGET_LANGUAGE_OPTIONS.some((o) => o.code === 'auto'), false);

  assert.equal(DEFAULT_USER_SETTINGS.sourceLanguage, LANGUAGE_CODES.AUTO);
  assert.equal(DEFAULT_USER_SETTINGS.targetLanguage, LANGUAGE_CODES.BN);

  // Malay and Indonesian are separate
  assert.ok(LANGUAGE_REGISTRY.some((l) => l.id === 'ms' && l.englishName === 'Malay'));
  assert.ok(LANGUAGE_REGISTRY.some((l) => l.id === 'id' && l.englishName === 'Indonesian'));

  // Search filter works across English and native names
  assert.ok(filterLanguages('বাংলা').some((l) => l.id === 'bn'));
  assert.ok(filterLanguages('persian').some((l) => l.id === 'fa'));
});

test('BCP 47 canonicalization handles casing, scripts, and CLDR aliases', () => {
  assert.equal(canonicalizeLanguageTag('EN'), 'en');
  assert.equal(canonicalizeLanguageTag('zh_hans'), 'zh-Hans');
  assert.equal(canonicalizeLanguageTag('zh-tw'), 'zh-Hant');
  assert.equal(canonicalizeLanguageTag('in'), 'id');
  assert.equal(canonicalizeLanguageTag('mo'), 'ro');
  assert.equal(canonicalizeLanguageTag('pes'), 'fa');
  assert.equal(canonicalizeLanguageTag('sh'), 'sr-Latn');

  // Variant retention for Berber, Serbo-Croatian, Chinese, Quechua
  assert.equal(resolveCanonicalSelectionTag('ber', 'kab'), 'kab');
  assert.equal(resolveCanonicalSelectionTag('hbs', 'sr-Cyrl'), 'sr-Cyrl');
  assert.equal(resolveCanonicalSelectionTag('zh', 'zh-Hant'), 'zh-Hant');
  assert.equal(resolveCanonicalSelectionTag('qu', 'quz'), 'quz');
});

test('RTL direction applies strictly to Arabic and Persian', () => {
  assert.equal(getTextDirection('ar'), 'rtl');
  assert.equal(getTextDirection('fa'), 'rtl');
  assert.equal(getTextDirection('en'), 'ltr');
  assert.equal(getTextDirection('bn'), 'ltr');
  assert.equal(getTextDirection('ja'), 'ltr');
});

test('multilingual detector identifies realistic paragraph fixtures without mistaking Latin for English', () => {
  const fixtures = [
    ['en', 'By late afternoon, the sky above the wide river turned a brooding grey and the wind carried rain.'],
    ['fr', 'Dans cette bibliothèque ancienne, les livres rares sont conservés avec soin pour les lecteurs curieux.'],
    ['ar', 'في هذه المكتبة القديمة توجد كتب نادرة يقرأها الباحثون كل يوم من الصباح إلى المساء.'],
    ['es', 'En esta biblioteca antigua los libros cuentan historias fascinantes para todos los lectores del mundo.'],
    ['pt', 'Nesta biblioteca antiga os livros guardam memórias importantes para não esquecermos a nossa história.'],
    ['de', 'In dieser alten Bibliothek werden die wertvollen Bücher nicht nur gesammelt sondern auch täglich gelesen.'],
    ['zgh', 'ⵜⴰⵎⴰⵣⵉⵖⵜ ⵜⴳⴰ ⵜⵓⵜⵍⴰⵢⵜ ⵜⴰⵎⵣⵡⴰⵔⵓⵜ ⵏ ⵜⵎⴰⵣⵉⵔⵜ'],
    ['kab', 'Deg temdint n Bgayet, tamaziɣt ur tettettu ara awal n yimezwura i d-yeqqimen deg yidlisen.'],
    ['sw', 'Katika maktaba hii kubwa vitabu vingi vinahifadhiwa kwa ajili ya wasomaji wa kila siku.'],
    ['sr-Latn', 'U ovoj staroj biblioteci knjige su sačuvane za buduće generacije koje vole da čitaju svaki dan.'],
    ['sr-Cyrl', 'У овој старој библиотеци књиге су сачуване за будуће генерације које воле да читају сваки дан.'],
    ['ru', 'В этой старой библиотеке редкие книги хранятся для всех читателей, которые любят историю.'],
    ['ms', 'Di dalam perpustakaan ini terdapat banyak buku yang boleh dibaca oleh pelajar setiap hari.'],
    ['id', 'Di dalam perpustakaan ini saya bisa membaca banyak buku karena koleksinya sangat lengkap setiap hari.'],
    ['it', 'In questa antica biblioteca i libri raccontano molte storie interessanti per tutti gli studenti.'],
    ['zh-Hans', '在这个古老的图书馆里，我们每天都可以阅读许多珍贵的历史书籍。'],
    ['zh-Hant', '在這個古老的圖書館裡，我們每天都可以閱讀許多珍貴的歷史書籍。'],
    ['nl', 'In deze oude bibliotheek worden de boeken niet alleen bewaard maar ook elke dag door studenten gelezen.'],
    ['fa', 'در این کتابخانه قدیمی کتاب‌های ارزشمند بسیاری برای پژوهشگران و خوانندگان نگهداری می‌شود.'],
    ['qu', 'Kay hatun yachay wasipi runakuna ñawpaq kawsaymanta sumaq qillqakunata ñawinchanku.'],
    ['ta', 'இந்த பழமையான நூலகத்தில் பல அரிய தமிழ் புத்தகங்கள் பாதுகாக்கப்படுகின்றன.'],
    ['tr', 'Bu eski kütüphanede öğrenciler için çok değerli kitaplar ve önemli tarihi belgeler bulunmaktadır.'],
    ['ro', 'În această bibliotecă veche cărțile rare sunt păstrate cu grijă pentru cititorii pasionați.'],
    ['el', 'Σε αυτή την παλιά βιβλιοθήκη φυλάσσονται σπάνια βιβλία για όλους τους αναγνώστες.'],
    ['hi', 'इस प्राचीन पुस्तकालय में पाठकों के लिए कई दुर्लभ और महत्वपूर्ण पुस्तकें रखी गई हैं।'],
    ['bn', 'এই প্রাচীন গ্রন্থাগারে পাঠকদের জন্য অনেক দুর্লভ এবং মূল্যবান বাংলা বই সংরক্ষিত আছে।'],
    ['ja', 'この古い図書館では、毎日多くの学生が歴史や文学の貴重な本を読んでいます。']
  ];

  for (const [expected, text] of fixtures) {
    const res = detectTextLanguage(text, { level: 'page' });
    assert.equal(res.language, expected, `Expected "${expected}" for "${text.slice(0, 35)}...", got "${res.language}" (${res.evidence})`);
    assert.equal(res.uncertain, false, `Expected confident detection for "${expected}"`);
  }
});

test('uncertain short or numeric strings remain uncertain', () => {
  const emptyRes = detectTextLanguage('12345 !!!', { level: 'block' });
  assert.equal(emptyRes.language, LANGUAGE_CODES.UNKNOWN);
  assert.equal(emptyRes.uncertain, true);

  const shortToken = detectTextLanguage('de', { level: 'selection' });
  assert.equal(shortToken.uncertain, true);
});

test('N-language mixed segmentation and document aggregation handle >2 languages', () => {
  const mixedText =
    'This chapter introduces resilience. Dans ce chapitre nous parlons de courage. এই অধ্যায়ে সহনশীলতা নিয়ে আলোচনা করা হয়েছে।';
  const segs = segmentMixedText(mixedText);
  assert.equal(segs.length, 3);
  assert.equal(segs[0].language, 'en');
  assert.equal(segs[1].language, 'fr');
  assert.equal(segs[2].language, 'bn');

  const docSummary = summarizeDocumentLanguages([
    { pageNum: 1, detection: detectTextLanguage('This book examines history and literature in detail.', { level: 'page' }) },
    { pageNum: 2, detection: detectTextLanguage('Dans ce chapitre nous étudions la littérature française.', { level: 'page' }) },
    { pageNum: 3, detection: detectTextLanguage('এই অধ্যায়ে বাংলা সাহিত্যের ইতিহাস আলোচনা করা হয়েছে।', { level: 'page' }) }
  ]);
  assert.equal(docSummary.language, LANGUAGE_CODES.MIXED);
  assert.equal(docSummary.isMixed, true);
  assert.equal(docSummary.languagesPresent.length, 3);
  assert.equal(Object.keys(docSummary.perPage).length, 3);
});

test('same-language check respects variants', () => {
  assert.equal(isSameSourceAndTarget('bn', 'bn'), true);
  assert.equal(isSameSourceAndTarget('zh-Hans', 'zh-Hant'), false);
  assert.equal(isSameSourceAndTarget('zh-Hans', 'zh-Hans'), true);
  assert.equal(isSameSourceAndTarget('sr-Latn', 'sr-Cyrl'), false);
});
