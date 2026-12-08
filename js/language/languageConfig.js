/**
 * BoiPoka Studio v13 — Metadata-Driven Language Configuration & Direction Helpers
 */

import { LANGUAGE_CODES } from '../config/constants.js';
import {
  LANGUAGE_REGISTRY,
  canonicalizeLanguageTag,
  getFontStackForLanguage,
  getRegistryEntry,
  getTextDirection
} from '../config/languageRegistry.js';

export const SOURCE_LANGUAGE_OPTIONS = [
  { code: LANGUAGE_CODES.AUTO, label: 'Auto Detect Language', nativeLabel: 'Auto', isDefault: true },
  ...LANGUAGE_REGISTRY.map((entry) => ({
    code: entry.id,
    canonicalTag: entry.canonicalTag,
    label: entry.englishName,
    nativeLabel: entry.nativeName,
    variants: entry.variants || null,
    defaultVariant: entry.defaultVariant || null,
    isDefault: false
  }))
];

export const TARGET_LANGUAGE_OPTIONS = LANGUAGE_REGISTRY.map((entry) => ({
  code: entry.id,
  canonicalTag: entry.canonicalTag,
  label: entry.englishName,
  nativeLabel: entry.nativeName,
  variants: entry.variants || null,
  defaultVariant: entry.defaultVariant || null,
  isDefault: entry.id === LANGUAGE_CODES.BN
}));

export function resolveCanonicalSelectionTag(choiceIdOrTag, explicitVariant = '') {
  if (!choiceIdOrTag || choiceIdOrTag === LANGUAGE_CODES.AUTO) return LANGUAGE_CODES.AUTO;
  if (explicitVariant) return canonicalizeLanguageTag(explicitVariant);
  const entry = getRegistryEntry(choiceIdOrTag);
  if (!entry) return canonicalizeLanguageTag(choiceIdOrTag);
  if (entry.requiresVariantSelection && entry.defaultVariant) {
    return entry.defaultVariant;
  }
  // If user passed an explicit variant tag like sr-Cyrl or zh-Hant, keep it
  const canon = canonicalizeLanguageTag(choiceIdOrTag);
  if (entry.variants?.some((v) => v.tag.toLowerCase() === canon.toLowerCase())) {
    return canon;
  }
  return entry.canonicalTag;
}

export function getLanguageDisplayName(codeOrTag, includeNative = false) {
  const raw = String(codeOrTag || '').trim();
  if (!raw || raw === LANGUAGE_CODES.UNKNOWN || raw === 'unknown') return 'Uncertain';
  if (raw === LANGUAGE_CODES.AUTO) return 'Auto Detect';
  if (raw === LANGUAGE_CODES.MIXED) return 'Mixed Languages';

  const entry = getRegistryEntry(raw);
  if (!entry) return raw;
  const variant = entry.variants?.find((v) => v.tag.toLowerCase() === canonicalizeLanguageTag(raw).toLowerCase());
  const baseName = variant ? variant.label : entry.englishName;
  return includeNative && !variant ? `${baseName} (${entry.nativeName})` : baseName;
}

export function isSameSourceAndTarget(effectiveSourceTag, targetTag) {
  if (!effectiveSourceTag || !targetTag) return false;
  if (
    effectiveSourceTag === LANGUAGE_CODES.MIXED ||
    effectiveSourceTag === LANGUAGE_CODES.UNKNOWN ||
    effectiveSourceTag === 'unknown' ||
    effectiveSourceTag === LANGUAGE_CODES.AUTO
  ) {
    return false;
  }
  const srcEntry = getRegistryEntry(effectiveSourceTag);
  const tgtEntry = getRegistryEntry(targetTag);
  if (srcEntry && tgtEntry) {
    // Compare exact canonical tag for Chinese variants (zh-Hans vs zh-Hant) & Serbo-Croatian variants
    const cSrc = canonicalizeLanguageTag(effectiveSourceTag);
    const cTgt = canonicalizeLanguageTag(targetTag);
    if (srcEntry.id === 'zh' || srcEntry.id === 'hbs' || srcEntry.id === 'ber') {
      return cSrc === cTgt;
    }
    return srcEntry.id === tgtEntry.id;
  }
  return canonicalizeLanguageTag(effectiveSourceTag) === canonicalizeLanguageTag(targetTag);
}

export { getTextDirection, getFontStackForLanguage, getRegistryEntry, canonicalizeLanguageTag };
