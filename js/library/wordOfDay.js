/**
 * BoiPoka Studio v13 — Deterministic Daily "আজকের শব্দ / Word of the Day" Selector
 */

import { STARTER_FLASHCARDS } from '../config/constants.js';
import { hashString } from '../utils/helpers.js';

export const CURATED_LITERARY_WORDS = [
  {
    english: 'ephemeral',
    bangla: 'ক্ষণস্থায়ী, স্বল্পায়ু',
    pos: 'adjective',
    def: 'Lasting for a very short time, like morning mist over a river.',
    contextSentence: 'Arif watched the water swell and swallow the ephemeral sandbars.',
    sourceLanguage: 'en',
    targetLanguage: 'bn'
  },
  {
    english: 'equanimity',
    bangla: 'চিত্তের প্রশান্তি, অবিচলতা',
    pos: 'noun',
    def: 'Mental calmness and composure, especially in a difficult situation.',
    contextSentence: '"The river takes what is fragile," he murmured with candid equanimity.',
    sourceLanguage: 'en',
    targetLanguage: 'bn'
  },
  {
    english: 'harbinger',
    bangla: 'অগ্রদূত, পূর্বাভাস',
    pos: 'noun',
    def: 'A forerunner or sign of something approaching.',
    contextSentence: 'The brooding slate sky stood as a silent harbinger of the monsoon.',
    sourceLanguage: 'en',
    targetLanguage: 'bn'
  },
  {
    english: 'fortitude',
    bangla: 'মনের জোর, ধৈর্য ও সাহস',
    pos: 'noun',
    def: 'Courage and endurance in facing pain or adversity.',
    contextSentence: 'The villagers met every storm with stoic fortitude and resilience.',
    sourceLanguage: 'en',
    targetLanguage: 'bn'
  },
  {
    english: 'luminous',
    bangla: 'দীপ্তিময়, আলোকোজ্জ্বল',
    pos: 'adjective',
    def: 'Full of or shedding steady, gentle light.',
    contextSentence: 'In the luminous hush between thunderclaps, he felt a sudden epiphany.',
    sourceLanguage: 'en',
    targetLanguage: 'bn'
  },
  ...(Array.isArray(STARTER_FLASHCARDS) ? STARTER_FLASHCARDS : [])
];

export function formatLocalDateKey(dateInput = new Date()) {
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = dateInput instanceof Date && !Number.isNaN(dateInput.getTime()) ? dateInput : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Deterministically selects the Word of the Day for a given calendar date.
 * Pulls from the user's saved Wordbook when non-empty; falls back to curated literary words.
 */
export function getWordOfTheDay(wordbookEntries = [], dateInput = new Date()) {
  const dateKey = formatLocalDateKey(dateInput);
  const validUserWords = Array.isArray(wordbookEntries)
    ? wordbookEntries.filter((w) => w && String(w.english || '').trim() && String(w.bangla || '').trim())
    : [];

  const fromUserWordbook = validUserWords.length > 0;
  const pool = fromUserWordbook
    ? [...validUserWords].sort((a, b) => String(a.english).localeCompare(String(b.english)))
    : CURATED_LITERARY_WORDS;

  const hex = hashString(`boipoka_wod_${dateKey}`);
  const numericSeed = parseInt(hex.slice(0, 8), 16) >>> 0;
  const idx = pool.length > 0 ? numericSeed % pool.length : 0;
  const chosen = pool[idx] || CURATED_LITERARY_WORDS[0];

  return {
    dateKey,
    fromUserWordbook,
    word: {
      english: chosen.english,
      bangla: chosen.bangla,
      pos: chosen.pos || 'word',
      def: chosen.def || chosen.nuance || '',
      contextSentence: chosen.contextSentence || '',
      sourceLanguage: chosen.sourceLanguage || 'en',
      targetLanguage: chosen.targetLanguage || 'bn'
    }
  };
}
