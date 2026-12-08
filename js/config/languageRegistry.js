/**
 * BoiPoka Studio v13 — Central 24-Language Registry & BCP 47 / CLDR Canonicalizer
 *
 * Single source of truth for UI selectors, script/language detection,
 * translation capabilities, OCR capability matrix, RTL layout, and font stacks.
 */

export const LANGUAGE_REGISTRY = [
  {
    id: 'en',
    canonicalTag: 'en',
    englishName: 'English',
    nativeName: 'English',
    aliases: ['en', 'eng', 'english'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: true },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'eng',
      note: 'Verified English OCR'
    },
    tts: { supported: true, langPrefix: 'en', note: 'Browser SpeechSynthesis + Backend/Cloud' },
    fontStack: "'Crimson Pro', 'Inter', Georgia, serif"
  },
  {
    id: 'fr',
    canonicalTag: 'fr',
    englishName: 'French',
    nativeName: 'Français',
    aliases: ['fr', 'fra', 'fre', 'french', 'français'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'fra',
      note: 'Standard Tesseract French traineddata'
    },
    tts: { supported: true, langPrefix: 'fr', note: 'Browser SpeechSynthesis' },
    fontStack: "'Crimson Pro', 'Inter', Georgia, serif"
  },
  {
    id: 'ar',
    canonicalTag: 'ar',
    englishName: 'Arabic',
    nativeName: 'العربية',
    aliases: ['ar', 'ara', 'arb', 'arabic', 'العربية'],
    scripts: ['Arab'],
    direction: 'rtl',
    segmentation: 'space-shaping',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'ara',
      note: 'Standard Tesseract Arabic traineddata (RTL)'
    },
    tts: { supported: true, langPrefix: 'ar', note: 'Browser SpeechSynthesis' },
    fontStack: "'Noto Naskh Arabic', 'Amiri', 'Segoe UI', Tahoma, sans-serif"
  },
  {
    id: 'es',
    canonicalTag: 'es',
    englishName: 'Spanish',
    nativeName: 'Español',
    aliases: ['es', 'spa', 'spanish', 'español'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'spa',
      note: 'Standard Tesseract Spanish traineddata'
    },
    tts: { supported: true, langPrefix: 'es', note: 'Browser SpeechSynthesis' },
    fontStack: "'Crimson Pro', 'Inter', Georgia, serif"
  },
  {
    id: 'pt',
    canonicalTag: 'pt',
    englishName: 'Portuguese',
    nativeName: 'Português',
    aliases: ['pt', 'por', 'portuguese', 'português'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'por',
      note: 'Standard Tesseract Portuguese traineddata'
    },
    tts: { supported: true, langPrefix: 'pt', note: 'Browser SpeechSynthesis' },
    fontStack: "'Crimson Pro', 'Inter', Georgia, serif"
  },
  {
    id: 'de',
    canonicalTag: 'de',
    englishName: 'German',
    nativeName: 'Deutsch',
    aliases: ['de', 'deu', 'ger', 'german', 'deutsch'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'deu',
      note: 'Standard Tesseract German traineddata'
    },
    tts: { supported: true, langPrefix: 'de', note: 'Browser SpeechSynthesis' },
    fontStack: "'Crimson Pro', 'Inter', Georgia, serif"
  },
  {
    id: 'ber',
    canonicalTag: 'zgh',
    englishName: 'Berber / Tamazight',
    nativeName: 'ⵜⴰⵎⴰⵣⵉⵖⵜ / Tamaziɣt',
    aliases: ['ber', 'zgh', 'tzm', 'kab', 'berber', 'tamazight', 'amazigh'],
    scripts: ['Tfng', 'Latn', 'Arab'],
    direction: 'ltr',
    segmentation: 'space',
    requiresVariantSelection: true,
    defaultVariant: 'zgh',
    variants: [
      { tag: 'zgh', label: 'Standard Moroccan Tamazight (zgh)', script: 'Tfng', direction: 'ltr' },
      { tag: 'tzm', label: 'Central Atlas Tamazight (tzm)', script: 'Tfng', direction: 'ltr' },
      { tag: 'kab', label: 'Kabyle (kab)', script: 'Latn', direction: 'ltr' }
    ],
    detectionSupport: 'partial',
    translationSupport: { ai: true, instantCloud: false, offlineDict: false },
    ocr: {
      supported: false,
      engine: 'tesseract.js@5',
      traineddata: null,
      note: 'Translation supported via AI; local Tesseract.js OCR unavailable for Tamazight/Tifinagh'
    },
    tts: { supported: false, langPrefix: 'zgh', note: 'OS TTS voice typically unavailable' },
    fontStack: "'Noto Sans Tifinagh', 'Inter', sans-serif",
    notes: 'Tamazight spans distinct varieties (zgh, tzm, kab) and scripts (Tifinagh, Latin, Arabic).'
  },
  {
    id: 'sw',
    canonicalTag: 'sw',
    englishName: 'Swahili',
    nativeName: 'Kiswahili',
    aliases: ['sw', 'swa', 'swahili', 'kiswahili'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'swa',
      note: 'Standard Tesseract Swahili traineddata'
    },
    tts: { supported: true, langPrefix: 'sw', note: 'Browser SpeechSynthesis (OS-dependent)' },
    fontStack: "'Inter', sans-serif"
  },
  {
    id: 'hbs',
    canonicalTag: 'sr-Latn',
    englishName: 'Serbo-Croatian',
    nativeName: 'Srpskohrvatski / Српскохрватски',
    aliases: ['sh', 'hbs', 'sr', 'sr-latn', 'sr-cyrl', 'hr', 'bs', 'serbian', 'croatian', 'bosnian', 'serbo-croatian'],
    scripts: ['Latn', 'Cyrl'],
    direction: 'ltr',
    segmentation: 'space',
    requiresVariantSelection: true,
    defaultVariant: 'sr-Latn',
    variants: [
      { tag: 'sr-Latn', label: 'Serbian — Latin (sr-Latn)', script: 'Latn', direction: 'ltr', traineddata: 'srp_latn' },
      { tag: 'sr-Cyrl', label: 'Serbian — Cyrillic (sr-Cyrl)', script: 'Cyrl', direction: 'ltr', traineddata: 'srp' },
      { tag: 'hr', label: 'Croatian (hr)', script: 'Latn', direction: 'ltr', traineddata: 'hrv' },
      { tag: 'bs', label: 'Bosnian (bs)', script: 'Latn', direction: 'ltr', traineddata: 'bos' }
    ],
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'srp_latn',
      variantTraineddata: {
        'sr-Latn': 'srp_latn',
        'sr-Cyrl': 'srp',
        sr: 'srp',
        hr: 'hrv',
        bs: 'bos'
      },
      note: 'Supports srp_latn, srp, hrv, bos'
    },
    tts: { supported: true, langPrefix: 'sr', note: 'Browser SpeechSynthesis (sr/hr/bs)' },
    fontStack: "'Inter', 'Noto Serif', sans-serif",
    notes: 'CLDR canonicalizes legacy "sh" to sr/hr/bs; Serbian Latin and Cyrillic are tracked as script variants.'
  },
  {
    id: 'ru',
    canonicalTag: 'ru',
    englishName: 'Russian',
    nativeName: 'Русский',
    aliases: ['ru', 'rus', 'russian', 'русский'],
    scripts: ['Cyrl'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'rus',
      note: 'Standard Tesseract Russian traineddata'
    },
    tts: { supported: true, langPrefix: 'ru', note: 'Browser SpeechSynthesis' },
    fontStack: "'Inter', 'Segoe UI', sans-serif"
  },
  {
    id: 'ms',
    canonicalTag: 'ms',
    englishName: 'Malay',
    nativeName: 'Bahasa Melayu',
    aliases: ['ms', 'msa', 'may', 'zsm', 'malay', 'bahasa melayu'],
    scripts: ['Latn', 'Arab'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'msa',
      note: 'Standard Tesseract Malay traineddata (distinct from Indonesian)'
    },
    tts: { supported: true, langPrefix: 'ms', note: 'Browser SpeechSynthesis' },
    fontStack: "'Inter', sans-serif"
  },
  {
    id: 'id',
    canonicalTag: 'id',
    englishName: 'Indonesian',
    nativeName: 'Bahasa Indonesia',
    aliases: ['id', 'in', 'ind', 'indonesian', 'bahasa indonesia'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'ind',
      note: 'Standard Tesseract Indonesian traineddata (distinct from Malay)'
    },
    tts: { supported: true, langPrefix: 'id', note: 'Browser SpeechSynthesis' },
    fontStack: "'Inter', sans-serif"
  },
  {
    id: 'it',
    canonicalTag: 'it',
    englishName: 'Italian',
    nativeName: 'Italiano',
    aliases: ['it', 'ita', 'italian', 'italiano'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'ita',
      note: 'Standard Tesseract Italian traineddata'
    },
    tts: { supported: true, langPrefix: 'it', note: 'Browser SpeechSynthesis' },
    fontStack: "'Crimson Pro', 'Inter', Georgia, serif"
  },
  {
    id: 'zh',
    canonicalTag: 'zh-Hans',
    englishName: 'Chinese (Mandarin)',
    nativeName: '中文 (普通话)',
    aliases: ['zh', 'cmn', 'zh-cn', 'zh-tw', 'zh-hans', 'zh-hant', 'chinese', 'mandarin', '中文'],
    scripts: ['Hans', 'Hant', 'Hani'],
    direction: 'ltr',
    segmentation: 'cjk',
    requiresVariantSelection: true,
    defaultVariant: 'zh-Hans',
    variants: [
      { tag: 'zh-Hans', label: 'Mandarin — Simplified (zh-Hans)', script: 'Hans', direction: 'ltr', traineddata: 'chi_sim' },
      { tag: 'zh-Hant', label: 'Mandarin — Traditional (zh-Hant)', script: 'Hant', direction: 'ltr', traineddata: 'chi_tra' }
    ],
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'chi_sim',
      variantTraineddata: {
        'zh-Hans': 'chi_sim',
        'zh-Hant': 'chi_tra',
        zh: 'chi_sim'
      },
      note: 'Supports chi_sim and chi_tra'
    },
    tts: { supported: true, langPrefix: 'zh', note: 'Browser SpeechSynthesis' },
    fontStack: "'Noto Sans SC', 'Noto Sans TC', 'Microsoft YaHei', 'PingFang SC', sans-serif"
  },
  {
    id: 'nl',
    canonicalTag: 'nl',
    englishName: 'Dutch',
    nativeName: 'Nederlands',
    aliases: ['nl', 'nld', 'dut', 'dutch', 'nederlands'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'nld',
      note: 'Standard Tesseract Dutch traineddata'
    },
    tts: { supported: true, langPrefix: 'nl', note: 'Browser SpeechSynthesis' },
    fontStack: "'Inter', sans-serif"
  },
  {
    id: 'fa',
    canonicalTag: 'fa',
    englishName: 'Persian / Farsi',
    nativeName: 'فارسی',
    aliases: ['fa', 'fas', 'per', 'pes', 'prs', 'persian', 'farsi', 'فارسی'],
    scripts: ['Arab'],
    direction: 'rtl',
    segmentation: 'space-shaping',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'fas',
      note: 'Standard Tesseract Persian traineddata (RTL)'
    },
    tts: { supported: true, langPrefix: 'fa', note: 'Browser SpeechSynthesis (OS-dependent)' },
    fontStack: "'Vazirmatn', 'Noto Naskh Arabic', 'Tahoma', sans-serif"
  },
  {
    id: 'qu',
    canonicalTag: 'qu',
    englishName: 'Quechua',
    nativeName: 'Runasimi',
    aliases: ['qu', 'que', 'quz', 'quy', 'quh', 'qve', 'quechua', 'runasimi'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    requiresVariantSelection: true,
    defaultVariant: 'qu',
    variants: [
      { tag: 'qu', label: 'Quechua — General (qu)', script: 'Latn', direction: 'ltr' },
      { tag: 'quz', label: 'Cusco Quechua (quz)', script: 'Latn', direction: 'ltr' },
      { tag: 'quy', label: 'Ayacucho Quechua (quy)', script: 'Latn', direction: 'ltr' }
    ],
    detectionSupport: 'partial',
    translationSupport: { ai: true, instantCloud: false, offlineDict: false },
    ocr: {
      supported: false,
      engine: 'tesseract.js@5',
      traineddata: null,
      note: 'Translation supported via AI; local Tesseract.js OCR unavailable in fast CDN bundle'
    },
    tts: { supported: false, langPrefix: 'qu', note: 'OS TTS voice typically unavailable' },
    fontStack: "'Inter', sans-serif",
    notes: 'Quechua includes regional varieties (quz, quy, etc.); short text detection is conservative.'
  },
  {
    id: 'ta',
    canonicalTag: 'ta',
    englishName: 'Tamil',
    nativeName: 'தமிழ்',
    aliases: ['ta', 'tam', 'tamil', 'தமிழ்'],
    scripts: ['Taml'],
    direction: 'ltr',
    segmentation: 'space-combining',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'tam',
      note: 'Standard Tesseract Tamil traineddata'
    },
    tts: { supported: true, langPrefix: 'ta', note: 'Browser SpeechSynthesis' },
    fontStack: "'Noto Sans Tamil', 'Latha', sans-serif"
  },
  {
    id: 'tr',
    canonicalTag: 'tr',
    englishName: 'Turkish',
    nativeName: 'Türkçe',
    aliases: ['tr', 'tur', 'turkish', 'türkçe'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'tur',
      note: 'Standard Tesseract Turkish traineddata'
    },
    tts: { supported: true, langPrefix: 'tr', note: 'Browser SpeechSynthesis' },
    fontStack: "'Inter', sans-serif"
  },
  {
    id: 'ro',
    canonicalTag: 'ro',
    englishName: 'Romanian',
    nativeName: 'Română',
    aliases: ['ro', 'ron', 'rum', 'mo', 'romanian', 'română'],
    scripts: ['Latn'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'ron',
      note: 'Standard Tesseract Romanian traineddata'
    },
    tts: { supported: true, langPrefix: 'ro', note: 'Browser SpeechSynthesis' },
    fontStack: "'Inter', sans-serif"
  },
  {
    id: 'el',
    canonicalTag: 'el',
    englishName: 'Greek',
    nativeName: 'Ελληνικά',
    aliases: ['el', 'ell', 'gre', 'greek', 'ελληνικά'],
    scripts: ['Grek'],
    direction: 'ltr',
    segmentation: 'space',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'ell',
      note: 'Standard Tesseract Greek traineddata'
    },
    tts: { supported: true, langPrefix: 'el', note: 'Browser SpeechSynthesis' },
    fontStack: "'Inter', 'Noto Sans', sans-serif"
  },
  {
    id: 'hi',
    canonicalTag: 'hi',
    englishName: 'Hindi',
    nativeName: 'हिन्दी',
    aliases: ['hi', 'hin', 'hindi', 'हिन्दी'],
    scripts: ['Deva'],
    direction: 'ltr',
    segmentation: 'space-combining',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'hin',
      note: 'Standard Tesseract Hindi traineddata'
    },
    tts: { supported: true, langPrefix: 'hi', note: 'Browser SpeechSynthesis' },
    fontStack: "'Noto Sans Devanagari', 'Mangal', sans-serif"
  },
  {
    id: 'bn',
    canonicalTag: 'bn',
    englishName: 'Bengali / Bangla',
    nativeName: 'বাংলা',
    aliases: ['bn', 'ben', 'bengali', 'bangla', 'বাংলা'],
    scripts: ['Beng'],
    direction: 'ltr',
    segmentation: 'space-combining',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: true },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'ben',
      note: 'Verified Bangla OCR'
    },
    tts: { supported: true, langPrefix: 'bn', note: 'Browser SpeechSynthesis + Backend/Cloud' },
    fontStack: "'Noto Serif Bengali', 'Hind Siliguri', serif"
  },
  {
    id: 'ja',
    canonicalTag: 'ja',
    englishName: 'Japanese',
    nativeName: '日本語',
    aliases: ['ja', 'jpn', 'japanese', '日本語'],
    scripts: ['Jpan', 'Hira', 'Kana', 'Hani'],
    direction: 'ltr',
    segmentation: 'cjk',
    detectionSupport: 'full',
    translationSupport: { ai: true, instantCloud: true, offlineDict: false },
    ocr: {
      supported: true,
      engine: 'tesseract.js@5',
      traineddata: 'jpn',
      note: 'Standard Tesseract Japanese traineddata'
    },
    tts: { supported: true, langPrefix: 'ja', note: 'Browser SpeechSynthesis' },
    fontStack: "'Noto Sans JP', 'Yu Gothic', 'Hiragino Kaku Gothic ProN', sans-serif"
  }
];

// CLDR/IANA deprecated & legacy alias canonicalization map
const TAG_ALIAS_MAP = {
  in: 'id',
  iw: 'he',
  ji: 'yi',
  mo: 'ro',
  cmn: 'zh',
  pes: 'fa',
  prs: 'fa',
  sh: 'sr-Latn',
  'zh-cn': 'zh-Hans',
  'zh-sg': 'zh-Hans',
  'zh-tw': 'zh-Hant',
  'zh-hk': 'zh-Hant',
  'zh-mo': 'zh-Hant',
  sr: 'sr-Cyrl',
  eng: 'en',
  fra: 'fr',
  fre: 'fr',
  ara: 'ar',
  spa: 'es',
  por: 'pt',
  deu: 'de',
  ger: 'de',
  swa: 'sw',
  rus: 'ru',
  msa: 'ms',
  may: 'ms',
  ind: 'id',
  ita: 'it',
  nld: 'nl',
  dut: 'nl',
  fas: 'fa',
  per: 'fa',
  que: 'qu',
  tam: 'ta',
  tur: 'tr',
  ron: 'ro',
  rum: 'ro',
  ell: 'el',
  gre: 'el',
  hin: 'hi',
  ben: 'bn',
  jpn: 'ja'
};

const BY_ID = new Map();
const BY_TAG = new Map();

for (const entry of LANGUAGE_REGISTRY) {
  BY_ID.set(entry.id, entry);
  BY_TAG.set(entry.canonicalTag.toLowerCase(), entry);
  if (entry.variants) {
    for (const v of entry.variants) {
      BY_TAG.set(v.tag.toLowerCase(), entry);
    }
  }
}

/**
 * Canonicalize a language tag according to BCP 47 casing & CLDR alias rules:
 * - language subtag lowercase ("EN" -> "en")
 * - script subtag Title Case ("zh_hans" -> "zh-Hans", "sr-latn" -> "sr-Latn")
 * - region subtag UPPERCASE ("pt_br" -> "pt-BR")
 */
export function canonicalizeLanguageTag(rawTag) {
  const input = String(rawTag || '').trim().replace(/_/g, '-');
  if (!input) return 'und';
  const lower = input.toLowerCase();
  if (lower === 'auto' || lower === 'mixed' || lower === 'und' || lower === 'unknown') {
    return lower === 'unknown' ? 'und' : lower;
  }

  if (TAG_ALIAS_MAP[lower]) {
    return TAG_ALIAS_MAP[lower];
  }

  const parts = input.split('-').filter(Boolean);
  if (!parts.length) return 'und';

  // Canonicalize base subtag first
  const baseLower = parts[0].toLowerCase();
  const base = TAG_ALIAS_MAP[baseLower] || baseLower;
  if (parts.length === 1) return base;

  const formatted = [base.split('-')[0]];
  for (let i = 1; i < parts.length; i++) {
    const sub = parts[i];
    if (sub.length === 4 && /^[a-zA-Z]{4}$/.test(sub)) {
      // ISO 15924 script subtag -> TitleCase
      formatted.push(sub[0].toUpperCase() + sub.slice(1).toLowerCase());
    } else if ((sub.length === 2 && /^[a-zA-Z]{2}$/.test(sub)) || /^\d{3}$/.test(sub)) {
      // ISO 3166 region subtag -> UPPERCASE
      formatted.push(sub.toUpperCase());
    } else {
      formatted.push(sub.toLowerCase());
    }
  }

  const joined = formatted.join('-');
  return TAG_ALIAS_MAP[joined.toLowerCase()] || joined;
}

export function getRegistryEntry(idOrTag) {
  if (!idOrTag) return null;
  const raw = String(idOrTag).trim();
  if (BY_ID.has(raw)) return BY_ID.get(raw);
  const canon = canonicalizeLanguageTag(raw);
  if (BY_TAG.has(canon.toLowerCase())) return BY_TAG.get(canon.toLowerCase());
  const base = canon.split('-')[0].toLowerCase();
  return BY_ID.get(base) || BY_TAG.get(base) || null;
}

export function isSupportedLanguageChoice(idOrTag) {
  const lower = String(idOrTag || '').trim().toLowerCase();
  if (lower === 'auto') return true;
  return Boolean(getRegistryEntry(idOrTag));
}

export function getTextDirection(idOrTag) {
  const entry = getRegistryEntry(idOrTag);
  return entry?.direction === 'rtl' ? 'rtl' : 'ltr';
}

export function getFontStackForLanguage(idOrTag) {
  const entry = getRegistryEntry(idOrTag);
  return entry?.fontStack || "'Inter', sans-serif";
}

export function filterLanguages(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return LANGUAGE_REGISTRY;
  return LANGUAGE_REGISTRY.filter(
    (e) =>
      e.englishName.toLowerCase().includes(q) ||
      e.nativeName.toLowerCase().includes(q) ||
      e.id.toLowerCase().includes(q) ||
      e.canonicalTag.toLowerCase().includes(q) ||
      e.aliases.some((a) => a.toLowerCase().includes(q))
  );
}
