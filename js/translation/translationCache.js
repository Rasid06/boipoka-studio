/**
 * BoiPoka Studio v13 — Language-Aware Translation & Page AI Cache
 *
 * Cache key ALWAYS includes:
 * - Normalized text hash
 * - Effective source language
 * - Target language ('bn' | 'en')
 * - Model / provider / mode
 * - Translation profile / style & prompt version
 * Never returns a Bangla translation when English was requested, or vice versa.
 */

import { CACHE_LIMITS, PROMPT_VERSION } from '../config/constants.js';
import { IDB_STORES, indexedDBManager } from '../storage/indexedDBManager.js';
import { hashString } from '../utils/helpers.js';

export function buildTranslationCacheKey({
  text,
  sourceLanguage = 'auto',
  targetLanguage = 'bn',
  mode = 'book-ai',
  model = 'gemini-3.5-flash-lite',
  provider = 'gemini',
  profile = 'literary',
  simplify = false,
  contextSentence = '',
  glossaryHash = ''
}) {
  const normalizedText = String(text || '').trim().toLowerCase();
  const textHash = hashString(normalizedText);
  const ctxHash = contextSentence ? hashString(contextSentence.slice(0, 140).toLowerCase()) : 'noctx';
  return [
    PROMPT_VERSION,
    textHash,
    sourceLanguage,
    targetLanguage,
    mode,
    provider,
    model,
    profile,
    simplify ? 'simp' : 'std',
    ctxHash,
    glossaryHash || 'nogloss'
  ].join('|');
}

export function buildPageAiCacheKey({
  documentId,
  pageNum,
  action,
  sourceLanguage = 'auto',
  targetLanguage = 'bn',
  profile = 'literary',
  depth = 'concise',
  modeTag = 'ai'
}) {
  return [
    PROMPT_VERSION,
    documentId || 'doc',
    `p${pageNum}`,
    action,
    sourceLanguage,
    targetLanguage,
    profile,
    action === 'summary' ? depth : 'std',
    modeTag
  ].join('|');
}

export class TranslationCache {
  constructor() {
    this._translationMem = new Map();
    this._pageAiMem = new Map();
  }

  async hydrate() {
    const [recentT, recentP] = await Promise.all([
      indexedDBManager.hydrateRecent(IDB_STORES.TRANSLATION_CACHE, 100),
      indexedDBManager.hydrateRecent(IDB_STORES.PAGE_AI_RESULTS, 24)
    ]);
    for (const [k, v] of recentT) {
      if (k && v) this._translationMem.set(k, v);
    }
    for (const [k, v] of recentP) {
      if (k && v) this._pageAiMem.set(k, v);
    }
  }

  async getTranslation(key) {
    if (this._translationMem.has(key)) {
      const val = this._translationMem.get(key);
      this._translationMem.delete(key);
      this._translationMem.set(key, val);
      return val;
    }
    const stored = await indexedDBManager.get(IDB_STORES.TRANSLATION_CACHE, key);
    if (stored) {
      this._setMemory(this._translationMem, key, stored, CACHE_LIMITS.TRANSLATION_MEMORY_CAP);
      return stored;
    }
    return null;
  }

  async setTranslation(key, value) {
    this._setMemory(this._translationMem, key, value, CACHE_LIMITS.TRANSLATION_MEMORY_CAP);
    await indexedDBManager.put(IDB_STORES.TRANSLATION_CACHE, key, value, {
      maxEntries: CACHE_LIMITS.TRANSLATION_DB_MAX,
      ttlMs: CACHE_LIMITS.TRANSLATION_TTL_MS
    });
  }

  async getPageAi(key) {
    if (this._pageAiMem.has(key)) {
      const val = this._pageAiMem.get(key);
      this._pageAiMem.delete(key);
      this._pageAiMem.set(key, val);
      return val;
    }
    const stored = await indexedDBManager.get(IDB_STORES.PAGE_AI_RESULTS, key);
    if (stored) {
      this._setMemory(this._pageAiMem, key, stored, CACHE_LIMITS.PAGE_AI_MEMORY_CAP);
      return stored;
    }
    return null;
  }

  async setPageAi(key, value) {
    this._setMemory(this._pageAiMem, key, value, CACHE_LIMITS.PAGE_AI_MEMORY_CAP);
    await indexedDBManager.put(IDB_STORES.PAGE_AI_RESULTS, key, value, {
      maxEntries: CACHE_LIMITS.PAGE_AI_DB_MAX,
      ttlMs: CACHE_LIMITS.PAGE_AI_TTL_MS
    });
  }

  _setMemory(map, key, value, cap) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > cap) {
      map.delete(map.keys().next().value);
    }
  }

  trimMemory(aggressive = false) {
    const tCap = aggressive ? 30 : 80;
    const pCap = aggressive ? 6 : 16;
    while (this._translationMem.size > tCap) {
      this._translationMem.delete(this._translationMem.keys().next().value);
    }
    while (this._pageAiMem.size > pCap) {
      this._pageAiMem.delete(this._pageAiMem.keys().next().value);
    }
  }

  async clearAll() {
    this._translationMem.clear();
    this._pageAiMem.clear();
    await indexedDBManager.clearStore(IDB_STORES.TRANSLATION_CACHE);
    await indexedDBManager.clearStore(IDB_STORES.PAGE_AI_RESULTS);
  }
}

export const translationCache = new TranslationCache();
