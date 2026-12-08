/**
 * BoiPoka Studio v13 — Idempotent v7-to-v8 & v6-to-v8 Safe Data Migration Manager
 *
 * - Backs up v7/v6 localStorage data before migration.
 * - Migrates preferences, wordbook, reading progress, glossary, bookmarks, highlights, notes, OCR results, and metadata.
 * - Scrubs any legacy plaintext API keys from v6 localStorage.
 * - Preserves v7 keys and IndexedDB intact until v8 migration is validated.
 * - Supports rollback recovery via restoreFromBackup().
 */

import { LEGACY_V6_STORAGE_KEYS, V7_STORAGE_KEYS, V8_STORAGE_KEYS } from '../config/constants.js';
import { canonicalizeLanguageTag } from '../config/languageRegistry.js';
import { IDB_STORES, indexedDBManager } from './indexedDBManager.js';
import { sanitizePreferences } from './settingsManager.js';

function readJson(storage, key) {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export class MigrationManager {
  constructor(options = {}) {
    this.storage =
      options.storage ||
      (typeof localStorage !== 'undefined' ? localStorage : null);
    this.idb = options.idb || indexedDBManager;
  }

  detectPriorData() {
    if (!this.storage) return { hasV7: false, hasV6: false, sources: [] };
    const sources = [];
    const hasV7 = this.storage.getItem(V7_STORAGE_KEYS.PREFS) !== null;
    if (hasV7) sources.push(V7_STORAGE_KEYS.PREFS);

    let hasV6 = false;
    for (const [label, key] of Object.entries(LEGACY_V6_STORAGE_KEYS)) {
      if (label === 'LEGACY_IDB_NAME') continue;
      if (this.storage.getItem(key) !== null) {
        hasV6 = true;
        sources.push(key);
      }
    }
    return { hasV7, hasV6, sources };
  }

  createBackupSnapshot() {
    if (!this.storage) return null;
    const snapshot = {
      createdAt: new Date().toISOString(),
      version: 'v7-v6-pre-v8',
      data: {}
    };

    const keysToBackup = [
      V7_STORAGE_KEYS.PREFS,
      LEGACY_V6_STORAGE_KEYS.SAVED_WORDS,
      LEGACY_V6_STORAGE_KEYS.SAVED_WORDS_V2,
      LEGACY_V6_STORAGE_KEYS.SETTINGS,
      LEGACY_V6_STORAGE_KEYS.SETTINGS_V2,
      LEGACY_V6_STORAGE_KEYS.PROGRESS
    ];

    for (const key of keysToBackup) {
      const raw = this.storage.getItem(key);
      if (raw !== null) {
        if (key === LEGACY_V6_STORAGE_KEYS.SETTINGS || key === LEGACY_V6_STORAGE_KEYS.SETTINGS_V2) {
          try {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              delete parsed.apiKey;
              delete parsed.customApiKey;
            }
            snapshot.data[key] = JSON.stringify(parsed);
            continue;
          } catch {
            // Keep raw
          }
        }
        snapshot.data[key] = raw;
      }
    }

    try {
      this.storage.setItem(V8_STORAGE_KEYS.MIGRATION_BACKUP, JSON.stringify(snapshot));
    } catch {
      // Storage quota full — non-fatal
    }
    return snapshot;
  }

  validateWordEntry(item) {
    if (!item || typeof item !== 'object') return null;
    const english = String(item.english || '').trim();
    if (!english) return null;
    return {
      id: String(item.id || `${Date.now().toString(36)}_${english.toLowerCase().slice(0, 12)}`),
      english,
      bangla: String(item.bangla || '').trim(),
      pos: String(item.pos || '').trim(),
      def: String(item.def || '').trim(),
      contextSentence: String(item.contextSentence || '').trim(),
      sourceLanguage: item.sourceLanguage ? canonicalizeLanguageTag(item.sourceLanguage) : 'en',
      targetLanguage: item.targetLanguage ? canonicalizeLanguageTag(item.targetLanguage) : 'bn',
      savedAt: item.savedAt || new Date().toISOString()
    };
  }

  async _migrateV7IndexedDB() {
    if (typeof indexedDB === 'undefined') return { copiedRecords: 0 };
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => done({ copiedRecords: 0 }), 3000);

      let req;
      try {
        req = indexedDB.open(V7_STORAGE_KEYS.IDB_NAME);
      } catch {
        done({ copiedRecords: 0 });
        return;
      }

      req.onupgradeneeded = (ev) => {
        // Do not create an empty v7 DB if none existed
        try {
          ev.target.transaction.abort();
        } catch {
          // Ignore
        }
        done({ copiedRecords: 0 });
      };

      req.onerror = () => done({ copiedRecords: 0 });
      req.onblocked = () => done({ copiedRecords: 0 });
      req.onsuccess = async () => {
        const v7Db = req.result;
        let copiedRecords = 0;
        const storesToMigrate = [
          IDB_STORES.PDF_METADATA,
          IDB_STORES.READING_PROGRESS,
          IDB_STORES.OCR_RESULTS,
          IDB_STORES.GLOSSARY_ENTRIES,
          IDB_STORES.BOOKMARKS,
          IDB_STORES.HIGHLIGHTS,
          IDB_STORES.NOTES,
          IDB_STORES.WORDBOOK
        ];

        try {
          for (const storeName of storesToMigrate) {
            if (!v7Db.objectStoreNames.contains(storeName)) continue;
            const items = await new Promise((res) => {
              const tx = v7Db.transaction(storeName, 'readonly');
              const r = tx.objectStore(storeName).getAll();
              r.onsuccess = () => res(r.result || []);
              r.onerror = () => res([]);
            });

            for (const rec of items) {
              if (!rec?.key || rec.value === undefined) continue;
              const existing = await this.idb.get(storeName, rec.key);
              if (existing !== null) continue; // idempotent

              let val = rec.value;
              if (storeName === IDB_STORES.WORDBOOK) {
                val = this.validateWordEntry(val);
                if (!val) continue;
              } else if (storeName === IDB_STORES.GLOSSARY_ENTRIES && val) {
                val = {
                  ...val,
                  sourceLanguage: canonicalizeLanguageTag(val.sourceLanguage || 'en'),
                  targetLanguage: canonicalizeLanguageTag(val.targetLanguage || 'bn')
                };
              }
              await this.idb.put(storeName, rec.key, val, {
                extraFields: rec.documentId ? { documentId: rec.documentId } : {}
              });
              copiedRecords += 1;
            }
          }
        } catch {
          // Non-fatal
        } finally {
          v7Db.close();
        }
        done({ copiedRecords });
      };
    });
  }

  async _migrateLegacyV6IndexedDB() {
    if (typeof indexedDB === 'undefined') return { ocrMigrated: 0 };
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => done({ ocrMigrated: 0 }), 3000);

      let req;
      try {
        req = indexedDB.open(LEGACY_V6_STORAGE_KEYS.LEGACY_IDB_NAME);
      } catch {
        done({ ocrMigrated: 0 });
        return;
      }

      req.onupgradeneeded = (ev) => {
        try {
          ev.target.transaction.abort();
        } catch {
          // Ignore
        }
        done({ ocrMigrated: 0 });
      };

      req.onerror = () => done({ ocrMigrated: 0 });
      req.onblocked = () => done({ ocrMigrated: 0 });
      req.onsuccess = async () => {
        const legacyDb = req.result;
        let ocrMigrated = 0;
        try {
          if (legacyDb.objectStoreNames.contains('ocrPages')) {
            const items = await new Promise((res) => {
              const tx = legacyDb.transaction('ocrPages', 'readonly');
              const r = tx.objectStore('ocrPages').getAll();
              r.onsuccess = () => res(r.result || []);
              r.onerror = () => res([]);
            });
            for (const rec of items) {
              if (rec?.key && typeof rec.value === 'string' && rec.value.trim()) {
                const existing = await this.idb.get(IDB_STORES.OCR_RESULTS, rec.key);
                if (existing) continue;
                await this.idb.put(IDB_STORES.OCR_RESULTS, rec.key, {
                  text: rec.value,
                  languageConfig: 'eng',
                  confidence: null,
                  uncertain: true,
                  migratedFromV6: true
                });
                ocrMigrated += 1;
              }
            }
          }
        } catch {
          // Non-fatal
        } finally {
          legacyDb.close();
        }
        done({ ocrMigrated });
      };
    });
  }

  async run() {
    if (!this.storage) {
      return { status: 'skipped', reason: 'No localStorage available' };
    }

    const existingStatus = readJson(this.storage, V8_STORAGE_KEYS.MIGRATION_STATUS);
    if (existingStatus?.status === 'completed') {
      return existingStatus;
    }

    const detection = this.detectPriorData();
    this.createBackupSnapshot();

    let wordsMigrated = 0;
    let progressMigrated = 0;
    let legacyApiKeyScrubbed = false;

    try {
      // 1. Migrate v7 IndexedDB stores first (wordbook, glossary, bookmarks, highlights, notes, OCR, progress)
      const { copiedRecords: v7RecordsMigrated } = await this._migrateV7IndexedDB();

      // 2. Migrate any remaining v6 localStorage wordbook entries (deduplicated)
      const v3Words = readJson(this.storage, LEGACY_V6_STORAGE_KEYS.SAVED_WORDS) || [];
      const v2Words = readJson(this.storage, LEGACY_V6_STORAGE_KEYS.SAVED_WORDS_V2) || [];
      const existingV8Words = await this.idb.getAll(IDB_STORES.WORDBOOK);
      const seenWords = new Set(existingV8Words.map((w) => String(w.value?.english || '').toLowerCase()));

      for (const raw of [...(Array.isArray(v3Words) ? v3Words : []), ...(Array.isArray(v2Words) ? v2Words : [])]) {
        const valid = this.validateWordEntry(raw);
        if (!valid) continue;
        const lower = valid.english.toLowerCase();
        if (seenWords.has(lower)) continue;
        seenWords.add(lower);
        await this.idb.put(IDB_STORES.WORDBOOK, valid.id, valid);
        wordsMigrated += 1;
      }

      const progressMap = readJson(this.storage, LEGACY_V6_STORAGE_KEYS.PROGRESS);
      if (progressMap && typeof progressMap === 'object') {
        const metaRows = await this.idb.getAll(IDB_STORES.PDF_METADATA);
        const nameCounts = new Map();
        for (const r of metaRows) {
          const fname = r.value?.fileName;
          if (fname) nameCounts.set(fname, (nameCounts.get(fname) || 0) + 1);
        }

        for (const [pdfName, pageNum] of Object.entries(progressMap)) {
          const parsedPage = parseInt(pageNum, 10);
          if (!pdfName || !Number.isFinite(parsedPage) || parsedPage < 1) continue;
          const isAmbiguous = (nameCounts.get(pdfName) || 0) > 1;
          const existingProg = await this.idb.get(IDB_STORES.READING_PROGRESS, pdfName);
          if (!existingProg) {
            await this.idb.put(IDB_STORES.READING_PROGRESS, pdfName, {
              pageNum: parsedPage,
              legacyFileName: pdfName,
              ambiguous: isAmbiguous,
              updatedAt: Date.now()
            });
            progressMigrated += 1;
          }
        }
      }

      // Flag any existing filename-keyed readingProgress entries whose filename appears in >1 pdfMetadata doc
      const allMetaForAudit = await this.idb.getAll(IDB_STORES.PDF_METADATA);
      const allProgForAudit = await this.idb.getAll(IDB_STORES.READING_PROGRESS);
      const metaByFileName = new Map();
      for (const m of allMetaForAudit) {
        const fn = m.value?.fileName;
        if (!fn) continue;
        if (!metaByFileName.has(fn)) metaByFileName.set(fn, []);
        metaByFileName.get(fn).push(m.value);
      }
      for (const p of allProgForAudit) {
        // Legacy keys are plain filenames rather than 64-char SHA-256 hex IDs
        const isShaKey = /^[a-f0-9]{64}$/i.test(p.key);
        if (!isShaKey && p.value && !p.value.ambiguous) {
          const matches = metaByFileName.get(p.key) || [];
          if (matches.length > 1) {
            await this.idb.put(IDB_STORES.READING_PROGRESS, p.key, {
              ...p.value,
              ambiguous: true,
              quarantinedReason: 'multiple-pdfs-same-filename'
            });
          }
        }
      }

      // 4. Migrate preferences (v7 preferred over v6; scrub legacy v6 apiKey)
      const v7Prefs = readJson(this.storage, V7_STORAGE_KEYS.PREFS);
      const v6Settings =
        readJson(this.storage, LEGACY_V6_STORAGE_KEYS.SETTINGS) ||
        readJson(this.storage, LEGACY_V6_STORAGE_KEYS.SETTINGS_V2);

      if (v6Settings && typeof v6Settings === 'object' && (v6Settings.apiKey || v6Settings.customApiKey)) {
        legacyApiKeyScrubbed = true;
        delete v6Settings.apiKey;
        delete v6Settings.customApiKey;
        if (this.storage.getItem(LEGACY_V6_STORAGE_KEYS.SETTINGS)) {
          this.storage.setItem(LEGACY_V6_STORAGE_KEYS.SETTINGS, JSON.stringify(v6Settings));
        }
      }

      const mergedPrefs = sanitizePreferences({
        ...(v6Settings || {}),
        ...(v7Prefs || {}),
        sourceLanguage: (v7Prefs?.sourceLanguage || v6Settings?.sourceLanguage || 'auto'),
        targetLanguage: (v7Prefs?.targetLanguage || v6Settings?.targetLanguage || 'bn')
      });

      this.storage.setItem(V8_STORAGE_KEYS.PREFS, JSON.stringify(mergedPrefs));
      await this.idb.put(IDB_STORES.USER_PREFERENCES, 'user_prefs', mergedPrefs);

      // 5. Migrate any legacy v6 IndexedDB OCR pages
      const { ocrMigrated } = await this._migrateLegacyV6IndexedDB();

      const status = {
        status: 'completed',
        migratedAt: new Date().toISOString(),
        hadV7: detection.hasV7,
        hadV6: detection.hasV6,
        v7RecordsMigrated,
        wordsMigrated,
        progressMigrated,
        ocrMigrated,
        legacyApiKeyScrubbed,
        message:
          v7RecordsMigrated > 0 || wordsMigrated > 0 || detection.hasV7
            ? `Migrated v7/v6 data safely (${v7RecordsMigrated} records, ${wordsMigrated} words).`
            : 'Fresh v8 installation ready.'
      };
      this.storage.setItem(V8_STORAGE_KEYS.MIGRATION_STATUS, JSON.stringify(status));
      return status;
    } catch (err) {
      const failureStatus = {
        status: 'failed',
        attemptedAt: new Date().toISOString(),
        error: err?.message || 'Migration failed',
        backupAvailable: Boolean(this.storage.getItem(V8_STORAGE_KEYS.MIGRATION_BACKUP))
      };
      try {
        this.storage.setItem(V8_STORAGE_KEYS.MIGRATION_STATUS, JSON.stringify(failureStatus));
      } catch {
        // Ignore
      }
      return failureStatus;
    }
  }

  restoreFromBackup() {
    if (!this.storage) return false;
    const snapshot = readJson(this.storage, V8_STORAGE_KEYS.MIGRATION_BACKUP);
    if (!snapshot?.data) return false;
    for (const [k, v] of Object.entries(snapshot.data)) {
      this.storage.setItem(k, v);
    }
    this.storage.removeItem(V8_STORAGE_KEYS.MIGRATION_STATUS);
    return true;
  }
}

export const migrationManager = new MigrationManager();
