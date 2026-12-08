/**
 * BoiPoka Studio v13 — Versioned IndexedDB Manager with Bounded Eviction & Fallback
 */

export const IDB_NAME = 'boipoka_studio_v8';
export const IDB_VERSION = 3;

export const IDB_STORES = {
  PDF_METADATA: 'pdfMetadata',
  BOOK_BINARIES: 'bookBinaries',
  READING_PROGRESS: 'readingProgress',
  READING_STATS: 'readingStats',
  TRANSLATION_CACHE: 'translationCache',
  OCR_RESULTS: 'ocrResults',
  PAGE_AI_RESULTS: 'pageAiResults',
  GLOSSARY_ENTRIES: 'glossaryEntries',
  BOOKMARKS: 'bookmarks',
  HIGHLIGHTS: 'highlights',
  NOTES: 'notes',
  USER_PREFERENCES: 'userPreferences',
  WORDBOOK: 'wordbook'
};

export class IndexedDBManager {
  constructor(dbName = IDB_NAME, version = IDB_VERSION) {
    this.dbName = dbName;
    this.version = version;
    this._dbPromise = null;
    this._memoryFallback = new Map();
    for (const store of Object.values(IDB_STORES)) {
      this._memoryFallback.set(store, new Map());
    }
  }

  _hasIndexedDB() {
    return typeof indexedDB !== 'undefined';
  }

  async open() {
    if (!this._hasIndexedDB()) return null;
    if (this._dbPromise) return this._dbPromise;

    this._dbPromise = new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => done(null), 3000);
      try {
        const req = indexedDB.open(this.dbName, this.version);
        req.onupgradeneeded = (event) => {
          const db = event.target.result;
          const tx = event.target.transaction;
          const docIndexedStores = new Set([
            IDB_STORES.GLOSSARY_ENTRIES,
            IDB_STORES.BOOKMARKS,
            IDB_STORES.HIGHLIGHTS,
            IDB_STORES.NOTES,
            IDB_STORES.READING_PROGRESS
          ]);
          Object.values(IDB_STORES).forEach((storeName) => {
            let store;
            if (!db.objectStoreNames.contains(storeName)) {
              store = db.createObjectStore(storeName, { keyPath: 'key' });
              store.createIndex('ts', 'ts', { unique: false });
            } else {
              store = tx.objectStore(storeName);
            }
            if (docIndexedStores.has(storeName) && !store.indexNames.contains('documentId')) {
              store.createIndex('documentId', 'documentId', { unique: false });
            }
          });
        };
        req.onsuccess = () => done(req.result);
        req.onerror = () => done(null);
        req.onblocked = () => done(null);
      } catch {
        done(null);
      }
    });
    return this._dbPromise;
  }

  async get(storeName, key) {
    const db = await this.open();
    if (!db) {
      const memStore = this._memoryFallback.get(storeName);
      const record = memStore?.get(key);
      if (!record) return null;
      if (record.expiresAt && Date.now() > record.expiresAt) {
        memStore.delete(key);
        return null;
      }
      return record.value;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => {
          const record = req.result;
          if (!record) {
            resolve(null);
            return;
          }
          if (record.expiresAt && Date.now() > record.expiresAt) {
            this.delete(storeName, key).catch(() => {});
            resolve(null);
            return;
          }
          resolve(record.value);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async put(storeName, key, value, options = {}) {
    const { maxEntries = null, ttlMs = null, extraFields = {} } = options;
    const now = Date.now();
    const record = {
      key,
      value,
      ts: now,
      expiresAt: ttlMs ? now + ttlMs : null,
      ...extraFields
    };

    const db = await this.open();
    if (!db) {
      const memStore = this._memoryFallback.get(storeName) || new Map();
      this._memoryFallback.set(storeName, memStore);
      memStore.delete(key);
      memStore.set(key, record);
      if (maxEntries && memStore.size > maxEntries) {
        const excess = memStore.size - maxEntries;
        const keys = Array.from(memStore.keys()).slice(0, excess);
        keys.forEach((k) => memStore.delete(k));
      }
      return true;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(record);
        tx.oncomplete = () => {
          if (maxEntries) this.evictOverflow(storeName, maxEntries).catch(() => {});
          resolve(true);
        };
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async delete(storeName, key) {
    const db = await this.open();
    if (!db) {
      this._memoryFallback.get(storeName)?.delete(key);
      return true;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async getAll(storeName) {
    const db = await this.open();
    if (!db) {
      const memStore = this._memoryFallback.get(storeName);
      if (!memStore) return [];
      const now = Date.now();
      const out = [];
      for (const [k, rec] of memStore.entries()) {
        if (rec.expiresAt && now > rec.expiresAt) {
          memStore.delete(k);
        } else {
          out.push(rec);
        }
      }
      return out;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => {
          const now = Date.now();
          const valid = (req.result || []).filter((rec) => !rec.expiresAt || now <= rec.expiresAt);
          resolve(valid);
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  async hydrateRecent(storeName, limit = 80) {
    const db = await this.open();
    if (!db) {
      const all = await this.getAll(storeName);
      return all.slice(-limit).map((rec) => [rec.key, rec.value]);
    }

    return new Promise((resolve) => {
      try {
        const results = [];
        const now = Date.now();
        const tx = db.transaction(storeName, 'readonly');
        const idx = tx.objectStore(storeName).index('ts');
        const req = idx.openCursor(null, 'prev');
        req.onsuccess = (ev) => {
          const cursor = ev.target.result;
          if (cursor && results.length < limit) {
            const rec = cursor.value;
            if (!rec.expiresAt || now <= rec.expiresAt) {
              results.push([rec.key, rec.value]);
            }
            cursor.continue();
          } else {
            resolve(results.reverse());
          }
        };
        req.onerror = () => resolve(results);
      } catch {
        resolve([]);
      }
    });
  }

  async evictOverflow(storeName, maxEntries) {
    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const countReq = store.count();
        countReq.onsuccess = () => {
          let toDelete = countReq.result - maxEntries;
          if (toDelete <= 0) {
            resolve();
            return;
          }
          const idx = store.index('ts');
          const cursorReq = idx.openCursor();
          cursorReq.onsuccess = (ev) => {
            const cursor = ev.target.result;
            if (cursor && toDelete > 0) {
              cursor.delete();
              toDelete--;
              cursor.continue();
            } else {
              resolve();
            }
          };
          cursorReq.onerror = () => resolve();
        };
        countReq.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async clearStore(storeName) {
    const db = await this.open();
    if (!db) {
      this._memoryFallback.get(storeName)?.clear();
      return true;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async counts() {
    const names = Object.values(IDB_STORES);
    const db = await this.open();
    if (!db) {
      const out = {};
      for (const n of names) {
        out[n] = this._memoryFallback.get(n)?.size || 0;
      }
      return out;
    }
    const entries = await Promise.all(
      names.map(
        (name) =>
          new Promise((resolve) => {
            try {
              const tx = db.transaction(name, 'readonly');
              const req = tx.objectStore(name).count();
              req.onsuccess = () => resolve([name, req.result || 0]);
              req.onerror = () => resolve([name, 0]);
            } catch {
              resolve([name, 0]);
            }
          })
      )
    );
    return Object.fromEntries(entries);
  }
}

export const indexedDBManager = new IndexedDBManager();
