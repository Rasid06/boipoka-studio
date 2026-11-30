/**
 * BoiPoka Studio v7 — Document-Specific Glossary & Terminology Manager
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { canonicalizeLanguageTag } from '../config/languageRegistry.js';
import { database } from '../storage/database.js';
import { hashString } from '../utils/helpers.js';

export class GlossaryManager {
  createEntry({
    id = null,
    documentId = 'global',
    sourceTerm,
    targetTerm,
    sourceLanguage = 'en',
    targetLanguage = 'bn',
    definition = '',
    notes = '',
    approved = true,
    locked = false,
    createdAt = null
  }) {
    const cleanSource = String(sourceTerm || '').trim();
    const cleanTarget = String(targetTerm || '').trim();
    if (!cleanSource || !cleanTarget) {
      throw new Error('Both source term and preferred target translation are required.');
    }
    const canonSrc = canonicalizeLanguageTag(sourceLanguage);
    const canonTgt = canonicalizeLanguageTag(targetLanguage);
    const nowIso = new Date().toISOString();
    return {
      id: id || `gl_${hashString(`${documentId}|${canonSrc}|${canonTgt}|${cleanSource.toLowerCase()}`)}`,
      documentId: documentId || 'global',
      sourceTerm: cleanSource,
      targetTerm: cleanTarget,
      sourceLanguage: canonSrc,
      targetLanguage: canonTgt,
      definition: String(definition || '').trim(),
      notes: String(notes || '').trim(),
      approved: Boolean(approved),
      locked: Boolean(locked),
      createdAt: createdAt || nowIso,
      updatedAt: nowIso
    };
  }

  async addOrUpdate(input, persist = true) {
    const state = stateManager.getState();
    const existing = state.glossaryEntries.find(
      (e) =>
        e.id === input.id ||
        (e.sourceTerm.toLowerCase() === String(input.sourceTerm || '').trim().toLowerCase() &&
          e.sourceLanguage === (input.sourceLanguage || 'en') &&
          e.targetLanguage === (input.targetLanguage || state.targetLanguage) &&
          e.documentId === (input.documentId || state.documentId || 'global'))
    );

    // Protect locked entries from automatic non-user overwrites
    if (existing?.locked && input.isAutomated) {
      return existing;
    }

    const entry = this.createEntry({
      ...existing,
      ...input,
      documentId: input.documentId || state.documentId || 'global'
    });

    const idx = state.glossaryEntries.findIndex((e) => e.id === entry.id);
    if (idx !== -1) {
      state.glossaryEntries[idx] = entry;
    } else {
      state.glossaryEntries.unshift(entry);
    }

    if (persist) {
      await database.saveGlossaryEntry(entry);
    }
    eventBus.emit('glossary:updated', state.glossaryEntries);
    return entry;
  }

  async remove(id, persist = true) {
    const state = stateManager.getState();
    state.glossaryEntries = state.glossaryEntries.filter((e) => e.id !== id);
    if (persist) {
      await database.deleteGlossaryEntry(id);
    }
    eventBus.emit('glossary:updated', state.glossaryEntries);
  }

  async toggleApprove(id) {
    const state = stateManager.getState();
    const entry = state.glossaryEntries.find((e) => e.id === id);
    if (!entry) return null;
    entry.approved = !entry.approved;
    entry.updatedAt = new Date().toISOString();
    await database.saveGlossaryEntry(entry);
    eventBus.emit('glossary:updated', state.glossaryEntries);
    return entry;
  }

  async toggleLock(id) {
    const state = stateManager.getState();
    const entry = state.glossaryEntries.find((e) => e.id === id);
    if (!entry) return null;
    entry.locked = !entry.locked;
    if (entry.locked) entry.approved = true;
    entry.updatedAt = new Date().toISOString();
    await database.saveGlossaryEntry(entry);
    eventBus.emit('glossary:updated', state.glossaryEntries);
    return entry;
  }

  /**
   * Find approved glossary entries whose sourceTerm appears in the given source text,
   * strictly matching the requested targetLanguage (never mixing Bangla and English entries).
   */
  findMatchingTerms(sourceText, { sourceLanguage = null, targetLanguage = 'bn', documentId = null, entries = null } = {}) {
    const text = String(sourceText || '');
    if (!text) return [];
    const list = entries || stateManager.getState().glossaryEntries || [];
    const lowerText = text.toLowerCase();

    const canonSrc = sourceLanguage ? canonicalizeLanguageTag(sourceLanguage) : null;
    const canonTgt = canonicalizeLanguageTag(targetLanguage);

    return list.filter((entry) => {
      if (!entry.approved) return false;
      if (canonicalizeLanguageTag(entry.targetLanguage) !== canonTgt) return false;
      if (canonSrc && canonSrc !== 'auto' && canonSrc !== 'mixed' && canonSrc !== 'und' && canonicalizeLanguageTag(entry.sourceLanguage) !== canonSrc) {
        return false;
      }
      if (documentId && entry.documentId !== 'global' && entry.documentId !== documentId) {
        return false;
      }
      const term = entry.sourceTerm.trim();
      if (!term) return false;
      // Word boundary match for ASCII terms, substring match for Bengali terms
      if (/^[A-Za-z0-9\s'-]+$/.test(term)) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${escaped}\\b`, 'i').test(text);
      }
      return lowerText.includes(term.toLowerCase());
    });
  }

  exportJson(entries = null) {
    const list = entries || stateManager.getState().glossaryEntries || [];
    return JSON.stringify(list, null, 2);
  }

  async importJson(jsonString, documentId = null) {
    const parsed = JSON.parse(jsonString);
    if (!Array.isArray(parsed)) {
      throw new Error('Glossary JSON must be an array of entries.');
    }
    let imported = 0;
    for (const raw of parsed) {
      if (!raw?.sourceTerm || !raw?.targetTerm) continue;
      await this.addOrUpdate({
        ...raw,
        documentId: documentId || raw.documentId || stateManager.getState().documentId || 'global'
      });
      imported += 1;
    }
    return imported;
  }
}

export const glossaryManager = new GlossaryManager();
