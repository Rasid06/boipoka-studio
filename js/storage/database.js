/**
 * BoiPoka Studio v13 — High-Level Storage Repository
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

  async saveReadingProgress(documentId, pageNum, fileName = '', scale = null) {
    if (!documentId) return false;
    const prev = await indexedDBManager.get(IDB_STORES.READING_PROGRESS, documentId);
    const resolvedScale = Number.isFinite(Number(scale)) && Number(scale) > 0
      ? Number(scale)
      : (prev?.scale ?? null);
    return indexedDBManager.put(
      IDB_STORES.READING_PROGRESS,
      documentId,
      { documentId, fileName, pageNum, scale: resolvedScale, updatedAt: Date.now() },
      { maxEntries: 200, extraFields: { documentId } }
    );
  },

  async getReadingProgress(documentId) {
    if (!documentId) return 1;
    const rec = await indexedDBManager.get(IDB_STORES.READING_PROGRESS, documentId);
    return rec?.pageNum || 1;
  },

  async getReadingProgressRecord(documentId) {
    if (!documentId) return { pageNum: 1, scale: null };
    const rec = await indexedDBManager.get(IDB_STORES.READING_PROGRESS, documentId);
    return {
      pageNum: rec?.pageNum || 1,
      scale: Number.isFinite(Number(rec?.scale)) && Number(rec?.scale) > 0 ? Number(rec.scale) : null
    };
  },

  async saveHistory(history = []) {
    const clean = Array.isArray(history) ? history.slice(0, 25) : [];
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('boipoka_v10_history', JSON.stringify(clean));
      }
    } catch {
      // Ignore quota exceeded on localStorage; IDB still persists
    }
    return indexedDBManager.put(IDB_STORES.USER_PREFERENCES, 'recent_lookups_v10', clean);
  },

  async getHistory() {
    const fromIdb = await indexedDBManager.get(IDB_STORES.USER_PREFERENCES, 'recent_lookups_v10');
    if (Array.isArray(fromIdb) && fromIdb.length > 0) return fromIdb;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('boipoka_v10_history');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch {
      // Ignore corrupt localStorage
    }
    return [];
  },

  async saveFlashcardState(cardState = {}) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('boipoka_v10_flashcards', JSON.stringify(cardState));
      }
    } catch {
      // Ignore quota error
    }
    return indexedDBManager.put(IDB_STORES.USER_PREFERENCES, 'flashcard_state_v10', cardState);
  },

  async getFlashcardState() {
    const fromIdb = await indexedDBManager.get(IDB_STORES.USER_PREFERENCES, 'flashcard_state_v10');
    if (fromIdb && typeof fromIdb === 'object') return fromIdb;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('boipoka_v10_flashcards');
        if (raw) return JSON.parse(raw);
      }
    } catch {
      // Ignore
    }
    return null;
  },

  async getAllPdfMetadata() {
    const all = await indexedDBManager.getAll(IDB_STORES.PDF_METADATA);
    return all.map((r) => ({ key: r.key, ...r.value }));
  },

  async getAllReadingProgress() {
    const all = await indexedDBManager.getAll(IDB_STORES.READING_PROGRESS);
    return all.map((r) => ({ key: r.key, value: r.value }));
  },

  async deleteReadingProgress(key) {
    return indexedDBManager.delete(IDB_STORES.READING_PROGRESS, key);
  },

  /**
   * Safely promote a legacy filename-keyed reading progress record to a SHA-256 documentId
   * ONLY when the filename is unambiguous (never merging colliding documents).
   */
  async resolveLegacyReadingProgress(sha256Id, fileName, byteLength = null) {
    if (!sha256Id || !fileName) return 1;
    const direct = await indexedDBManager.get(IDB_STORES.READING_PROGRESS, sha256Id);
    if (direct?.pageNum) return direct.pageNum;

    const legacy = await indexedDBManager.get(IDB_STORES.READING_PROGRESS, fileName);
    if (!legacy?.pageNum || legacy.ambiguous || legacy.migratedToDocumentId) {
      return 1;
    }

    // Check metadata records sharing this filename: if >1 distinct document shares it, refuse merge!
    const allMeta = await this.getAllPdfMetadata();
    const sameNameMetas = allMeta.filter(
      (m) => m.fileName === fileName && (m.documentId || m.key) !== sha256Id
    );
    if (sameNameMetas.length > 1) {
      return 1;
    }
    if (sameNameMetas.length === 1) {
      const m = sameNameMetas[0];
      if (m.hashType === 'sha256') {
        // Another distinct SHA-256 PDF already owns this filename -> do NOT merge!
        return 1;
      }
      if (byteLength !== null && m.byteLength !== undefined && Number(m.byteLength) !== Number(byteLength)) {
        return 1;
      }
    }

    // Unambiguous single legacy match: save under SHA-256 ID and mark legacy key migrated so a
    // second different file with the same name later won't inherit it.
    await this.saveReadingProgress(sha256Id, legacy.pageNum, fileName);
    await indexedDBManager.put(IDB_STORES.READING_PROGRESS, fileName, {
      ...legacy,
      migratedToDocumentId: sha256Id,
      migratedAt: Date.now()
    });
    return legacy.pageNum;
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

  async deleteBookmark(id) {
    return indexedDBManager.delete(IDB_STORES.BOOKMARKS, id);
  },

  async saveHighlight(highlight) {
    return indexedDBManager.put(IDB_STORES.HIGHLIGHTS, highlight.id, highlight, {
      extraFields: { documentId: highlight.documentId || 'global' }
    });
  },

  async getHighlights(documentId) {
    const all = await indexedDBManager.getAll(IDB_STORES.HIGHLIGHTS);
    return all.map((r) => r.value).filter((h) => !documentId || h.documentId === documentId);
  },

  async deleteHighlight(id) {
    return indexedDBManager.delete(IDB_STORES.HIGHLIGHTS, id);
  },

  async saveNote(note) {
    return indexedDBManager.put(IDB_STORES.NOTES, note.id, note, {
      extraFields: { documentId: note.documentId || 'global' }
    });
  },

  async getNotes(documentId) {
    const all = await indexedDBManager.getAll(IDB_STORES.NOTES);
    return all.map((r) => r.value).filter((n) => !documentId || n.documentId === documentId);
  },

  async deleteNote(id) {
    return indexedDBManager.delete(IDB_STORES.NOTES, id);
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
