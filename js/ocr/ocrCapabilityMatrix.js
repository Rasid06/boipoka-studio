/**
 * BoiPoka Studio v13 — OCR Capability Matrix & Traineddata Resolver
 * Maps canonical language tags to verified Tesseract.js v5 traineddata IDs
 * without pretending unsupported languages have local OCR.
 */

import { LANGUAGE_CODES } from '../config/constants.js';
import {
  LANGUAGE_REGISTRY,
  canonicalizeLanguageTag,
  getRegistryEntry
} from '../config/languageRegistry.js';

export const OCR_ENGINE_NAME = 'tesseract.js';
export const OCR_ENGINE_VERSION = '5.1.1';

export const VERIFIED_COMBINED_OCR_MODELS = [
  {
    code: 'eng+ben',
    label: 'Mixed English + Bangla (eng+ben)',
    languages: ['en', 'bn'],
    engine: `${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}`
  }
];

const VERIFIED_TRAINEDDATA_SET = new Set();
for (const entry of LANGUAGE_REGISTRY) {
  if (entry.ocr?.supported) {
    if (entry.ocr.traineddata) VERIFIED_TRAINEDDATA_SET.add(entry.ocr.traineddata);
    if (entry.ocr.variantTraineddata) {
      for (const td of Object.values(entry.ocr.variantTraineddata)) {
        VERIFIED_TRAINEDDATA_SET.add(td);
      }
    }
  }
}
for (const comb of VERIFIED_COMBINED_OCR_MODELS) {
  VERIFIED_TRAINEDDATA_SET.add(comb.code);
}

export function isVerifiedTraineddata(code) {
  const parts = String(code || '').split('+').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return false;
  if (VERIFIED_TRAINEDDATA_SET.has(code)) return true;
  return parts.every((p) => VERIFIED_TRAINEDDATA_SET.has(p));
}

export function getOcrCapability(langIdOrTag) {
  const canon = canonicalizeLanguageTag(langIdOrTag);
  const entry = getRegistryEntry(canon);
  if (!entry) {
    return {
      supported: false,
      engine: `${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}`,
      traineddata: null,
      languageId: canon,
      note: 'Unknown language — select an available OCR language manually.'
    };
  }
  if (!entry.ocr?.supported) {
    return {
      supported: false,
      engine: entry.ocr?.engine || `${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}`,
      traineddata: null,
      languageId: entry.id,
      canonicalTag: canon,
      note: entry.ocr?.note || `Translation supported; local OCR unavailable for ${entry.englishName}`
    };
  }
  const traineddata =
    entry.ocr.variantTraineddata?.[canon] ||
    entry.ocr.traineddata;

  return {
    supported: true,
    engine: entry.ocr.engine || `${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}`,
    traineddata,
    languageId: entry.id,
    canonicalTag: canon,
    direction: entry.direction,
    note: entry.ocr.note
  };
}

export function getOcrSelectOptions() {
  const options = [
    { value: 'auto', label: 'Auto (By Page / Source Language)', supported: true }
  ];

  for (const comb of VERIFIED_COMBINED_OCR_MODELS) {
    options.push({ value: comb.code, label: comb.label, supported: true });
  }

  for (const entry of LANGUAGE_REGISTRY) {
    if (!entry.ocr?.supported) {
      options.push({
        value: `unsupported:${entry.id}`,
        label: `${entry.englishName} — Local OCR unavailable`,
        supported: false,
        note: entry.ocr?.note
      });
      continue;
    }
    if (entry.ocr.variantTraineddata) {
      for (const v of entry.variants || []) {
        const td = entry.ocr.variantTraineddata[v.tag];
        if (td) {
          options.push({ value: td, label: `${v.label} (${td})`, supported: true });
        }
      }
    } else {
      options.push({
        value: entry.ocr.traineddata,
        label: `${entry.englishName} (${entry.ocr.traineddata})`,
        supported: true
      });
    }
  }
  return options;
}

/**
 * Resolve the actual Tesseract traineddata string to load for a page.
 */
export function resolveOcrModel(ocrPref = 'auto', { sourceLanguage = 'auto', detectedPageLanguage = null } = {}) {
  const pref = String(ocrPref || 'auto').trim();

  if (pref !== 'auto') {
    if (pref.startsWith('unsupported:')) {
      const langId = pref.slice('unsupported:'.length);
      const cap = getOcrCapability(langId);
      return { supported: false, traineddata: null, reason: cap.note };
    }
    if (isVerifiedTraineddata(pref)) {
      return { supported: true, traineddata: pref, source: 'manual-traineddata' };
    }
    // Try resolving a canonical language tag (e.g. 'ar', 'fr', 'zh-Hant')
    const cap = getOcrCapability(pref);
    return cap.supported
      ? { supported: true, traineddata: cap.traineddata, source: 'manual-tag' }
      : { supported: false, traineddata: null, reason: cap.note };
  }

  // Auto resolution: check explicit source language first, then detected page language
  const effectiveLang =
    sourceLanguage !== LANGUAGE_CODES.AUTO
      ? sourceLanguage
      : detectedPageLanguage?.language;

  if (effectiveLang === LANGUAGE_CODES.MIXED) {
    const langs = detectedPageLanguage?.languagesPresent || [];
    const trainedParts = langs
      .map((l) => getOcrCapability(l))
      .filter((c) => c.supported && c.traineddata)
      .map((c) => c.traineddata)
      .slice(0, 2);
    if (trainedParts.length >= 2) {
      return { supported: true, traineddata: trainedParts.join('+'), source: 'auto-mixed' };
    }
    return { supported: true, traineddata: 'eng+ben', source: 'auto-mixed-default' };
  }

  if (effectiveLang && effectiveLang !== LANGUAGE_CODES.UNKNOWN && effectiveLang !== 'unknown') {
    const cap = getOcrCapability(effectiveLang);
    if (cap.supported) {
      return { supported: true, traineddata: cap.traineddata, source: 'auto-detected' };
    }
    return { supported: false, traineddata: null, reason: cap.note };
  }

  // When page language is genuinely unknown (e.g. an un-OCR'd scanned page), default to 'eng'
  // rather than blindly assuming eng+ben for every unknown page, and mark uncertain so user can switch!
  return {
    supported: true,
    traineddata: 'eng',
    uncertainDefault: true,
    source: 'auto-unknown-fallback'
  };
}
