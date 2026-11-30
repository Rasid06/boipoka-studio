/**
 * BoiPoka Studio v7 — High-Level Storage Repository
 */

import { CACHE_LIMITS } from '../config/constants.js';
import { IDB_STORES, indexedDBManager } from './indexedDBManager.js';

export const database = {
  async savePdfMetadata(documentId, metadata) {
    return indexedDBManager.put(IDB_STORES.PDF_METADATA, documentId, metadata, {
      maxEntries: 100
    });
  },

  async getPdfMetadata(documentId) {
    return indexedDBManager.get(IDB_STORES.PDF_METADATA, documentId);
  },

  async saveReadingProgress(pdfName, pageNum) {
    return indexedDBManager.put(IDB_STORES.READING_PROGRESS, pdfName, { pageNum, updatedAt: Date.now() }, {
      maxEntries: 200
    });
  },

  async getReadingProgress(pdfName) {
    const rec = await indexedDBManager.get(IDB_STORES.READING_PROGRESS, pdfName);
    return rec?.pageNum || 1;
  },

  async getAllWordbookEntries() {
    const records = await indexedDBManager.getAll(IDB_STORES.WORDBOOK);
    return records
      .map((r) => r.value)
      .sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
  },

  async saveWordbookEntry(entry) {
    return indexedDBManager.put(IDB_STORES.WORDBOOK, entry.id, entry);
  },

  async deleteWordbookEntry(id) {
    return indexedDBManager.delete(IDB_STORES.WORDBOOK, id);
  },

  async saveGlossaryEntry(entry) {
    return indexedDBManager.put(IDB_STORES.GLOSSARY_ENTRIES, entry.id, entry, {
      extraFields: { documentId: entry.documentId || 'global' }
    });
  },

  async deleteGlossaryEntry(id) {
    return indexedDBManager.delete(IDB_STORES.GLOSSARY_ENTRIES, id);
  },

  async getGlossaryEntries(documentId = null) {
    const all = await indexedDBManager.getAll(IDB_STORES.GLOSSARY_ENTRIES);
    const items = all.map((r) => r.value);
    if (!documentId) return items;
    return items.filter((item) => item.documentId === documentId || item.documentId === 'global');
  },

  async saveBookmark(bookmark) {
    return indexedDBManager.put(IDB_STORES.BOOKMARKS, bookmark.id, bookmark, {
      extraFields: { documentId: bookmark.documentId }
    });
  },

  async getBookmarks(documentId) {
    const all = await indexedDBManager.getAll(IDB_STORES.BOOKMARKS);
    return all.map((r) => r.value).filter((b) => !documentId || b.documentId === documentId);
  },

  async saveHighlight(highlight) {
    return indexedDBManager.put(IDB_STORES.HIGHLIGHTS, highlight.id, highlight);
  },

  async getHighlights(documentId) {
    const all = await indexedDBManager.getAll(IDB_STORES.HIGHLIGHTS);
    return all.map((r) => r.value).filter((h) => !documentId || h.documentId === documentId);
  },

  async saveNote(note) {
    return indexedDBManager.put(IDB_STORES.NOTES, note.id, note);
  },

  async getNotes(documentId) {
    const all = await indexedDBManager.getAll(IDB_STORES.NOTES);
    return all.map((r) => r.value).filter((n) => !documentId || n.documentId === documentId);
  },

  async getOcrResult(cacheKey) {
    return indexedDBManager.get(IDB_STORES.OCR_RESULTS, cacheKey);
  },

  async saveOcrResult(cacheKey, value) {
    return indexedDBManager.put(IDB_STORES.OCR_RESULTS, cacheKey, value, {
      maxEntries: CACHE_LIMITS.OCR_DB_MAX,
      ttlMs: CACHE_LIMITS.OCR_TTL_MS
    });
  },

  async clearCaches() {
    await Promise.all([
      indexedDBManager.clearStore(IDB_STORES.TRANSLATION_CACHE),
      indexedDBManager.clearStore(IDB_STORES.PAGE_AI_RESULTS),
      indexedDBManager.clearStore(IDB_STORES.OCR_RESULTS)
    ]);
  },

  async getCounts() {
    return indexedDBManager.counts();
  }
};
