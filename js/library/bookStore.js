/**
 * BoiPoka Studio v13 — Persistent Library Book & Custom Shelf Store
 * Manages PDF & EPUB metadata, Page 1 miniature cover thumbnails, cached binaries for 1-click Resume,
 * favorites, custom bookshelves, and safe deletion (never deleting Wordbook entries).
 */

import { eventBus } from '../core/eventBus.js';
import { database } from '../storage/database.js';
import { IDB_STORES, indexedDBManager } from '../storage/indexedDBManager.js';

export const MAX_CACHED_BOOK_BINARY_BYTES = 35 * 1024 * 1024; // 35 MB local binary cache per book
const CUSTOM_SHELVES_KEY = 'custom_shelves_v13';

export const BUILTIN_LIBRARY_FILTERS = [
  { id: 'all', label: 'সব (All)' },
  { id: 'reading', label: 'পড়ছি (Reading)' },
  { id: 'completed', label: 'পড়া শেষ (Completed)' },
  { id: 'favorites', label: 'প্রিয় ★ (Favorites)' },
  { id: 'bookmarked', label: 'বুকমার্ক (Bookmarked)' }
];

class BookStore {
  constructor() {
    this.books = [];
    this.customShelves = [];
  }

  async hydrate() {
    const [metas, progresses, bookmarks, shelves] = await Promise.all([
      database.getAllPdfMetadata(),
      database.getAllReadingProgress(),
      database.getBookmarks(null),
      indexedDBManager.get(IDB_STORES.USER_PREFERENCES, CUSTOM_SHELVES_KEY)
    ]);

    this.customShelves = Array.isArray(shelves)
      ? shelves.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
      : [];

    const progressMap = new Map();
    for (const row of progresses) {
      if (row?.key && row?.value) {
        progressMap.set(row.key, row.value);
      }
    }

    const bookmarkCountByDoc = new Map();
    for (const bm of bookmarks || []) {
      if (bm?.documentId) {
        bookmarkCountByDoc.set(bm.documentId, (bookmarkCountByDoc.get(bm.documentId) || 0) + 1);
      }
    }

    const normalized = [];
    for (const m of metas || []) {
      const docId = m.documentId || m.key;
      if (!docId || !m.fileName) continue;
      const prog = progressMap.get(docId);
      const totalPages = Math.max(1, Number(m.totalPages) || 1);
      const currentPage = Math.max(1, Math.min(totalPages, Number(prog?.pageNum || m.currentPage) || 1));
      const bookmarkCount = bookmarkCountByDoc.get(docId) || 0;
      const format = m.format || (String(m.fileName).toLowerCase().endsWith('.epub') ? 'EPUB' : 'PDF');
      const isCompleted = Boolean(m.completed || (totalPages > 1 && currentPage >= totalPages));

      normalized.push({
        documentId: docId,
        fileName: m.fileName,
        title: m.title || String(m.fileName).replace(/\.(pdf|epub)$/i, '').replace(/[_-]+/g, ' '),
        author: m.author || '',
        format,
        totalPages,
        currentPage,
        progressPct: Math.min(100, Math.max(1, Math.round((currentPage / totalPages) * 100))),
        byteLength: Number(m.byteLength) || 0,
        lastOpenedAt: Number(prog?.updatedAt || m.lastOpenedAt) || 0,
        isFavorite: Boolean(m.isFavorite),
        shelf: m.shelf || '',
        coverDataUrl: m.coverDataUrl || '',
        isSample: Boolean(m.isSample || m.fileName === 'BoiPoka_Literary_Sample_Book.pdf'),
        completed: isCompleted,
        bookmarkCount,
        epubCfi: prog?.epubCfi || m.epubCfi || null
      });
    }

    normalized.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
    this.books = normalized;
    eventBus.emit('library:updated', { books: this.books, customShelves: this.customShelves });
    return this.books;
  }

  getBooks({ filter = 'all', query = '' } = {}) {
    const q = String(query || '').trim().toLowerCase();
    return this.books.filter((b) => {
      if (filter === 'reading') {
        if (b.completed) return false;
      } else if (filter === 'completed') {
        if (!b.completed) return false;
      } else if (filter === 'favorites') {
        if (!b.isFavorite) return false;
      } else if (filter === 'bookmarked') {
        if ((b.bookmarkCount || 0) <= 0) return false;
      } else if (filter && filter.startsWith('shelf:')) {
        const targetShelf = filter.slice('shelf:'.length);
        if (b.shelf !== targetShelf) return false;
      }

      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.fileName.toLowerCase().includes(q) ||
        (b.author && b.author.toLowerCase().includes(q)) ||
        (b.shelf && b.shelf.toLowerCase().includes(q))
      );
    });
  }

  getContinueReadingBook() {
    return this.books.length > 0 ? this.books[0] : null;
  }

  async saveBookBinary(documentId, bytesOrBuffer, meta = {}) {
    if (!documentId || !bytesOrBuffer) return false;
    const bytes = bytesOrBuffer instanceof Uint8Array ? bytesOrBuffer : new Uint8Array(bytesOrBuffer);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_CACHED_BOOK_BINARY_BYTES) {
      return false;
    }
    // Store an independent slice so detached PDF worker buffers never corrupt IndexedDB storage
    const copy = bytes.slice().buffer;
    await indexedDBManager.put(
      IDB_STORES.BOOK_BINARIES,
      documentId,
      {
        documentId,
        fileName: meta.fileName || '',
        format: meta.format || 'PDF',
        byteLength: copy.byteLength,
        buffer: copy,
        savedAt: Date.now()
      },
      { maxEntries: 12 }
    );
    return true;
  }

  async getBookBinary(documentId) {
    if (!documentId) return null;
    const rec = await indexedDBManager.get(IDB_STORES.BOOK_BINARIES, documentId);
    return rec?.buffer || null;
  }

  async updateBookMetadata(documentId, patch = {}) {
    if (!documentId) return null;
    const existing = (await database.getPdfMetadata(documentId)) || { documentId, hashType: 'sha256' };
    const merged = {
      ...existing,
      ...patch,
      documentId
    };
    await database.savePdfMetadata(documentId, merged);
    await this.hydrate();
    return merged;
  }

  async toggleFavorite(documentId) {
    const existing = await database.getPdfMetadata(documentId);
    if (!existing) return false;
    const nextFav = !existing.isFavorite;
    await this.updateBookMetadata(documentId, { isFavorite: nextFav });
    return nextFav;
  }

  async assignShelf(documentId, shelfName) {
    const cleanShelf = String(shelfName || '').trim();
    if (cleanShelf && !this.customShelves.includes(cleanShelf)) {
      await this.addCustomShelf(cleanShelf);
    }
    return this.updateBookMetadata(documentId, { shelf: cleanShelf });
  }

  async addCustomShelf(shelfName) {
    const clean = String(shelfName || '').trim().slice(0, 32);
    if (!clean) return this.customShelves;
    if (!this.customShelves.includes(clean)) {
      this.customShelves.push(clean);
      await indexedDBManager.put(IDB_STORES.USER_PREFERENCES, CUSTOM_SHELVES_KEY, this.customShelves);
      eventBus.emit('library:updated', { books: this.books, customShelves: this.customShelves });
    }
    return this.customShelves;
  }

  async removeCustomShelf(shelfName) {
    const clean = String(shelfName || '').trim();
    this.customShelves = this.customShelves.filter((s) => s !== clean);
    await indexedDBManager.put(IDB_STORES.USER_PREFERENCES, CUSTOM_SHELVES_KEY, this.customShelves);
    for (const b of this.books) {
      if (b.shelf === clean) {
        const meta = await database.getPdfMetadata(b.documentId);
        if (meta) {
          await database.savePdfMetadata(b.documentId, { ...meta, shelf: '' });
        }
      }
    }
    await this.hydrate();
  }

  /**
   * Safe Delete: removes book binary, book metadata, and reading progress for this book
   * while strictly preserving ALL Wordbook entries and global glossary terms intact.
   */
  async safeDeleteBook(documentId) {
    if (!documentId) return false;
    await Promise.all([
      indexedDBManager.delete(IDB_STORES.PDF_METADATA, documentId),
      indexedDBManager.delete(IDB_STORES.BOOK_BINARIES, documentId),
      indexedDBManager.delete(IDB_STORES.READING_PROGRESS, documentId)
    ]);
    await this.hydrate();
    return true;
  }

  /**
   * Capture a crisp miniature JPEG cover thumbnail from a rendered PDF page 1 <canvas>.
   */
  async captureCoverFromCanvas(documentId, sourceCanvas) {
    if (!documentId || !sourceCanvas || typeof document === 'undefined') return null;
    try {
      const existing = await database.getPdfMetadata(documentId);
      if (existing?.coverDataUrl) return existing.coverDataUrl;
      if (!sourceCanvas.width || !sourceCanvas.height) return null;

      const targetW = 140;
      const ratio = sourceCanvas.height / sourceCanvas.width;
      const targetH = Math.max(100, Math.min(220, Math.round(targetW * ratio)));
      const thumb = document.createElement('canvas');
      thumb.width = targetW;
      thumb.height = targetH;
      const ctx = thumb.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(sourceCanvas, 0, 0, targetW, targetH);
      const dataUrl = thumb.toDataURL('image/jpeg', 0.76);
      if (dataUrl && dataUrl.startsWith('data:image/')) {
        await this.updateBookMetadata(documentId, { coverDataUrl: dataUrl });
        return dataUrl;
      }
    } catch {
      // Ignore canvas taint/allocation warnings
    }
    return null;
  }
}

export const bookStore = new BookStore();
