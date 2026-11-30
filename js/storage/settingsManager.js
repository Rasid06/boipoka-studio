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
import { normalizeModelId, safeStorageGet, safeStorageSet } from '../utils/helpers.js';
import { IDB_STORES, indexedDBManager } from './indexedDBManager.js';

const VALID_PROFILES = new Set([
  TRANSLATION_PROFILES.STANDARD,
  TRANSLATION_PROFILES.HIGH_ACCURACY,
  TRANSLATION_PROFILES.LITERARY
]);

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

  return {
    sourceLanguage: isSupportedLanguageChoice(src) ? src : DEFAULT_USER_SETTINGS.sourceLanguage,
    sourceVariant,
    targetLanguage: tgt,
    targetVariant,
    ocrLanguage: String(raw.ocrLanguage || DEFAULT_USER_SETTINGS.ocrLanguage),
    translationProfile: profile,
    translationMode: raw.translationMode === 'basic' || raw.engineMode === 'basic' ? 'basic' : 'book-ai',
    literaryStyle: ['literary', 'accessible', 'academic'].includes(raw.literaryStyle || raw.tone)
      ? raw.literaryStyle || raw.tone
      : DEFAULT_USER_SETTINGS.literaryStyle,
    thinkingSpeed: ['fast', 'balanced', 'deep'].includes(raw.thinkingSpeed)
      ? raw.thinkingSpeed
      : DEFAULT_USER_SETTINGS.thinkingSpeed,
    enableAsyncQc: typeof raw.enableAsyncQc === 'boolean' ? raw.enableAsyncQc : DEFAULT_USER_SETTINGS.enableAsyncQc,
    model: normalizeModelId(raw.model) || DEFAULT_USER_SETTINGS.model,
    customModel: normalizeModelId(raw.customModel || ''),
    theme: ['light', 'sepia', 'dark'].includes(raw.theme || raw.paperTheme)
      ? raw.theme || raw.paperTheme
      : DEFAULT_USER_SETTINGS.theme,
    bnFontSize: Math.max(13, Math.min(24, Number(raw.bnFontSize) || DEFAULT_USER_SETTINGS.bnFontSize)),
    bnVoicePref: String(raw.bnVoicePref || DEFAULT_USER_SETTINGS.bnVoicePref),
    bnSpeed: Math.max(0.5, Math.min(2.0, Number(raw.bnSpeed) || DEFAULT_USER_SETTINGS.bnSpeed)),
    bnAutoPlay: Boolean(raw.bnAutoPlay),
    backendBaseUrl: String(raw.backendBaseUrl || DEFAULT_USER_SETTINGS.backendBaseUrl).replace(/\/+$/, '') || '/api'
  };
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
    safeStorageSet(V8_STORAGE_KEYS.PREFS, JSON.stringify(clean));
    await indexedDBManager.put(IDB_STORES.USER_PREFERENCES, 'user_prefs', clean);
    return clean;
  }
};
