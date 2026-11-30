/**
 * BoiPoka Studio v8 — OCR Result Cache (IndexedDB + In-Memory)
 * Keyed by document fingerprint/name, page number, engine/version, traineddata, and preprocessing flags.
 */

import { database } from '../storage/database.js';
import { OCR_ENGINE_NAME, OCR_ENGINE_VERSION } from './ocrCapabilityMatrix.js';

export class OcrCache {
  constructor() {
    this._memory = new Map();
  }

  makeKey(pdfName, pageNum, traineddata = 'eng', { preprocessed = false, scale = 1.65 } = {}) {
    const docId = pdfName || 'doc';
    const scaleKey = Number(scale || 1.65).toFixed(2);
    return `${docId}|p${pageNum}|${OCR_ENGINE_NAME}@${OCR_ENGINE_VERSION}|${traineddata}|pp:${preprocessed ? 1 : 0}|s:${scaleKey}`;
  }

  async get(pdfName, pageNum, traineddata = 'eng', opts = {}) {
    const key = this.makeKey(pdfName, pageNum, traineddata, opts);
    if (this._memory.has(key)) {
      return this._memory.get(key);
    }
    const stored = await database.getOcrResult(key);
    if (stored) {
      this._memory.set(key, stored);
      return stored;
    }
    // Check v7 compatibility key
    const v7Key = `${pdfName || 'doc'}|p${pageNum}|${traineddata}`;
    const v7Stored = await database.getOcrResult(v7Key);
    if (v7Stored) {
      this._memory.set(key, v7Stored);
      return v7Stored;
    }
    return null;
  }

  async set(pdfName, pageNum, traineddata, record, opts = {}) {
    const key = this.makeKey(pdfName, pageNum, traineddata, opts);
    this._memory.set(key, record);
    await database.saveOcrResult(key, record);
  }

  clearMemory() {
    this._memory.clear();
  }
}

export const ocrCache = new OcrCache();
