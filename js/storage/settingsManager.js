/**
 * BoiPoka Studio v8 — User Preferences Manager
 * Security rule: NEVER persist secret API keys in localStorage or IndexedDB.
 */

import { DEFAULT_USER_SETTINGS } from '../config/appConfig.js';
import { TRANSLATION_PROFILES, V8_STORAGE_KEYS } from '../config/constants.js';
import {
  canonicalizeLanguageTag,
  getRegistryEntry,
  isSupportedLanguageChoice
} from '../config/languageRegistry.js';
import { isVerifiedTraineddata } from '../ocr/ocrCapabilityMatrix.js';
import { DEFAULT_BANGLA_NEURAL_VOICE, NEURAL_BANGLA_VOICES, VOICE_PREF_STORAGE_KEY } from '../utils/banglaNeuralPlayer.js';
import { normalizeModelId, safeStorageGet, safeStorageSet } from '../utils/helpers.js';
import { IDB_STORES, indexedDBManager } from './indexedDBManager.js';

const VALID_PROFILES = new Set([
  TRANSLATION_PROFILES.STANDARD,
  TRANSLATION_PROFILES.HIGH_ACCURACY,
  TRANSLATION_PROFILES.LITERARY
]);

const SAFE_MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]{1,80}$/i;
const DEPRECATED_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.0-flash-lite']);

function sanitizeModelPreference(rawModel) {
  const norm = normalizeModelId(rawModel);
  if (!norm || !SAFE_MODEL_ID_RE.test(norm) || DEPRECATED_MODELS.has(norm.toLowerCase())) {
    return DEFAULT_USER_SETTINGS.model;
  }
  return norm;
}

export function sanitizePreferences(raw = {}) {
  const rawSrc = String(raw.sourceLanguage || DEFAULT_USER_SETTINGS.sourceLanguage).trim();
  const srcCanon = rawSrc === 'auto' ? 'auto' : canonicalizeLanguageTag(rawSrc);
  const srcEntry = srcCanon === 'auto' ? null : getRegistryEntry(srcCanon);
  const src = srcCanon === 'auto' ? 'auto' : srcEntry ? srcEntry.id : DEFAULT_USER_SETTINGS.sourceLanguage;

  const rawTgt = String(raw.targetLanguage || DEFAULT_USER_SETTINGS.targetLanguage).trim();
  const tgtCanon = canonicalizeLanguageTag(rawTgt);
  const tgtEntry = getRegistryEntry(tgtCanon);
  const tgt = tgtEntry ? tgtEntry.id : DEFAULT_USER_SETTINGS.targetLanguage;

  const sourceVariant =
    srcEntry?.variants?.some((v) => v.tag === raw.sourceVariant)
      ? raw.sourceVariant
      : srcEntry?.variants?.some((v) => v.tag === srcCanon)
        ? srcCanon
        : srcEntry?.defaultVariant || '';

  const targetVariant =
    tgtEntry?.variants?.some((v) => v.tag === raw.targetVariant)
      ? raw.targetVariant
      : tgtEntry?.variants?.some((v) => v.tag === tgtCanon)
        ? tgtCanon
        : tgtEntry?.defaultVariant || '';

  const profile = VALID_PROFILES.has(raw.translationProfile)
    ? raw.translationProfile
    : raw.literaryStyle === 'academic'
      ? TRANSLATION_PROFILES.HIGH_ACCURACY
      : raw.literaryStyle === 'accessible'
        ? TRANSLATION_PROFILES.STANDARD
        : DEFAULT_USER_SETTINGS.translationProfile;

  const rawOcr = String(raw.ocrLanguage || raw.ocr?.languageConfig || DEFAULT_USER_SETTINGS.ocrLanguage).trim();
  const ocrLanguage =
    rawOcr === 'auto' || rawOcr.startsWith('unsupported:') || isVerifiedTraineddata(rawOcr)
      ? rawOcr
      : DEFAULT_USER_SETTINGS.ocrLanguage;

  return {
    sourceLanguage: isSupportedLanguageChoice(src) ? src : DEFAULT_USER_SETTINGS.sourceLanguage,
    sourceVariant,
    targetLanguage: tgt,
    targetVariant,
    ocrLanguage,
    translationProfile: profile,
    translationMode: raw.translationMode === 'basic' || raw.engineMode === 'basic' ? 'basic' : 'book-ai',
    literaryStyle: ['literary', 'accessible', 'academic'].includes(raw.literaryStyle || raw.tone)
      ? raw.literaryStyle || raw.tone
      : DEFAULT_USER_SETTINGS.literaryStyle,
    thinkingSpeed: ['fast', 'balanced', 'deep'].includes(raw.thinkingSpeed)
      ? raw.thinkingSpeed
      : DEFAULT_USER_SETTINGS.thinkingSpeed,
    enableAsyncQc: typeof raw.enableAsyncQc === 'boolean' ? raw.enableAsyncQc : DEFAULT_USER_SETTINGS.enableAsyncQc,
    model: sanitizeModelPreference(raw.model),
    customModel:
      raw.customModel && !UNVERIFIED_PLACEHOLDER_MODEL_RE.test(normalizeModelId(raw.customModel))
        ? normalizeModelId(raw.customModel)
        : '',
    theme: ['light', 'sepia', 'dark'].includes(raw.theme || raw.paperTheme)
      ? raw.theme || raw.paperTheme
      : DEFAULT_USER_SETTINGS.theme,
    bnFontSize: Math.max(13, Math.min(24, Number(raw.bnFontSize) || DEFAULT_USER_SETTINGS.bnFontSize)),
    bnVoicePref: NEURAL_BANGLA_VOICES.some((v) => v.id === raw.bnVoicePref)
      ? raw.bnVoicePref
      : NEURAL_BANGLA_VOICES.some((v) => v.id === safeStorageGet(VOICE_PREF_STORAGE_KEY))
        ? safeStorageGet(VOICE_PREF_STORAGE_KEY)
        : DEFAULT_BANGLA_NEURAL_VOICE,
    bnSpeed: Math.max(0.5, Math.min(2.0, Number(raw.bnSpeed) || DEFAULT_USER_SETTINGS.bnSpeed)),
    bnAutoPlay: Boolean(raw.bnAutoPlay),
    backendBaseUrl: String(raw.backendBaseUrl || DEFAULT_USER_SETTINGS.backendBaseUrl).replace(/\/+$/, '') || '/api'
  };
}

export function applyPreferencesToState(state, prefs) {
  const clean = sanitizePreferences(prefs);
  Object.assign(state, clean);
  if (state.ocr && typeof state.ocr === 'object') {
    state.ocr.languageConfig = clean.ocrLanguage;
  }
  return clean;
}

export const settingsManager = {
  loadLocal() {
    try {
      const raw = safeStorageGet(V8_STORAGE_KEYS.PREFS);
      if (!raw) return sanitizePreferences(DEFAULT_USER_SETTINGS);
      return sanitizePreferences(JSON.parse(raw));
    } catch {
      return sanitizePreferences(DEFAULT_USER_SETTINGS);
    }
  },

  async load() {
    const localPrefs = this.loadLocal();
    const idbPrefs = await indexedDBManager.get(IDB_STORES.USER_PREFERENCES, 'user_prefs');
    if (idbPrefs && typeof idbPrefs === 'object') {
      return sanitizePreferences({ ...localPrefs, ...idbPrefs });
    }
    return localPrefs;
  },

  async save(prefs) {
    const clean = sanitizePreferences(prefs);
    if (prefs && typeof prefs === 'object') {
      prefs.ocrLanguage = clean.ocrLanguage;
      if (prefs.ocr && typeof prefs.ocr === 'object') {
        prefs.ocr.languageConfig = clean.ocrLanguage;
      }
    }
    safeStorageSet(V8_STORAGE_KEYS.PREFS, JSON.stringify(clean));
    await indexedDBManager.put(IDB_STORES.USER_PREFERENCES, 'user_prefs', clean);
    return clean;
  }
};
