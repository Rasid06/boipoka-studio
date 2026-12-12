/**
 * BoiPoka Studio v13 — 10-Category Offline Searchable Settings Catalog (Bangla + English)
 * Enforces strict Developer Mode gating: Category I ("cat-developer") and all its items
 * remain completely hidden from both the UI and offline search results until developerMode === true.
 */

export const SETTINGS_CATEGORIES = Object.freeze([
  {
    id: 'cat-account',
    code: 'A',
    titleEn: 'Account & Local Sync',
    titleBn: 'অ্যাকাউন্ট ও লোকাল সিঙ্ক',
    requiresDeveloperMode: false,
    items: [
      {
        id: 'setting-profile-name',
        targetId: 'setProfileNameInput',
        labelEn: 'Reader Profile Name',
        labelBn: 'পাঠকের প্রোফাইল নাম',
        keywords: ['account', 'profile', 'name', 'user', 'প্রোফাইল', 'নাম', 'অ্যাকাউন্ট']
      },
      {
        id: 'setting-sync-backup',
        targetId: 'setFullBackupExportBtn',
        labelEn: 'Workspace Sync, JSON Backup & Restore',
        labelBn: 'সিঙ্ক স্ট্যাটাস, ব্যাকআপ ও রিস্টোর',
        keywords: ['sync', 'cloud', 'backup', 'restore', 'json', 'local', 'firebase', 'সিঙ্ক', 'ব্যাকআপ', 'ক্লাউড']
      }
    ]
  },
  {
    id: 'cat-appearance',
    code: 'B',
    titleEn: 'Appearance & Personalization',
    titleBn: 'থিম ও ভিজ্যুয়াল কাস্টমাইজেশন',
    requiresDeveloperMode: false,
    items: [
      {
        id: 'setting-theme-mode',
        targetId: 'setThemeModeGroup',
        labelEn: 'Theme Mode (AMOLED, Dark, Sepia, Light, System)',
        labelBn: 'থিম মোড (অ্যামোলেড, ডার্ক, সেপিয়া, লাইট)',
        keywords: ['theme', 'amoled', 'oled', 'dark', 'sepia', 'light', 'system', 'থিম', 'ডার্ক', 'অ্যামোলেড', 'আলো']
      },
      {
        id: 'setting-accent-color',
        targetId: 'setAccentPresetGroup',
        labelEn: 'Accent Color Presets',
        labelBn: 'অ্যাকসেন্ট রঙ নির্বাচন',
        keywords: ['accent', 'color', 'emerald', 'sky', 'violet', 'amber', 'rose', 'রঙ', 'কালার', 'সবুজ']
      },
      {
        id: 'setting-ui-language',
        targetId: 'setUiLanguageSelect',
        labelEn: 'Interface Language (English / বাংলা)',
        labelBn: 'ইন্টারফেস ভাষা',
        keywords: ['interface', 'ui', 'language', 'bangla', 'english', 'ভাষা', 'বাংলা', 'ইংরেজি']
      },
      {
        id: 'setting-reduce-motion',
        targetId: 'setReduceAnimationsToggle',
        labelEn: 'Reduce Animations & Motion',
        labelBn: 'অ্যানিমেশন কমান',
        keywords: ['animation', 'motion', 'reduce', 'accessibility', 'অ্যানিমেশন', 'গতি']
      }
    ]
  },
  {
    id: 'cat-ai',
    code: 'C',
    titleEn: 'AI & Translation',
    titleBn: 'এআই ও অনুবাদ ইঞ্জিন',
    requiresDeveloperMode: false,
    items: [
      {
        id: 'setting-translation-engine',
        targetId: 'setTranslationModeSelect',
        labelEn: 'Translation Engine (Book-Grade AI vs Instant)',
        labelBn: 'অনুবাদ ইঞ্জিন (বুক-গ্রেড এআই / ইনস্ট্যান্ট)',
        keywords: ['engine', 'ai', 'instant', 'offline', 'mode', 'অনুবাদ', 'ইঞ্জিন', 'এআই']
      },
      {
        id: 'setting-ai-speed',
        targetId: 'thinkingSpeedSelect',
        labelEn: 'AI Thinking Speed',
        labelBn: 'এআই অনুবাদের গতি',
        keywords: ['speed', 'thinking', 'fast', 'balanced', 'deep', 'গতি', 'দ্রুত']
      },
      {
        id: 'setting-language-pair',
        targetId: 'setTargetLangQuickSelect',
        labelEn: 'Source & Target Language (24 Languages)',
        labelBn: 'উৎস ও লক্ষ্য ভাষা (২৪টি ভাষা)',
        keywords: ['source', 'target', 'language', 'auto', 'detect', '24', 'ভাষা', 'অনুবাদ ভাষা', 'অটো']
      },
      {
        id: 'setting-literary-tone',
        targetId: 'literaryStyleSelect',
        labelEn: 'Translation Tone & Prose Style',
        labelBn: 'অনুবাদের সাহিত্যিক ধরণ ও ভাষাশৈলী',
        keywords: ['tone', 'style', 'literary', 'academic', 'modern', 'সাহিত্যিক', 'স্টাইল', 'ধরণ']
      },
      {
        id: 'setting-tqc-toggle',
        targetId: 'enableAsyncQcCheckbox',
        labelEn: 'Async Translation Quality Control (TQC)',
        labelBn: 'অনুবাদ মান যাচাই (TQC)',
        keywords: ['tqc', 'quality', 'qc', 'review', 'মান যাচাই', 'কোয়ালিটি']
      },
      {
        id: 'setting-lookup-history',
        targetId: 'setLookupHistoryToggle',
        labelEn: 'Save Smart Recent Lookups History',
        labelBn: 'সাম্প্রতিক শব্দ খোঁজার ইতিহাস সংরক্ষণ',
        keywords: ['history', 'recent', 'lookups', 'ইতিহাস', 'সাম্প্রতিক']
      }
    ]
  },
  {
    id: 'cat-reading',
    code: 'D',
    titleEn: 'Reading Preferences & Typography',
    titleBn: 'পড়ার পছন্দ ও বাংলা টাইপোগ্রাফি',
    requiresDeveloperMode: false,
    items: [
      {
        id: 'setting-bn-font-family',
        targetId: 'setBnFontFamilySelect',
        labelEn: 'Bangla Font Family (Sans / Serif)',
        labelBn: 'বাংলা ফন্ট (স্যান্স / সেরিফ)',
        keywords: ['font', 'bangla', 'serif', 'sans', 'typography', 'ফন্ট', 'টাইপোগ্রাফি', 'বাংলা ফন্ট']
      },
      {
        id: 'setting-bn-font-size',
        targetId: 'setBnFontSizeSlider',
        labelEn: 'Bangla Font Size, Line Height & Spacing',
        labelBn: 'ফন্টের আকার, লাইন হাইট ও ফাঁকা স্থান',
        keywords: ['font size', 'line height', 'letter spacing', 'paragraph', 'আকার', 'সাইজ', 'লাইন হাইট']
      },
      {
        id: 'setting-reading-layout',
        targetId: 'setReadingAlignSelect',
        labelEn: 'Text Alignment, Reading Width & Night Dimmer',
        labelBn: 'টেক্সট অ্যালাইনমেন্ট, প্রস্থ ও নাইট ডিমার',
        keywords: ['align', 'justify', 'width', 'dimmer', 'night', 'paper', 'ডিমার', 'রাত', 'চোখের আরাম']
      }
    ]
  },
  {
    id: 'cat-audio',
    code: 'E',
    titleEn: 'Audio & Bangla Voice Studio',
    titleBn: 'অডিওবুক ও বাংলা কণ্ঠ স্টুডিও',
    requiresDeveloperMode: false,
    items: [
      {
        id: 'setting-voice-mode',
        targetId: 'setBnVoiceModeSelect',
        labelEn: 'Voice Engine (AI Human Neural Voice vs Browser TTS)',
        labelBn: 'কণ্ঠ ইঞ্জিন (এআই নিউরাল কণ্ঠ / ব্রাউজার TTS)',
        keywords: ['voice', 'tts', 'neural', 'browser', 'engine', 'কণ্ঠ', 'অডিও', 'ভয়েস']
      },
      {
        id: 'setting-voice-persona',
        targetId: 'bnVoiceSelect',
        labelEn: 'Bangla Narrator Persona & 1-Click Preview',
        labelBn: 'বাংলা বাচিকশিল্পী নির্বাচন ও প্রিভিউ',
        keywords: ['nabanita', 'pradeep', 'tanishaa', 'bashkar', 'persona', 'preview', 'নবনীতা', 'প্রদীপ', 'কণ্ঠস্বর']
      },
      {
        id: 'setting-voice-speed',
        targetId: 'bnSpeedSelect',
        labelEn: 'Speaking Speed, Pitch, Volume & Audio Quality',
        labelBn: 'কথার গতি, পিচ, ভলিউম ও অডিও মান',
        keywords: ['speed', 'rate', 'pitch', 'volume', 'quality', 'গতি', 'ভলিউম', 'পিচ']
      },
      {
        id: 'setting-media-session',
        targetId: 'setMediaSessionToggle',
        labelEn: 'Background Media Session, Auto-Play & Auto-Next Page',
        labelBn: 'ব্যাকগ্রাউন্ড প্লেব্যাক ও অটো-প্লে',
        keywords: ['media session', 'background', 'autoplay', 'audiobook', 'অটোপ্লে', 'অডিওবুক']
      }
    ]
  },
  {
    id: 'cat-habits',
    code: 'F',
    titleEn: 'Reading Habits & Goals',
    titleBn: 'পড়ার অভ্যাস ও দৈনিক লক্ষ্য',
    requiresDeveloperMode: false,
    items: [
      {
        id: 'setting-daily-goal',
        targetId: 'setDailyGoalMinutesInput',
        labelEn: 'Daily Reading Goal (Minutes & Flashcards)',
        labelBn: 'দৈনিক পড়ার লক্ষ্যমাত্রা (মিনিট ও ফ্ল্যাশকার্ড)',
        keywords: ['goal', 'daily', 'minutes', 'flashcards', 'habit', 'লক্ষ্য', 'দৈনিক', 'অভ্যাস']
      },
      {
        id: 'setting-wake-lock',
        targetId: 'setKeepAwakeToggle',
        labelEn: 'Keep Screen Awake (Wake Lock), Auto-Scroll & Pre-Translate',
        labelBn: 'স্ক্রিন জাগিয়ে রাখুন ও অটো-স্ক্রল গতি',
        keywords: ['wake lock', 'screen awake', 'autoscroll', 'pre-translate', 'reminder', 'স্ক্রিন', 'অটো স্ক্রল']
      }
    ]
  },
  {
    id: 'cat-stats',
    code: 'G',
    titleEn: 'Reading Statistics',
    titleBn: 'পড়ার পরিসংখ্যান (রিয়েল ডেটা)',
    requiresDeveloperMode: false,
    items: [
      {
        id: 'setting-reading-stats',
        targetId: 'settingsStatsOverview',
        labelEn: 'Reading Time, Weekly Chart, Pages Read & Streak',
        labelBn: 'মোট পড়ার সময়, সাপ্তাহিক চার্ট, পঠিত পৃষ্ঠা ও স্ট্রিক',
        keywords: ['statistics', 'stats', 'streak', 'chart', 'weekly', 'pages', 'time', 'পরিসংখ্যান', 'স্ট্রিক', 'সময়']
      }
    ]
  },
  {
    id: 'cat-storage',
    code: 'H',
    titleEn: 'Performance & Storage',
    titleBn: 'পারফরম্যান্স ও স্টোরেজ ক্যাশ',
    requiresDeveloperMode: false,
    items: [
      {
        id: 'setting-safe-clear-cache',
        targetId: 'setSafeClearCacheBtn',
        labelEn: 'Storage Breakdown & Safe Clear AI/OCR Cache',
        labelBn: 'স্টোরেজ ব্যবহার ও নিরাপদ ক্যাশ পরিষ্কার',
        keywords: ['storage', 'cache', 'clear', 'indexeddb', 'performance', 'memory', 'ক্যাশ', 'স্টোরেজ', 'মেমোরি']
      }
    ]
  },
  {
    id: 'cat-developer',
    code: 'I',
    titleEn: 'Advanced & Developer Settings',
    titleBn: 'অ্যাডভান্সড ও ডেভেলপার সেটিংস',
    requiresDeveloperMode: true,
    items: [
      {
        id: 'setting-dev-backend',
        targetId: 'backendUrlInput',
        labelEn: 'Backend Proxy URL & Connection Diagnostic',
        labelBn: 'ব্যাকএন্ড প্রক্সি URL ও ডায়াগনস্টিক টেস্ট',
        keywords: ['developer', 'backend', 'proxy', 'api', 'url', 'diagnostic', 'ডেভেলপার', 'ব্যাকএন্ড', 'প্রক্সি']
      },
      {
        id: 'setting-dev-model',
        targetId: 'modelSelect',
        labelEn: 'Active Gemini Model Override & TTS Circuit Breaker',
        labelBn: 'জেমিনি মডেল ও টিটিএস সার্কিট ব্রেকার লগ',
        keywords: ['gemini', 'model', 'debug', 'logs', 'circuit breaker', 'মডেল', 'ডিবাগ', 'লগ']
      }
    ]
  },
  {
    id: 'cat-about',
    code: 'J',
    titleEn: 'About BoiPoka Studio',
    titleBn: 'বইপোকা স্টুডিও সম্পর্কে',
    requiresDeveloperMode: false,
    items: [
      {
        id: 'setting-about-version',
        targetId: 'settingsAboutCard',
        labelEn: 'Version 13.0.0, Credits, Privacy Policy & Terms',
        labelBn: 'ভার্সন ১৩.০.০, নির্মাতা, প্রাইভেসি পলিসি ও শর্তাবলী',
        keywords: ['about', 'version', '13.0.0', 'v13', 'privacy', 'terms', 'support', 'rasid', 'সম্পর্কে', 'ভার্সন', 'প্রাইভেসি']
      }
    ]
  }
]);

/**
 * Instant offline Bangla + English settings search with strict Developer Mode gating.
 */
export function searchSettingsCatalog(rawQuery = '', { developerMode = false } = {}) {
  const q = String(rawQuery || '').trim().toLowerCase();
  const allowedCategories = SETTINGS_CATEGORIES.filter(
    (cat) => !cat.requiresDeveloperMode || Boolean(developerMode)
  );

  if (!q) {
    return {
      query: '',
      hasMatches: true,
      visibleCategoryIds: allowedCategories.map((c) => c.id),
      matchedItems: []
    };
  }

  const visibleCategoryIds = [];
  const matchedItems = [];

  for (const cat of allowedCategories) {
    const catHeaderMatches =
      cat.titleEn.toLowerCase().includes(q) ||
      cat.titleBn.toLowerCase().includes(q) ||
      cat.code.toLowerCase() === q;

    const itemHits = cat.items.filter((it) => {
      if (catHeaderMatches) return true;
      if (it.labelEn.toLowerCase().includes(q)) return true;
      if (it.labelBn.toLowerCase().includes(q)) return true;
      return it.keywords.some((kw) => kw.toLowerCase().includes(q));
    });

    if (itemHits.length > 0) {
      visibleCategoryIds.push(cat.id);
      for (const hit of itemHits) {
        matchedItems.push({
          categoryId: cat.id,
          categoryCode: cat.code,
          categoryTitleEn: cat.titleEn,
          ...hit
        });
      }
    }
  }

  return {
    query: q,
    hasMatches: matchedItems.length > 0,
    visibleCategoryIds,
    matchedItems
  };
}
