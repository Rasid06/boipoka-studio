/**
 * BoiPoka Studio v13 — Domain Constants, Curated Dictionary, Starter Flashcards & Model Presets
 */

import {
  APP_NAME,
  APP_VERSION,
  APP_VERSION_BADGE,
  DETECTOR_VERSION,
  LANGUAGE_REGISTRY_VERSION,
  PROMPT_VERSION
} from './version.js';

export {
  APP_NAME,
  APP_VERSION,
  APP_VERSION_BADGE,
  DETECTOR_VERSION,
  LANGUAGE_REGISTRY_VERSION,
  PROMPT_VERSION
};
export const PDF_SOFT_WARNING_MB = 50;
export const PDF_SOFT_WARNING_BYTES = PDF_SOFT_WARNING_MB * 1024 * 1024;
export const PDF_HARD_MAX_MOBILE_MB = 150;
export const PDF_HARD_MAX_DESKTOP_MB = 200;
export const MAX_PDF_SIZE_MB = PDF_HARD_MAX_DESKTOP_MB;
export const MAX_PDF_SIZE_BYTES = MAX_PDF_SIZE_MB * 1024 * 1024;

export const LEGACY_V6_STORAGE_KEYS = {
  SAVED_WORDS: 'boipoka_saved_words_v3',
  SAVED_WORDS_V2: 'boipoka_saved_words_v2',
  SETTINGS: 'boipoka_settings_v3',
  SETTINGS_V2: 'boipoka_settings_v2',
  PROGRESS: 'boipoka_reading_progress_v3',
  FETCHED_MODELS: 'boipoka_fetched_models_v4',
  LEGACY_IDB_NAME: 'boipoka_studio_perf_db_v1'
};

export const V7_STORAGE_KEYS = {
  PREFS: 'boipoka_v7_prefs',
  MIGRATION_STATUS: 'boipoka_v7_migration_status',
  MIGRATION_BACKUP: 'boipoka_v6_backup_snapshot',
  IDB_NAME: 'boipoka_studio_v7'
};

export const V8_STORAGE_KEYS = {
  PREFS: 'boipoka_v8_prefs',
  MIGRATION_STATUS: 'boipoka_v8_migration_status',
  MIGRATION_BACKUP: 'boipoka_v7_backup_snapshot'
};

export const LANGUAGE_CODES = {
  AUTO: 'auto',
  EN: 'en',
  BN: 'bn',
  MIXED: 'mixed',
  UNKNOWN: 'und'
};

export const TRANSLATION_PROFILES = {
  STANDARD: 'standard',
  HIGH_ACCURACY: 'high_accuracy',
  LITERARY: 'literary'
};

export const QUALITY_WEIGHTS = {
  meaningAccuracy: 0.35,
  contextualAccuracy: 0.25,
  grammarFluency: 0.20,
  terminologyConsistency: 0.10,
  completeness: 0.10
};

export const QUALITY_DISCLAIMER =
  'AI-estimated translation quality — not a validated academic or human rating.';

export const PRESET_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.8-flash',
  'gemini-flash-latest',
  'gemini-3.5-flash',
  'gemini-pro-latest',
  'gemini-2.5-flash'
];

export const CACHE_LIMITS = {
  TRANSLATION_MEMORY_CAP: 160,
  TRANSLATION_DB_MAX: 500,
  TRANSLATION_TTL_MS: 14 * 24 * 60 * 60 * 1000, // 14 days
  PAGE_AI_MEMORY_CAP: 32,
  PAGE_AI_DB_MAX: 120,
  PAGE_AI_TTL_MS: 14 * 24 * 60 * 60 * 1000,
  OCR_DB_MAX: 250,
  OCR_TTL_MS: 30 * 24 * 60 * 60 * 1000 // 30 days
};

export const OFFLINE_E2B_DICT = {
  ephemeral: { bn: 'ক্ষণস্থায়ী, স্বল্পস্থায়ী', pos: 'adjective', def: 'Lasting for a very short time.' },
  ubiquitous: { bn: 'সর্বব্যাপী, সর্বত্র বিরাজমান', pos: 'adjective', def: 'Present, appearing, or found everywhere.' },
  resilience: { bn: 'স্থিতিস্থাপকতা, সহনশীলতা', pos: 'noun', def: 'The capacity to recover quickly from difficulties; toughness.' },
  ameliorate: { bn: 'উন্নত করা, সংশোধন করা', pos: 'verb', def: 'Make something bad or unsatisfactory better.' },
  eloquent: { bn: 'বাকপটু, সুবক্তা', pos: 'adjective', def: 'Fluent or persuasive in speaking or writing.' },
  pragmatic: { bn: 'বাস্তববাদী, প্রায়োগিক', pos: 'adjective', def: 'Dealing with things sensibly and realistically.' },
  ambiguous: { bn: 'দ্ব্যর্থক, অস্পষ্ট', pos: 'adjective', def: 'Open to more than one interpretation; not having one obvious meaning.' },
  benevolent: { bn: 'পরোপকারী, দয়ালু', pos: 'adjective', def: 'Well meaning and kindly.' },
  candid: { bn: 'অকপট, স্পষ্টভাষী', pos: 'adjective', def: 'Truthful and straightforward; frank.' },
  diligent: { bn: 'পরিশ্রমী, অধ্যবসায়ী', pos: 'adjective', def: "Having or showing care and conscientiousness in one's work." },
  empathy: { bn: 'সহমর্মিতা, সমানুভূতি', pos: 'noun', def: 'The ability to understand and share the feelings of another.' },
  fortitude: { bn: 'মানসিক দৃঢ়তা, সাহস', pos: 'noun', def: 'Courage in pain or adversity.' },
  gregarious: { bn: 'মিশুক, সঙ্গপ্রিয়', pos: 'adjective', def: 'Fond of company; sociable.' },
  harbinger: { bn: 'অগ্রদূত, পূর্বাভাস', pos: 'noun', def: 'A person or thing that announces or signals the approach of another.' },
  inevitable: { bn: 'অনিবার্য, অবশ্যম্ভাবী', pos: 'adjective', def: 'Certain to happen; unavoidable.' },
  juxtaposition: { bn: 'পাশাপাশি স্থাপন, তুলনা', pos: 'noun', def: 'The fact of two things being seen or placed close together with contrasting effect.' },
  lucid: { bn: 'প্রাঞ্জল, সুস্পষ্ট', pos: 'adjective', def: 'Expressed clearly; easy to understand.' },
  meticulous: { bn: 'অতিযত্নশীল, খুঁতখুঁতে', pos: 'adjective', def: 'Showing great attention to detail; very careful and precise.' },
  nostalgia: { bn: 'অতীত স্মৃতিকাতরতা', pos: 'noun', def: 'A sentimental longing or wistful affection for the past.' },
  obscure: { bn: 'অস্পষ্ট, অখ্যাত', pos: 'adjective', def: 'Not discovered or known about; uncertain.' },
  paradox: { bn: 'আপাতবিরোধী সত্য, কূটাভাস', pos: 'noun', def: 'A seemingly absurd or self-contradictory statement that may prove to be well founded.' },
  quintessential: { bn: 'সর্বোৎকৃষ্ট, আদর্শস্বরূপ', pos: 'adjective', def: 'Representing the most perfect or typical example of a quality or class.' },
  serendipity: { bn: 'সৌভাগ্যক্রমে প্রাপ্তি', pos: 'noun', def: 'The occurrence and development of events by chance in a happy or beneficial way.' },
  tenacious: { bn: 'দৃঢ়প্রতিজ্ঞ, নাছোড়বান্দা', pos: 'adjective', def: 'Tending to keep a firm hold of something; clinging or adhering closely.' },
  vindicate: { bn: 'নির্দোষ প্রমাণ করা, সমর্থন করা', pos: 'verb', def: 'Clear someone of blame or suspicion.' },
  adversity: { bn: 'বিপদ, দুর্দশা, প্রতিকূলতা', pos: 'noun', def: 'Difficulties; misfortune.' },
  aesthetic: { bn: 'নান্দনিক, সৌন্দর্যবোধক', pos: 'adjective', def: 'Concerned with beauty or the appreciation of beauty.' },
  alleviate: { bn: 'উপশম করা, লাঘব করা', pos: 'verb', def: 'Make suffering, deficiency, or a problem less severe.' },
  altruism: { bn: 'পরার্থপরতা, নিঃস্বার্থপরতা', pos: 'noun', def: 'Disinterested and selfless concern for the well-being of others.' },
  anomaly: { bn: 'ব্যতিক্রম, অসঙ্গতি', pos: 'noun', def: 'Something that deviates from what is standard, normal, or expected.' },
  apathy: { bn: 'উদাসীনতা, অনীহা', pos: 'noun', def: 'Lack of interest, enthusiasm, or concern.' },
  arduous: { bn: 'কষ্টসাধ্য, শ্রমসাধ্য', pos: 'adjective', def: 'Involving or requiring strenuous effort; difficult and tiring.' },
  articulate: { bn: 'স্পষ্টভাবে ব্যক্ত করা, সুবক্তা', pos: 'adjective', def: 'Having or showing the ability to speak fluently and coherently.' },
  audacious: { bn: 'দুঃসাহসী, নির্ভীক', pos: 'adjective', def: 'Showing a willingness to take surprisingly bold risks.' },
  catalyst: { bn: 'অনুঘটক, পরিবর্তনের চালিকাশক্তি', pos: 'noun', def: 'A person or thing that precipitates an event or change.' },
  chronicle: { bn: 'ইতিবৃত্ত, কালানুক্রমিক বিবরণ', pos: 'noun', def: 'A factual written account of important or historical events.' },
  clandestine: { bn: 'গোপন, গুপ্ত', pos: 'adjective', def: 'Kept secret or done secretively.' },
  coherent: { bn: 'সঙ্গতিপূর্ণ, সুসংবদ্ধ', pos: 'adjective', def: 'Logical and consistent.' },
  compelling: { bn: 'চিত্তাকর্ষক, অকাট্য', pos: 'adjective', def: 'Evoking interest, attention, or admiration in a powerfully irresistible way.' },
  conundrum: { bn: 'জটিল সমস্যা, ধাঁধা', pos: 'noun', def: 'A confusing and difficult problem or question.' },
  cryptic: { bn: 'রহস্যময়, গুপ্ত অর্থপূর্ণ', pos: 'adjective', def: 'Having a meaning that is mysterious or obscure.' },
  enigma: { bn: 'রহস্য, প্রহেলিকা', pos: 'noun', def: 'A person or thing that is mysterious, puzzling, or difficult to understand.' },
  epiphany: { bn: 'হঠাৎ উপলব্ধি, দিব্যজ্ঞান', pos: 'noun', def: 'A moment of sudden and great revelation or realization.' },
  equanimity: { bn: 'মানসিক স্থিরতা, প্রশান্তি', pos: 'noun', def: 'Mental calmness, composure, and evenness of temper.' },
  erudite: { bn: 'পণ্ডিত, বিদ্বান', pos: 'adjective', def: 'Having or showing great knowledge or learning.' },
  esoteric: { bn: 'গূঢ়, কেবল বিশেষজ্ঞদের বোধগম্য', pos: 'adjective', def: 'Intended for or likely to be understood by only a small number of people.' },
  exacerbate: { bn: 'আরও খারাপ বা তীব্রতর করা', pos: 'verb', def: 'Make a problem, bad situation, or negative feeling worse.' },
  formidable: { bn: 'দুর্দান্ত, ভীতিপ্রদ বা শক্তিশালী', pos: 'adjective', def: 'Inspiring fear or respect through being impressively large or powerful.' },
  foster: { bn: 'লালন করা, উৎসাহিত করা', pos: 'verb', def: 'Encourage or promote the development of something.' },
  futile: { bn: 'ব্যর্থ, নিষ্ফল', pos: 'adjective', def: 'Incapable of producing any useful result; pointless.' },
  horizon: { bn: 'দিগন্ত, দৃষ্টির সীমানা', pos: 'noun', def: "The line at which the earth's surface and the sky appear to meet." },
  imperative: { bn: 'অপরিহার্য, জরুরি', pos: 'adjective', def: 'Of vital importance; crucial.' },
  ineffable: { bn: 'অবর্ণনীয়, ভাষাতীত', pos: 'adjective', def: 'Too great or extreme to be expressed or described in words.' },
  insight: { bn: 'অন্তর্দৃষ্টি, গভীর উপলব্ধি', pos: 'noun', def: 'The capacity to gain an accurate and deep intuitive understanding.' },
  integrity: { bn: 'সততা, অখণ্ডতা', pos: 'noun', def: 'The quality of being honest and having strong moral principles.' },
  intricate: { bn: 'জটিল, সূক্ষ্ম', pos: 'adjective', def: 'Very complicated or detailed.' },
  intrinsic: { bn: 'অন্তর্নিহিত, মৌলিক', pos: 'adjective', def: 'Belonging naturally; essential.' },
  labyrinth: { bn: 'গোলকধাঁধা', pos: 'noun', def: 'A complicated irregular network of passages or paths.' },
  lament: { bn: 'বিলাপ করা, শোক প্রকাশ করা', pos: 'verb', def: 'A passionate expression of grief or sorrow.' },
  luminous: { bn: 'দীপ্তিময়, উজ্জ্বল', pos: 'adjective', def: 'Full of or shedding light; bright or shining, especially in the dark.' },
  melancholy: { bn: 'বিষণ্ণতা, মনমরা ভাব', pos: 'noun', def: 'A feeling of pensive sadness, typically with no obvious cause.' },
  mitigate: { bn: 'প্রশমিত করা, কমানো', pos: 'verb', def: 'Make less severe, serious, or painful.' },
  monsoon: { bn: 'বর্ষাকাল, মৌসুমি বায়ু', pos: 'noun', def: 'A seasonal prevailing wind in South Asia bringing heavy rain.' },
  noor: { bn: 'আলো, জ্যোতি, নূর', pos: 'noun', def: 'Light, radiance, or cherished illumination (Arabic/Persian literary loanword).' },
  nuance: { bn: 'সূক্ষ্ম পার্থক্য বা ভাব', pos: 'noun', def: 'A subtle difference in or shade of meaning, expression, or sound.' },
  obsolete: { bn: 'অপ্রচলিত, সেকেলে', pos: 'adjective', def: 'No longer produced or used; out of date.' },
  pervasive: { bn: 'সর্বব্যাপী, পরিব্যাপ্ত', pos: 'adjective', def: 'Spreading widely throughout an area or a group of people.' },
  poignant: { bn: 'মর্মস্পর্শী, করুণ', pos: 'adjective', def: 'Evoking a keen sense of sadness or regret.' },
  precarious: { bn: 'অনিশ্চিত, বিপজ্জনক', pos: 'adjective', def: 'Not securely held or in position; dangerously likely to fall or collapse.' },
  profound: { bn: 'গভীর, প্রগাঢ়', pos: 'adjective', def: 'Very great or intense; having or showing great knowledge.' },
  relentless: { bn: 'অবিরাম, নিরলস, নিষ্ঠুর', pos: 'adjective', def: 'Oppressively constant; incessant.' },
  rhetoric: { bn: 'অলঙ্কারশাস্ত্র, বাগ্মিতা', pos: 'noun', def: 'The art of effective or persuasive speaking or writing.' },
  sagacious: { bn: 'বিচক্ষণ, জ্ঞানী', pos: 'adjective', def: 'Having or showing keen mental discernment and good judgment.' },
  sanctuary: { bn: 'আশ্রয়স্থল, নিরাপদ স্থান', pos: 'noun', def: 'A place of refuge or safety.' },
  scrutinize: { bn: 'খুঁটিয়ে পরীক্ষা করা', pos: 'verb', def: 'Examine or inspect closely and thoroughly.' },
  solitude: { bn: 'নির্জনতা, একাকীত্ব', pos: 'noun', def: 'The state or situation of being alone.' },
  stoic: { bn: 'নির্বিকার, সুখ-দুঃখে অবিচল', pos: 'adjective', def: 'Enduring pain and hardship without showing feelings or complaining.' },
  taciturn: { bn: 'স্বল্পভাষী, মিতভাষী', pos: 'adjective', def: 'Reserved or uncommunicative in speech; saying little.' },
  transient: { bn: 'ক্ষণস্থায়ী, অস্থায়ী', pos: 'adjective', def: 'Lasting only for a short time; impermanent.' },
  trepidation: { bn: 'ভয়, কম্পন, আতঙ্ক', pos: 'noun', def: 'A feeling of fear or agitation about something that may happen.' },
  unwavering: { bn: 'অবিচল, দৃঢ়', pos: 'adjective', def: 'Steady or resolute; not wavering.' }
};

export const OFFLINE_B2E_DICT = {
  'ক্ষণস্থায়ী': { en: 'ephemeral, transient', pos: 'adjective', def: 'Lasting for only a brief period of time.' },
  'নূর': { en: 'radiance, light', pos: 'noun', def: 'Luminous light or cherished illumination.' },
  'বর্ষা': { en: 'monsoon, rainy season', pos: 'noun', def: 'The seasonal monsoon rains in South Asia.' },
  'সহনশীলতা': { en: 'resilience, endurance', pos: 'noun', def: 'Capacity to recover and endure through hardship.' },
  'প্রশান্তি': { en: 'equanimity, serenity', pos: 'noun', def: 'Deep mental calmness and peace.' },
  'অন্তর্দৃষ্টি': { en: 'insight, deep perception', pos: 'noun', def: 'Accurate and deep intuitive understanding.' },
  'সাহিত্য': { en: 'literature', pos: 'noun', def: 'Written works of artistic and intellectual value.' },
  'অনুবাদ': { en: 'translation', pos: 'noun', def: 'Rendering of text from one language into another.' },
  'স্মৃতিকাতরতা': { en: 'nostalgia', pos: 'noun', def: 'Sentimental longing for the past.' },
  'বিচক্ষণ': { en: 'sagacious, discerning', pos: 'adjective', def: 'Showing keen judgment and wisdom.' }
};

export const STARTER_FLASHCARDS = [
  { english: 'ephemeral', pos: 'adjective', bangla: 'ক্ষণস্থায়ী, স্বল্পস্থায়ী', def: 'The water swallowed the ephemeral sandbars that glistened at dawn.' },
  { english: 'poignant', pos: 'adjective', bangla: 'মর্মস্পর্শী, গভীর বেদনাদায়ক', def: 'There was a poignant melancholy in the shifting monsoon wind.' },
  { english: 'equanimity', pos: 'noun', bangla: 'মানসিক স্থিরতা, প্রশান্তি', def: 'He met every river storm with candid equanimity.' },
  { english: 'harbinger', pos: 'noun', bangla: 'অগ্রদূত, পূর্বাভাস', def: 'The brooding grey sky was a silent harbinger of the monsoon.' },
  { english: 'sagacious', pos: 'adjective', bangla: 'বিচক্ষণ, গভীর জ্ঞানী', def: 'The elderly boatman was known throughout the ghat for his sagacious counsel.' },
  { english: 'resilience', pos: 'noun', bangla: 'দৃঢ় সহনশীলতা, ঘুরে দাঁড়ানোর শক্তি', def: 'They faced every adversity with stoic fortitude and unwavering resilience.' }
];
