/**
 * BoiPoka Studio v13 — Application Entry Point
 * Initializes UI controls synchronously on DOMContentLoaded so buttons, language selectors,
 * PDF upload, and Sample Book are interactive immediately without waiting on IndexedDB.
 */

import { apiClient } from './api/apiClient.js';
import { applyDeviceProfileClasses } from './config/appConfig.js';
import { lifecycleManager } from './core/lifecycleManager.js';
import { stateManager } from './core/stateManager.js';
import { ocrManager } from './ocr/ocrManager.js';
import { initPdfWorker } from './pdf/pdfManager.js';
import { epubReader } from './epub/epubReader.js';
import { pdfRenderer } from './pdf/pdfRenderer.js';
import { bookStore } from './library/bookStore.js';
import { readingStats } from './library/readingStats.js';
import { database } from './storage/database.js';
import { migrationManager } from './storage/migrationManager.js';
import { applyPreferencesToState, settingsManager } from './storage/settingsManager.js';
import { translationCache } from './translation/translationCache.js';
import { appUI } from './ui/appUI.js';
import { languageUI } from './ui/languageUI.js';
import { qualityUI } from './ui/qualityUI.js';
import { settingsUI } from './ui/settingsUI.js';
import { translationUI } from './ui/translationUI.js';
import { audioPlayer } from './utils/audioPlayer.js';
import { perfMonitor } from './utils/performance.js';

async function hydrateAsyncData() {
  const state = stateManager.getState();

  try {
    const migrationStatus = await migrationManager.run();
    const prefs = await settingsManager.load();
    applyPreferencesToState(state, prefs);

    appUI.applyTheme(state.theme, { skipSave: true });
    appUI.applyAccentColor(state.accentColor, { skipSave: true });
    appUI.applyTranslationMode(state.translationMode);
    languageUI.syncControlsFromState();
    languageUI.renderLanguageStatus();
    qualityUI.syncControls();

    const savedWords = await database.getAllWordbookEntries();
    if (Array.isArray(savedWords) && savedWords.length > 0) {
      state.savedWords = savedWords;
      appUI.resetFlashcardOrder(false);
      appUI.renderSavedWords();
      translationUI.syncSaveButtonsState();
    }

    const savedHistory = await database.getHistory();
    if (Array.isArray(savedHistory) && savedHistory.length > 0) {
      state.history = savedHistory;
      translationUI.renderRecentHistory();
    }

    const savedFlashcard = await database.getFlashcardState();
    if (savedFlashcard?.starterSm2ById && typeof savedFlashcard.starterSm2ById === 'object') {
      appUI.starterSm2ById = savedFlashcard.starterSm2ById;
    }
    const { deck } = appUI._getActiveDeck();
    if (savedFlashcard && savedFlashcard.deckLength === deck.length) {
      if (
        Array.isArray(savedFlashcard.flashcardDeckOrder) &&
        savedFlashcard.flashcardDeckOrder.length === deck.length
      ) {
        state.flashcardDeckOrder = savedFlashcard.flashcardDeckOrder;
      }
      if (Number.isInteger(savedFlashcard.flashcardIdx)) {
        state.flashcardIdx = Math.max(0, Math.min(deck.length - 1, savedFlashcard.flashcardIdx));
      }
    }
    appUI.renderFlashcards();
    await Promise.all([bookStore.hydrate(), readingStats.hydrate()]);

    if (
      migrationStatus?.status === 'completed' &&
      (migrationStatus.v7RecordsMigrated > 0 ||
        migrationStatus.wordsMigrated > 0 ||
        migrationStatus.legacyApiKeyScrubbed)
    ) {
      appUI.showToast(migrationStatus.message);
    } else if (migrationStatus?.status === 'failed') {
      appUI.showToast({ message: 'Migration warning: backup preserved safely.', type: 'error' });
    }
  } catch (err) {
    console.warn('[BoiPoka] Async hydration warning:', err);
  }

  translationCache.hydrate().catch(() => {});
  apiClient.checkHealth().catch(() => {});
}

function bootstrap() {
  if (typeof window !== 'undefined') {
    if (window.__BOIPOKA_BOOTED__) return;
    window.__BOIPOKA_BOOTED__ = true;
  }

  const state = stateManager.getState();
  applyDeviceProfileClasses(state.deviceProfile);
  initPdfWorker();
  lifecycleManager.attachUnloadListeners();

  lifecycleManager.registerCleanup(() => {
    audioPlayer.stop();
    ocrManager.terminate();
    pdfRenderer.cleanup();
    epubReader.cleanup();
  });

  // Load synchronous local preferences first so UI renders immediately with zero async delay
  try {
    const localPrefs = settingsManager.loadLocal();
    applyPreferencesToState(state, localPrefs);
  } catch {
    // Keep defaults
  }

  appUI.init();

  if (typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined' && 'onvoiceschanged' in window.speechSynthesis) {
    window.speechSynthesis.onvoiceschanged = () => {
      settingsUI.populateBanglaVoiceSelect();
    };
  }

  perfMonitor.markInitialLoad();

  // Run migration, IndexedDB loading, cache hydration, and backend health check in background
  hydrateAsyncData();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
}
