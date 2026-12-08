/**
 * BoiPoka Studio v13 — Multilingual Language Detection Engine
 *
 * Combines Unicode script analysis, lexical/character/n-gram statistical scoring
 * across all 24 supported choices, bounded detection caching, N-language mixed
 * segmentation, and optional AI fallback.
 */

import {
  DETECTOR_VERSION,
  LANGUAGE_CODES,
  LANGUAGE_REGISTRY_VERSION
} from '../config/constants.js';
import {
  canonicalizeLanguageTag,
  getRegistryEntry,
  isSupportedLanguageChoice
} from '../config/languageRegistry.js';
import { hashString } from '../utils/helpers.js';
import { perfMonitor } from '../utils/performance.js';
import { getLanguageDisplayName } from './languageConfig.js';
import { analyzeScript } from './scriptDetector.js';

const DETECTION_CACHE = new Map();
const MAX_DETECTION_CACHE = 400;

// Distinctive lexical stopwords & character signals for shared-script languages
const LATIN_PROFILES = {
  en: {
    words: ['the', 'and', 'of', 'to', 'in', 'is', 'that', 'it', 'was', 'for', 'on', 'with', 'they', 'this', 'from', 'by', 'not', 'but', 'have', 'are', 'which', 'were', 'their', 'would', 'there', 'been', 'could', 'when', 'into', 'she', 'his'],
    chars: null,
    bigrams: ['th', 'he', 'in', 'er', 'an', 're', 'on', 'ed', 'nd']
  },
  fr: {
    words: ['le', 'la', 'les', 'des', 'une', 'est', 'dans', 'pour', 'avec', 'sur', 'pas', 'qui', 'que', 'nous', 'vous', 'mais', 'elle', 'sont', 'cette', 'plus', 'aussi', 'être', 'fait', 'tout', 'comme', 'aux', 'ses'],
    chars: /[éèêëàâùûôîïçœæ]/g,
    bigrams: ['es', 'le', 'de', 'en', 're', 'on', 'nt', 'qu', 'ai']
  },
  es: {
    words: ['el', 'la', 'los', 'las', 'de', 'del', 'que', 'en', 'por', 'para', 'con', 'una', 'un', 'como', 'pero', 'más', 'este', 'esta', 'entre', 'sobre', 'también', 'fue', 'son', 'desde', 'cuando', 'todo', 'muy'],
    chars: /[ñáéíóúü¿¡]/g,
    bigrams: ['de', 'en', 'la', 'el', 'es', 'os', 'as', 'ue', 'ra']
  },
  pt: {
    words: ['o', 'a', 'os', 'as', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'não', 'com', 'para', 'uma', 'um', 'por', 'mais', 'como', 'mas', 'foi', 'são', 'entre', 'também', 'muito', 'sobre', 'seu', 'sua', 'está', 'pela', 'pelo'],
    chars: /[ãõçáéíóúâêôà]/g,
    bigrams: ['de', 'os', 'as', 'es', 'ao', 'õe', 'nh', 'lh', 'ra']
  },
  de: {
    words: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'mit', 'auf', 'ein', 'eine', 'ich', 'sie', 'zu', 'von', 'für', 'den', 'dem', 'des', 'auch', 'als', 'sich', 'nach', 'werden', 'wird', 'aber', 'über', 'bei', 'oder'],
    chars: /[äöüß]/g,
    bigrams: ['en', 'er', 'ch', 'de', 'ei', 'ie', 'ge', 'un', 'st']
  },
  it: {
    words: ['il', 'lo', 'la', 'gli', 'che', 'non', 'per', 'con', 'una', 'uno', 'sono', 'della', 'delle', 'degli', 'anche', 'più', 'nel', 'nella', 'come', 'questo', 'questa', 'stato', 'essere', 'dal', 'alla', 'tra'],
    chars: /[àèéìíîòóùú]/g,
    bigrams: ['ch', 'la', 'to', 're', 'le', 'di', 'no', 'on', 'zi']
  },
  nl: {
    words: ['de', 'het', 'een', 'van', 'en', 'in', 'dat', 'op', 'is', 'voor', 'met', 'zijn', 'niet', 'aan', 'ook', 'maar', 'als', 'door', 'wordt', 'worden', 'naar', 'om', 'uit', 'werd', 'hij', 'zij', 'bij'],
    chars: /ij/g,
    bigrams: ['en', 'de', 'ee', 'aa', 'oo', 'ij', 'van', 'ge', 'te']
  },
  tr: {
    words: ['ve', 'bir', 'bu', 'da', 'de', 'için', 'ile', 'olan', 'çok', 'ama', 'gibi', 'olarak', 'daha', 'kadar', 'ancak', 'sonra', 'ben', 'sen', 'biz', 'var', 'yok', 'her', 'ne'],
    chars: /[ğışçöüİ]/g,
    bigrams: ['ar', 'la', 'er', 'le', 'in', 'en', 'ir', 'da', 'an']
  },
  ro: {
    words: ['și', 'în', 'de', 'cu', 'la', 'pentru', 'care', 'este', 'din', 'pe', 'sau', 'mai', 'fost', 'sunt', 'acest', 'această', 'către', 'după', 'într', 'dar', 'nu', 'un', 'unei'],
    chars: /[ăâîșțşţ]/g,
    bigrams: ['re', 'ea', 'ul', 'in', 'de', 'le', 'ar', 'ce', 'și']
  },
  sw: {
    words: ['na', 'ya', 'wa', 'kwa', 'ni', 'katika', 'za', 'la', 'kuwa', 'hii', 'yake', 'watu', 'lakini', 'kwamba', 'pia', 'kama', 'kutoka', 'baada', 'wakati', 'sana', 'ambayo', 'yote'],
    chars: null,
    bigrams: ['wa', 'ya', 'ku', 'ka', 'ki', 'na', 'ma', 'li', 'ni']
  },
  ms: {
    words: ['yang', 'dan', 'di', 'untuk', 'ini', 'itu', 'dengan', 'tidak', 'adalah', 'kerana', 'boleh', 'dalam', 'akan', 'kepada', 'oleh', 'daripada', 'juga', 'tetapi', 'atau', 'awak', 'sahaja', 'kerajaan', 'sebagai', 'bahawa', 'serta'],
    chars: null,
    bigrams: ['an', 'ng', 'ka', 'me', 'be', 'ke', 'di', 'se', 'ya']
  },
  id: {
    words: ['yang', 'dan', 'di', 'untuk', 'ini', 'itu', 'dengan', 'tidak', 'adalah', 'karena', 'bisa', 'dalam', 'akan', 'kepada', 'oleh', 'dari', 'juga', 'tetapi', 'atau', 'saya', 'pada', 'bahwa', 'tersebut', 'mereka', 'sehingga'],
    chars: null,
    bigrams: ['an', 'ng', 'ka', 'me', 'be', 'ke', 'di', 'pe', 'ya']
  },
  'sr-Latn': {
    words: ['je', 'da', 'su', 'se', 'za', 'koji', 'koja', 'nije', 'ili', 'kao', 'što', 'ali', 'sam', 'smo', 'bio', 'bila', 'može', 'ovaj', 'ova', 'prema', 'između', 'godine', 'tako', 'samo'],
    chars: /[ćčđšž]/g,
    bigrams: ['je', 'st', 'ra', 'na', 'ko', 'pr', 'ni', 'ov', 'za']
  },
  qu: {
    words: ['ñuqa', 'qam', 'pay', 'kay', 'chay', 'huk', 'mana', 'icha', 'kawsay', 'llaqta', 'wasi', 'allin', 'runa', 'yaku', 'inti', 'pacha', 'sumaq', 'qillqa', 'simi', 'tayta', 'mama', 'kunan'],
    chars: /[ñ]/g,
    suffixes: ['kuna', 'manta', 'wan', 'paq', 'rayku', 'sqa', 'chka', 'nchik']
  },
  kab: {
    words: ['akk', 'deg', 'ɣef', 'ur', 'ara', 'ad', 'yid', 'neɣ', 'imi', 'am', 'seg', 'dɣa', 'tameṭṭut', 'awal', 'tamazight', 'tamaziɣt', 'axxam', 'tamdint', 'ass', 'iḍ'],
    chars: /[ɣɛḥṛṭẓṣčǧ]/g,
    bigrams: ['th', 'am', 'ta', 'az', 'eg', 'ar', 'al']
  }
};

// Distinctive Persian vs Arabic markers
const PERSIAN_CHARS_RE = /[پچژگک]/g;
const ARABIC_ONLY_CHARS_RE = /[ةأإؤئىك]/g;
const PERSIAN_WORDS = new Set(['است', 'که', 'در', 'این', 'برای', 'می', 'را', 'با', 'از', 'یک', 'شد', 'های', 'آن', 'خود', 'بود', 'شود', 'دارد', 'نیز', 'یا']);
const ARABIC_WORDS = new Set(['في', 'من', 'على', 'إلى', 'أن', 'هذا', 'هذه', 'التي', 'الذي', 'كان', 'كانت', 'مع', 'عن', 'هو', 'هي', 'ما', 'لا', 'قد', 'بين', 'كل']);

// Distinctive Russian vs Serbian Cyrillic markers
const SERBIAN_CYRL_RE = /[ђјљњћџЂЈЉЊЋЏ]/g;
const RUSSIAN_ONLY_CYRL_RE = /[ёйыэъщЁЙЫЭЪЩ]/g;
const RUSSIAN_WORDS = new Set(['и', 'в', 'не', 'на', 'что', 'это', 'как', 'с', 'по', 'для', 'от', 'он', 'она', 'они', 'было', 'быть', 'все', 'его']);
const SERBIAN_CYRL_WORDS = new Set(['је', 'да', 'се', 'су', 'за', 'који', 'која', 'није', 'или', 'као', 'што', 'али', 'овај', 'према', 'између']);

// Chinese Simplified vs Traditional markers
const ZH_SIMP_RE = /[这们国来说为时里会个发对经动面现开见长]/g;
const ZH_TRAD_RE = /[這們國來說為時裡會個發對經動面現開見長]/g;

const HINDI_WORDS = new Set(['और', 'है', 'हैं', 'के', 'का', 'की', 'में', 'को', 'से', 'पर', 'यह', 'वह', 'एक', 'नहीं', 'था', 'थी', 'किया', 'लिए', 'इस', 'कि']);
const BANGLA_WORDS = new Set(['এবং', 'এই', 'একটি', 'করে', 'হয়', 'হয়', 'থেকে', 'তার', 'জন্য', 'করা', 'না', 'যে', 'ও', 'বলে', 'ছিল', 'হয়ে', 'হয়ে', 'আমি', 'তারা', 'আমাদের', 'কিন্তু', 'যদি', 'আর']);

function tokenizeWords(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[\s,.;:!?()[\]{}"'“”«»—–\-\/]+/)
    .filter(Boolean);
}

function detectLatinLanguage(text, level) {
  const words = tokenizeWords(text);
  const lower = text.toLowerCase();
  const scores = {};

  for (const [langTag, profile] of Object.entries(LATIN_PROFILES)) {
    let score = 0;
    const wordSet = new Set(profile.words);

    if (words.length > 0) {
      let hits = 0;
      for (const w of words) {
        if (wordSet.has(w)) hits += 1;
      }
      score += (hits / words.length) * 3.2;
      if (hits >= 2) score += 0.35;
    }

    if (profile.chars) {
      const charMatches = lower.match(profile.chars) || [];
      score += Math.min(1.8, (charMatches.length / Math.max(1, text.length)) * 18);
    }

    if (profile.suffixes && words.length > 0) {
      let sufHits = 0;
      for (const w of words) {
        if (w.length > 4 && profile.suffixes.some((s) => w.endsWith(s))) sufHits += 1;
      }
      score += (sufHits / words.length) * 1.8;
    }

    if (profile.bigrams && lower.length >= 6) {
      let bgHits = 0;
      for (const bg of profile.bigrams) {
        if (lower.includes(bg)) bgHits += 1;
      }
      score += (bgHits / profile.bigrams.length) * 0.45;
    }

    // Disambiguate Croatian vs Serbian Latin when strong hr/bs markers appear
    scores[langTag] = score;
  }

  // Distinguish Indonesian vs Malay slightly more tightly if either scores high
  if (scores.id > 0 && scores.ms > 0) {
    if (/\b(saya|karena|bisa|tetapi|tersebut|sehingga|dari)\b/i.test(text)) scores.id += 0.65;
    if (/\b(awak|kerana|boleh|sahaja|kerajaan|bahawa|serta)\b/i.test(text)) scores.ms += 0.65;
  }

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [bestTag, bestScore] = ranked[0] || ['und', 0];
  const secondScore = ranked[1]?.[1] || 0;
  const margin = bestScore - secondScore;

  // Compute honest confidence & uncertainty — NEVER default all Latin text to English!
  const enoughTokens = level === 'selection' ? words.length >= 1 : words.length >= 3;
  const rawConf = Math.min(0.98, 0.35 + bestScore * 0.25 + margin * 0.2);
  const confidence = Number(Math.max(0.2, rawConf).toFixed(2));
  const uncertain =
    bestScore < 0.38 ||
    !enoughTokens ||
    (words.length < 4 && margin < 0.12) ||
    (text.trim().length < 14 && bestScore < 0.7);

  // If bestScore is near zero, do not falsely pick English
  if (bestScore < 0.18 && words.length >= 2) {
    return {
      language: LANGUAGE_CODES.UNKNOWN,
      confidence: 0.25,
      uncertain: true,
      method: 'latin-statistical',
      evidence: `Insufficient lexical match (top: ${bestTag} @ ${bestScore.toFixed(2)})`
    };
  }

  return {
    language: bestTag,
    confidence,
    uncertain,
    method: 'latin-statistical',
    evidence: `Top ${bestTag} (${bestScore.toFixed(2)}), margin ${margin.toFixed(2)}`
  };
}

function detectArabicScriptLanguage(text) {
  const persianChars = (text.match(PERSIAN_CHARS_RE) || []).length;
  const arabicOnlyChars = (text.match(ARABIC_ONLY_CHARS_RE) || []).length;
  const words = tokenizeWords(text);

  let faHits = 0;
  let arHits = 0;
  for (const w of words) {
    if (PERSIAN_WORDS.has(w)) faHits += 1;
    if (ARABIC_WORDS.has(w)) arHits += 1;
  }

  const faScore = persianChars * 1.4 + faHits * 1.6;
  const arScore = arabicOnlyChars * 1.1 + arHits * 1.6 + (/\bال[\u0600-\u06FF]+/.test(text) ? 0.8 : 0);

  if (faScore === 0 && arScore === 0) {
    return {
      language: LANGUAGE_CODES.UNKNOWN,
      confidence: 0.35,
      uncertain: true,
      method: 'arab-script-lexical',
      evidence: 'Arabic script without clear Arabic or Persian markers'
    };
  }

  const isPersian = faScore > arScore;
  const diff = Math.abs(faScore - arScore);
  const confidence = Number(Math.min(0.98, 0.62 + diff * 0.08).toFixed(2));
  const uncertain = diff < 0.8 || text.trim().length < 6;

  return {
    language: isPersian ? 'fa' : 'ar',
    confidence,
    uncertain,
    method: 'arab-script-lexical',
    evidence: `fa=${faScore.toFixed(1)}, ar=${arScore.toFixed(1)}`
  };
}

function detectCyrillicLanguage(text) {
  const srChars = (text.match(SERBIAN_CYRL_RE) || []).length;
  const ruChars = (text.match(RUSSIAN_ONLY_CYRL_RE) || []).length;
  const words = tokenizeWords(text);

  let ruHits = 0;
  let srHits = 0;
  for (const w of words) {
    if (RUSSIAN_WORDS.has(w)) ruHits += 1;
    if (SERBIAN_CYRL_WORDS.has(w)) srHits += 1;
  }

  const srScore = srChars * 1.8 + srHits * 1.5;
  const ruScore = ruChars * 1.4 + ruHits * 1.5;

  if (srScore === 0 && ruScore === 0) {
    return {
      language: LANGUAGE_CODES.UNKNOWN,
      confidence: 0.4,
      uncertain: true,
      method: 'cyrl-script-lexical',
      evidence: 'Cyrillic script without Russian or Serbian markers'
    };
  }

  const isSerbian = srScore > ruScore;
  const diff = Math.abs(srScore - ruScore);
  return {
    language: isSerbian ? 'sr-Cyrl' : 'ru',
    confidence: Number(Math.min(0.98, 0.65 + diff * 0.08).toFixed(2)),
    uncertain: diff < 0.7 || text.trim().length < 6,
    method: 'cyrl-script-lexical',
    evidence: `ru=${ruScore.toFixed(1)}, sr-Cyrl=${srScore.toFixed(1)}`
  };
}

function detectHanLanguage(text) {
  const simpHits = (text.match(ZH_SIMP_RE) || []).length;
  const tradHits = (text.match(ZH_TRAD_RE) || []).length;
  const variant = tradHits > simpHits ? 'zh-Hant' : 'zh-Hans';
  const charCount = text.replace(/\s+/g, '').length;
  return {
    language: variant,
    confidence: charCount >= 6 ? 0.88 : 0.6,
    uncertain: charCount < 4,
    method: 'han-variant-detector',
    evidence: `simp=${simpHits}, trad=${tradHits}`
  };
}

/**
 * Detect language of any text fragment across all 24 supported language choices.
 */
export function detectTextLanguage(text, options = {}) {
  const startTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const level = options.level || 'block';
  const cleaned = String(text || '').trim();
  const cacheKey = `${DETECTOR_VERSION}|${LANGUAGE_REGISTRY_VERSION}|${level}|${hashString(cleaned)}`;

  if (DETECTION_CACHE.has(cacheKey)) {
    return DETECTION_CACHE.get(cacheKey);
  }

  const scriptStats = analyzeScript(cleaned);

  const finish = (res) => {
    const out = {
      ...res,
      detectorVersion: DETECTOR_VERSION,
      registryVersion: LANGUAGE_REGISTRY_VERSION,
      scriptStats
    };
    if (DETECTION_CACHE.size >= MAX_DETECTION_CACHE) {
      DETECTION_CACHE.delete(DETECTION_CACHE.keys().next().value);
    }
    DETECTION_CACHE.set(cacheKey, out);
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTs;
    perfMonitor.recordLangDetect(elapsed);
    return out;
  };

  if (!cleaned || scriptStats.totalLetters < 2) {
    return finish({
      language: LANGUAGE_CODES.UNKNOWN,
      dominantLanguage: LANGUAGE_CODES.UNKNOWN,
      confidence: 0,
      uncertain: true,
      isMixed: false,
      method: 'empty',
      evidence: 'No alphabetic characters',
      statusText: 'Language uncertain — choose manually'
    });
  }

  if (scriptStats.isMixedScript) {
    const segs = segmentMixedText(cleaned);
    const countsByLang = {};
    for (const s of segs) {
      if (s.language !== LANGUAGE_CODES.UNKNOWN) {
        countsByLang[s.language] = (countsByLang[s.language] || 0) + s.text.length;
      }
    }
    const sortedLangs = Object.entries(countsByLang).sort((a, b) => b[1] - a[1]);
    const dominant = sortedLangs[0]?.[0] || LANGUAGE_CODES.UNKNOWN;
    return finish({
      language: LANGUAGE_CODES.MIXED,
      dominantLanguage: dominant,
      languagesPresent: sortedLangs.map(([l]) => l),
      confidence: sortedLangs.length ? 0.84 : 0.45,
      uncertain: scriptStats.totalLetters < 10,
      isMixed: true,
      method: 'multi-script-segmentation',
      evidence: sortedLangs.map(([l, c]) => `${l}:${c}`).join(', '),
      statusText: `Mixed-language (${sortedLangs.slice(0, 3).map(([l]) => getLanguageDisplayName(l)).join(' + ')})`
    });
  }

  const dom = scriptStats.dominantScript;

  if (dom === 'Beng') {
    const words = tokenizeWords(cleaned);
    const hits = words.filter((w) => BANGLA_WORDS.has(w)).length;
    const conf = Number(Math.min(0.99, 0.82 + (hits / Math.max(1, words.length)) * 0.17).toFixed(2));
    const uncertain = scriptStats.totalLetters < 4;
    return finish({
      language: 'bn',
      dominantLanguage: 'bn',
      confidence: conf,
      uncertain,
      isMixed: false,
      method: 'beng-script-lexical',
      evidence: `Bengali script (${scriptStats.totalLetters} chars)`,
      statusText: uncertain ? 'Language uncertain — choose manually' : 'Detected: Bangla'
    });
  }

  if (dom === 'Taml') {
    const uncertain = scriptStats.totalLetters < 4;
    return finish({
      language: 'ta',
      dominantLanguage: 'ta',
      confidence: uncertain ? 0.55 : 0.96,
      uncertain,
      isMixed: false,
      method: 'taml-script',
      evidence: `Tamil script (${scriptStats.totalLetters} chars)`,
      statusText: uncertain ? 'Language uncertain — choose manually' : 'Detected: Tamil'
    });
  }

  if (dom === 'Grek') {
    const uncertain = scriptStats.totalLetters < 4;
    return finish({
      language: 'el',
      dominantLanguage: 'el',
      confidence: uncertain ? 0.55 : 0.96,
      uncertain,
      isMixed: false,
      method: 'grek-script',
      evidence: `Greek script (${scriptStats.totalLetters} chars)`,
      statusText: uncertain ? 'Language uncertain — choose manually' : 'Detected: Greek'
    });
  }

  if (dom === 'Tfng') {
    const uncertain = scriptStats.totalLetters < 5;
    return finish({
      language: 'zgh',
      dominantLanguage: 'zgh',
      confidence: uncertain ? 0.5 : 0.85,
      uncertain,
      isMixed: false,
      method: 'tfng-script',
      evidence: `Tifinagh script (${scriptStats.totalLetters} chars)`,
      statusText: uncertain ? 'Language uncertain — choose manually' : 'Detected: Berber / Tamazight (zgh)'
    });
  }

  if (dom === 'Deva') {
    const words = tokenizeWords(cleaned);
    const hits = words.filter((w) => HINDI_WORDS.has(w)).length;
    // Devanagari can be Hindi, Marathi, Nepali, Sanskrit — verify Hindi markers!
    const uncertain = scriptStats.totalLetters < 5 || (words.length >= 3 && hits === 0);
    const conf = uncertain ? 0.52 : Number(Math.min(0.97, 0.72 + (hits / Math.max(1, words.length)) * 0.25).toFixed(2));
    return finish({
      language: 'hi',
      dominantLanguage: 'hi',
      confidence: conf,
      uncertain,
      isMixed: false,
      method: 'deva-script-lexical',
      evidence: `Devanagari script, Hindi markers=${hits}/${words.length}`,
      statusText: uncertain ? 'Devanagari uncertain — confirm Hindi manually' : 'Detected: Hindi'
    });
  }

  if (dom === 'Jpan') {
    const uncertain = scriptStats.totalLetters < 3;
    return finish({
      language: 'ja',
      dominantLanguage: 'ja',
      confidence: uncertain ? 0.6 : 0.97,
      uncertain,
      isMixed: false,
      method: 'kana-han-detector',
      evidence: `Kana=${(scriptStats.counts.Hira || 0) + (scriptStats.counts.Kana || 0)}, Han=${scriptStats.counts.Hani || 0}`,
      statusText: uncertain ? 'Language uncertain — choose manually' : 'Detected: Japanese'
    });
  }

  if (dom === 'Hani') {
    const hanRes = detectHanLanguage(cleaned);
    return finish({
      ...hanRes,
      dominantLanguage: hanRes.language,
      isMixed: false,
      statusText: hanRes.uncertain
        ? 'Han script uncertain (Chinese vs Japanese Kanji) — choose manually'
        : `Detected: ${getLanguageDisplayName(hanRes.language)}`
    });
  }

  if (dom === 'Arab') {
    const arRes = detectArabicScriptLanguage(cleaned);
    return finish({
      ...arRes,
      dominantLanguage: arRes.language,
      isMixed: false,
      statusText: arRes.uncertain
        ? 'Language uncertain — choose manually'
        : `Detected: ${getLanguageDisplayName(arRes.language)}`
    });
  }

  if (dom === 'Cyrl') {
    const cyRes = detectCyrillicLanguage(cleaned);
    return finish({
      ...cyRes,
      dominantLanguage: cyRes.language,
      isMixed: false,
      statusText: cyRes.uncertain
        ? 'Language uncertain — choose manually'
        : `Detected: ${getLanguageDisplayName(cyRes.language)}`
    });
  }

  if (dom === 'Latn') {
    const latRes = detectLatinLanguage(cleaned, level);
    return finish({
      ...latRes,
      dominantLanguage: latRes.language,
      isMixed: false,
      statusText: latRes.uncertain
        ? 'Language uncertain — choose manually'
        : `Detected: ${getLanguageDisplayName(latRes.language)}`
    });
  }

  return finish({
    language: LANGUAGE_CODES.UNKNOWN,
    dominantLanguage: LANGUAGE_CODES.UNKNOWN,
    confidence: 0,
    uncertain: true,
    isMixed: false,
    method: 'fallback-unknown',
    evidence: 'Unrecognized script',
    statusText: 'Language uncertain — choose manually'
  });
}

/**
 * Segment mixed-language text into contiguous language runs across any N supported languages.
 */
export function segmentMixedText(text) {
  const str = String(text || '').trim();
  if (!str) return [];

  // Split by sentence terminators across Latin, Bengali, Devanagari, Arabic, CJK, and newlines
  const parts = str.split(/(?<=[।.!?؟。！？\n])\s*/).filter(Boolean);
  const segments = [];

  for (const part of parts) {
    const script = analyzeScript(part);
    // If a single sentence switches scripts mid-sentence, split cleanly across Arabic, Hindi, Bengali, Cyrillic, Greek, Tamil, Tifinagh, CJK, and Latin in BOTH directions
    if (script.isMixedScript) {
      const NON_LATIN_SCRIPTS = '[\\u0600-\\u06FF\\u0750-\\u077F\\u0900-\\u097F\\u0980-\\u09FF\\u0B80-\\u0BFF\\u0400-\\u04FF\\u0370-\\u03FF\\u2D30-\\u2D7F\\u3040-\\u30FF\\u4E00-\\u9FFF]';
      const LATIN_LETTERS = '[A-Za-z\\u00C0-\\u024F]';
      const CJK_OR_KANA = '[\\u3040-\\u30FF\\u4E00-\\u9FFF]';
      const splitBoundaryRe = new RegExp(
        `(?<=${NON_LATIN_SCRIPTS})\\s+(?=${LATIN_LETTERS})|` +
          `(?<=${LATIN_LETTERS})\\s+(?=${NON_LATIN_SCRIPTS})|` +
          `(?<=${CJK_OR_KANA})\\s*(?=${LATIN_LETTERS})|` +
          `(?<=${LATIN_LETTERS})\\s*(?=${CJK_OR_KANA})|` +
          `(?<=[\\u0600-\\u06FF])\\s+(?=[\\u0900-\\u097F\\u0980-\\u09FF\\u0B80-\\u0BFF\\u0400-\\u04FF\\u0370-\\u03FF])|` +
          `(?<=[\\u0900-\\u097F\\u0980-\\u09FF\\u0B80-\\u0BFF\\u0400-\\u04FF\\u0370-\\u03FF])\\s+(?=[\\u0600-\\u06FF])`,
        'g'
      );
      const subRuns = part.split(splitBoundaryRe).map((r) => r.trim()).filter(Boolean);
      for (const run of subRuns) {
        const det = detectTextLanguage(run, { level: 'block' });
        const runScript = analyzeScript(run).dominantScript;
        let lang = det.isMixed ? det.dominantLanguage : det.language;
        if ((!lang || lang === LANGUAGE_CODES.UNKNOWN) && runScript) {
          if (runScript === 'Arab') lang = 'ar';
          else if (runScript === 'Cyrl') lang = 'ru';
          else if (runScript === 'Deva') lang = 'hi';
          else if (runScript === 'Beng') lang = 'bn';
          else if (runScript === 'Taml') lang = 'ta';
          else if (runScript === 'Grek') lang = 'el';
          else if (runScript === 'Latn') lang = 'en';
        }
        const prev = segments[segments.length - 1];
        if (prev && prev.language === lang && lang !== LANGUAGE_CODES.UNKNOWN) {
          prev.text = `${prev.text} ${run}`;
        } else {
          segments.push({ text: run, language: lang });
        }
      }
      continue;
    }

    const det = detectTextLanguage(part, { level: 'block' });
    const lang = det.isMixed ? det.dominantLanguage : det.language;
    const prev = segments[segments.length - 1];
    if (prev && prev.language === lang && lang !== LANGUAGE_CODES.UNKNOWN) {
      prev.text = `${prev.text} ${part}`;
    } else {
      segments.push({ text: part, language: lang });
    }
  }
  return segments;
}

/**
 * Aggregate per-page language detections across ANY N languages (not just EN/BN).
 */
export function summarizeDocumentLanguages(pageDetections = []) {
  if (!pageDetections.length) {
    return {
      language: LANGUAGE_CODES.UNKNOWN,
      confidence: 0,
      uncertain: true,
      isMixed: false,
      byLanguage: {},
      statusText: 'Language uncertain — choose manually',
      perPage: {}
    };
  }

  const byLanguage = {};
  const perPage = {};
  let confSum = 0;
  let counted = 0;
  let hasMixedPage = false;

  for (const item of pageDetections) {
    const det = item.detection;
    perPage[item.pageNum] = det;
    if (!det || det.language === LANGUAGE_CODES.UNKNOWN || det.language === 'unknown') continue;
    counted += 1;
    confSum += det.confidence || 0;

    if (det.language === LANGUAGE_CODES.MIXED) {
      hasMixedPage = true;
      for (const lang of det.languagesPresent || [det.dominantLanguage]) {
        if (lang && lang !== LANGUAGE_CODES.UNKNOWN) {
          byLanguage[lang] = (byLanguage[lang] || 0) + 1;
        }
      }
    } else {
      byLanguage[det.language] = (byLanguage[det.language] || 0) + 1;
    }
  }

  const distinctLangs = Object.entries(byLanguage).sort((a, b) => b[1] - a[1]);
  if (counted === 0 || distinctLangs.length === 0) {
    return {
      language: LANGUAGE_CODES.UNKNOWN,
      confidence: 0,
      uncertain: true,
      isMixed: false,
      byLanguage: {},
      statusText: 'Language uncertain — choose manually',
      perPage
    };
  }

  const avgConf = Number((confSum / counted).toFixed(2));
  const isMixed = hasMixedPage || distinctLangs.length > 1;
  const dominantLanguage = distinctLangs[0][0];

  if (isMixed) {
    const summaryNames = distinctLangs.slice(0, 3).map(([l]) => getLanguageDisplayName(l)).join(' + ');
    return {
      language: LANGUAGE_CODES.MIXED,
      dominantLanguage,
      languagesPresent: distinctLangs.map(([l]) => l),
      byLanguage,
      confidence: avgConf,
      uncertain: avgConf < 0.55,
      isMixed: true,
      statusText: `Mixed-language (${summaryNames})`,
      perPage
    };
  }

  const uncertain = avgConf < 0.6;
  return {
    language: dominantLanguage,
    dominantLanguage,
    byLanguage,
    confidence: avgConf,
    uncertain,
    isMixed: false,
    statusText: uncertain
      ? 'Language uncertain — choose manually'
      : `Detected: ${getLanguageDisplayName(dominantLanguage)}`,
    perPage
  };
}

/**
 * Optional AI fallback accepting all 24 canonical language tags + 'mixed'.
 */
export async function detectLanguageWithFallback(text, aiDetectFn = null, options = {}) {
  const local = detectTextLanguage(text, options);
  const trimmed = String(text || '').trim();
  if (!local.uncertain || typeof aiDetectFn !== 'function' || trimmed.length < 4) {
    return local;
  }

  // Avoid firing extra paid AI language-detection API requests on unambiguous single ASCII Latin words
  const isSinglePlainLatinWord = /^[A-Za-z'-]{3,40}$/.test(trimmed);
  if (isSinglePlainLatinWord) {
    return {
      ...local,
      language: local.language && local.language !== LANGUAGE_CODES.UNKNOWN ? local.language : LANGUAGE_CODES.EN,
      method: 'latin-single-word-local',
      statusText: `Detected: ${getLanguageDisplayName(local.language && local.language !== LANGUAGE_CODES.UNKNOWN ? local.language : LANGUAGE_CODES.EN)}`
    };
  }
  try {
    const aiRes = await aiDetectFn(text);
    const rawTag = String(aiRes?.language || '').trim();
    if (!rawTag) return local;

    const canon = canonicalizeLanguageTag(rawTag);
    if (canon === LANGUAGE_CODES.MIXED || (isSupportedLanguageChoice(canon) && getRegistryEntry(canon))) {
      const conf = Number(aiRes.confidence);
      const validConf = Number.isFinite(conf) ? Math.max(local.confidence, Math.min(0.99, conf)) : local.confidence;
      return {
        ...local,
        language: canon,
        dominantLanguage: canon === LANGUAGE_CODES.MIXED ? local.dominantLanguage : canon,
        confidence: validConf,
        uncertain: Boolean(aiRes.uncertain),
        isMixed: canon === LANGUAGE_CODES.MIXED,
        method: 'ai-fallback',
        statusText:
          canon === LANGUAGE_CODES.MIXED
            ? 'Mixed-language (AI)'
            : `Detected: ${getLanguageDisplayName(canon)} (AI)`
      };
    }
  } catch {
    // Keep honest local uncertainty
  }
  return local;
}
