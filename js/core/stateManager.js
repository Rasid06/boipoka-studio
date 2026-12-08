/**
 * BoiPoka Studio v13 — Centralized State Manager
 */

import { DEFAULT_USER_SETTINGS, detectDeviceCapabilities } from '../config/appConfig.js';
import { LANGUAGE_CODES, TRANSLATION_PROFILES } from '../config/constants.js';
import { eventBus } from './eventBus.js';

export function createInitialState() {
  const deviceProfile = detectDeviceCapabilities();
  return {
    // Document state
    activeFormat: 'PDF', // 'PDF' | 'EPUB'
    pdfDoc: null,
    epubBook: null,
    bookOutline: [],
    pdfName: '',
    documentId: '',
    currentPage: 1,
    totalPages: 0,
    scale: 1.25,

    // User preferences
    theme: DEFAULT_USER_SETTINGS.theme,
    accentColor: DEFAULT_USER_SETTINGS.accentColor,
    uiLanguage: DEFAULT_USER_SETTINGS.uiLanguage,
    reduceAnimations: DEFAULT_USER_SETTINGS.reduceAnimations,
    sourceLanguage: DEFAULT_USER_SETTINGS.sourceLanguage, // 'auto' DEFAULT
    sourceVariant: DEFAULT_USER_SETTINGS.sourceVariant,
    targetLanguage: DEFAULT_USER_SETTINGS.targetLanguage, // 'bn' DEFAULT
    targetVariant: DEFAULT_USER_SETTINGS.targetVariant,
    ocrLanguage: DEFAULT_USER_SETTINGS.ocrLanguage,
    translationProfile: TRANSLATION_PROFILES.LITERARY,
    translationMode: DEFAULT_USER_SETTINGS.translationMode,
    literaryStyle: DEFAULT_USER_SETTINGS.literaryStyle,
    thinkingSpeed: DEFAULT_USER_SETTINGS.thinkingSpeed,
    enableAsyncQc: DEFAULT_USER_SETTINGS.enableAsyncQc,
    enableLookupHistory: DEFAULT_USER_SETTINGS.enableLookupHistory,
    model: DEFAULT_USER_SETTINGS.model,
    customModel: '',
    fetchedModels: [],
    nightDimmer: DEFAULT_USER_SETTINGS.nightDimmer,
    bnFontFamily: DEFAULT_USER_SETTINGS.bnFontFamily,
    bnLineHeight: DEFAULT_USER_SETTINGS.bnLineHeight,
    bnLetterSpacing: DEFAULT_USER_SETTINGS.bnLetterSpacing,
    bnParagraphSpacing: DEFAULT_USER_SETTINGS.bnParagraphSpacing,
    readingAlign: DEFAULT_USER_SETTINGS.readingAlign,
    readingWidth: DEFAULT_USER_SETTINGS.readingWidth,
    bnVoiceMode: DEFAULT_USER_SETTINGS.bnVoiceMode,
    bnPitch: DEFAULT_USER_SETTINGS.bnPitch,
    bnVolume: DEFAULT_USER_SETTINGS.bnVolume,
    audioQuality: DEFAULT_USER_SETTINGS.audioQuality,
    enableMediaSession: DEFAULT_USER_SETTINGS.enableMediaSession,
    autoNextPageAudio: DEFAULT_USER_SETTINGS.autoNextPageAudio,
    autoPreTranslateNextPage: DEFAULT_USER_SETTINGS.autoPreTranslateNextPage,
    dailyGoalMinutes: DEFAULT_USER_SETTINGS.dailyGoalMinutes,
    dailyGoalCards: DEFAULT_USER_SETTINGS.dailyGoalCards,
    dailyReminderEnabled: DEFAULT_USER_SETTINGS.dailyReminderEnabled,
    autoScrollSpeed: DEFAULT_USER_SETTINGS.autoScrollSpeed,
    keepScreenAwake: DEFAULT_USER_SETTINGS.keepScreenAwake,
    developerMode: DEFAULT_USER_SETTINGS.developerMode,
    backendBaseUrl: DEFAULT_USER_SETTINGS.backendBaseUrl,
    backendStatus: {
      available: null, // null | true | false
      waking: false,
      configured: false,
      provider: 'gemini',
      defaultModel: DEFAULT_USER_SETTINGS.model,
      message: 'Checking backend proxy...'
    },

    // Document & page language detection state
    detectedDocLanguage: {
      language: LANGUAGE_CODES.UNKNOWN,
      confidence: 0,
      uncertain: true,
      isMixed: false,
      statusText: 'Upload a PDF to auto-detect language',
      perPage: {} // { [pageNum]: DetectionResult }
    },

    // Lookup & selection state
    currentLookup: null,
    lastLookupRequest: null,
    lastSelectionRect: null,
    pendingMobileSelection: null,
    tapWordMode: deviceProfile.isTouch,
    history: [],

    // Wordbook, bookmarks, highlights, notes, flashcards
    savedWords: [],
    savedFilterQuery: '',
    bookmarks: [],
    highlights: [],
    notes: [],
    flashcardDeckOrder: [],
    flashcardIdx: 0,
    isFlashcardFlipped: false,

    // Glossary & TQC state
    glossaryEntries: [],
    consistencyIssues: [],

    // Page AI state
    pageAiActiveAction: 'translate',
    summaryDepth: 'concise',
    lastPageAiRenderedPage: null,
    lastPageAiPlainText: '',
    lastRenderedPageVocab: [],
    lastRenderedSummaryMeta: null,
    bnFontSize: 16,

    // OCR state
    ocr: {
      running: false,
      paused: false,
      activePage: null,
      languageConfig: 'auto', // 'auto' | 'eng' | 'ben' | 'eng+ben'
      completedPages: new Set(),
      pageMetadata: {}, // { [pageNum]: { language, confidence, uncertain, status } }
      queueLength: 0
    },

    // Audio state
    bnVoicePref: 'auto',
    bnSpeed: 1.0,
    bnAutoPlay: false,
    audioState: {
      isPlaying: false,
      activeId: null,
      engine: null,
      currentChunk: 0,
      totalChunks: 0
    },

    // Runtime & device
    deviceProfile,
    ui: {
      tooltipVisible: false,
      activeTab: 'lookup',
      sidebarOpen: true,
      showingLibrary: true,
      zenMode: false,
      splitViewOpen: false,
      autoScrollActive: false
    }
  };
}

class StateManager {
  constructor() {
    this.state = createInitialState();
  }

  getState() {
    return this.state;
  }

  patch(partial, eventName = 'state:changed') {
    Object.assign(this.state, partial);
    eventBus.emit(eventName, { state: this.state, patch: partial });
    return this.state;
  }

  resetDocumentState() {
    this.state.activeFormat = 'PDF';
    this.state.pdfDoc = null;
    this.state.epubBook = null;
    this.state.bookOutline = [];
    this.state.pdfName = '';
    this.state.documentId = '';
    this.state.currentPage = 1;
    this.state.totalPages = 0;
    this.state.lastPageAiRenderedPage = null;
    this.state.detectedDocLanguage = {
      language: LANGUAGE_CODES.UNKNOWN,
      confidence: 0,
      uncertain: true,
      isMixed: false,
      statusText: 'Detecting language...',
      perPage: {}
    };
    this.state.ocr.completedPages = new Set();
    this.state.ocr.pageMetadata = {};
    this.state.consistencyIssues = [];
    eventBus.emit('document:reset', this.state);
  }
}

export const stateManager = new StateManager();
