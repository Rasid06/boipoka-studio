/**
 * BoiPoka Studio v13 — Canonical OCR Result Cache (IndexedDB + In-Memory)
 * Keyed by SHA-256 documentId, page number, engine/version, and resolved traineddata.
 */

import { database } from '../storage/database.js';
import { OCR_ENGINE_NAME, OCR_ENGINE_VERSION } from './ocrCapabilityMatrix.js';

export class OcrCache {
  constructor() {
    this._memory = new Map();
    this._latestLangByPage = new Map(); // `${docId}|p${pageNum}` -> traineddata
  }

  _pageSlotKey(documentId, pageNum) {
    return `${documentId || 'doc'}|p${pageNum}`;
  }

  makeKey(documentId, pageNum, traineddata = 'eng') {
    const docId = documentId || 'doc';
    const lang = String(traineddata || 'eng').trim() || 'eng';
    return `${docId}|p${pageNum}|${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}|${lang}`;
  }

  _legacyKeys(docId, pageNum, traineddata) {
    return [
      `${docId}|p${pageNum}|${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}|${traineddata}|pp:0|s:1.65`,
      `${docId}|p${pageNum}|${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}|${traineddata}|pp:1|s:1.65`,
      `${docId}|p${pageNum}|${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}|${traineddata}|pp:0|s:2.00`,
      `${docId}|p${pageNum}|${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}|${traineddata}|pp:1|s:2.00`,
      `${docId}|p${pageNum}|${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}|${traineddata}|pp:0|s:1.35`,
      `${docId}|p${pageNum}|${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}|${traineddata}|pp:1|s:1.35`,
      `${docId}|p${pageNum}|${traineddata}`
    ];
  }

  async get(documentId, pageNum, traineddata = 'eng', legacyFileName = null) {
    const docId = documentId || 'doc';
    let targetLang = String(traineddata || 'eng').trim() || 'eng';

    if (targetLang === 'auto') {
      const slot = this._pageSlotKey(docId, pageNum);
      if (this._latestLangByPage.has(slot)) {
        targetLang = this._latestLangByPage.get(slot);
      } else {
        const ptr = await database.getOcrResult(`${slot}|__latest_lang__`);
        if (ptr?.traineddata) {
          targetLang = ptr.traineddata;
          this._latestLangByPage.set(slot, targetLang);
        } else {
          return null;
        }
      }
    }

    const key = this.makeKey(docId, pageNum, targetLang);
    if (this._memory.has(key)) {
      return this._memory.get(key);
    }

    const stored = await database.getOcrResult(key);
    if (stored) {
      this._memory.set(key, stored);
      return stored;
    }

    // Legacy v7/v8 key fallback lookup
    const docCandidates = legacyFileName && legacyFileName !== docId ? [docId, legacyFileName] : [docId];
    for (const candidate of docCandidates) {
      for (const legacyKey of this._legacyKeys(candidate, pageNum, targetLang)) {
        const legacyHit = await database.getOcrResult(legacyKey);
        if (legacyHit) {
          this._memory.set(key, legacyHit);
          return legacyHit;
        }
      }
    }

    return null;
  }

  async set(documentId, pageNum, traineddata, record) {
    const docId = documentId || 'doc';
    const lang = String(traineddata || record?.languageConfig || 'eng').trim() || 'eng';
    const key = this.makeKey(docId, pageNum, lang);
    const enriched = { ...record, documentId: docId, pageNumber: pageNum, languageConfig: lang };

    this._memory.set(key, enriched);
    const slot = this._pageSlotKey(docId, pageNum);
    this._latestLangByPage.set(slot, lang);

    await Promise.all([
      database.saveOcrResult(key, enriched),
      database.saveOcrResult(`${slot}|__latest_lang__`, { traineddata: lang, updatedAt: Date.now() })
    ]);
  }

  invalidatePage(documentId, pageNum) {
    const docId = documentId || 'doc';
    const prefix = `${docId}|p${pageNum}|`;
    for (const k of Array.from(this._memory.keys())) {
      if (k.startsWith(prefix)) this._memory.delete(k);
    }
    this._latestLangByPage.delete(this._pageSlotKey(docId, pageNum));
  }

  clearMemory() {
    this._memory.clear();
    this._latestLangByPage.clear();
  }
}

export const ocrCache = new OcrCache();
