/**
 * BoiPoka Studio v13 — Fast Streaming Bangla Audiobook Controller
 * Features:
 * 1. 0ms Cached Page Start (from Page AI cache / IndexedDB)
 * 2. ~1-2s Streaming Uncached Start (plain-text SSE + StreamingSentenceDrainer -> immediate Sentence 1 speech)
 * 3. 2-Sentence Parallel Audio Lookahead (via BanglaNeuralPlayer) + Gapless Page N+1 Pre-Translation
 * 4. Sleep Timer (Off, 10 min, 20 min, 30 min, End of Page) with live countdown
 * 5. Browser Media Session API (OS media keys & lock-screen controls)
 */

import { aiProvider } from '../api/aiProvider.js';
import { apiClient } from '../api/apiClient.js';
import { LANGUAGE_CODES } from '../config/constants.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { epubReader } from '../epub/epubReader.js';
import { getLanguageDisplayName, resolveCanonicalSelectionTag } from '../language/languageConfig.js';
import { pageManager } from '../pdf/pageManager.js';
import { sanitizeExtractedText, textExtractor } from '../pdf/textExtractor.js';
import { buildPageAiCacheKey, translationCache } from '../translation/translationCache.js';
import { fetchFreeCloudTranslation } from '../translation/translationService.js';
import { splitTranslationSentences } from '../ui/splitViewUI.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { banglaNeuralPlayer } from '../utils/banglaNeuralPlayer.js';
import { StreamingSentenceDrainer } from './sentenceStreamer.js';

export const SLEEP_TIMER_MODES = [
  { id: 'off', label: 'Off', minutes: 0 },
  { id: '10', label: '10 min', minutes: 10 },
  { id: '20', label: '20 min', minutes: 20 },
  { id: '30', label: '30 min', minutes: 30 },
  { id: 'end_of_page', label: 'End of Page', minutes: null }
];

export class AudiobookController {
  constructor() {
    this.activeSessionId = 0;
    this.isActive = false;
    this.currentPageNum = null;
    this.sentences = [];
    this.currentSentenceIdx = 0;
    this.streamAbortController = null;
    this.pretranslateInFlight = new Set();
    this._startingPlayback = false;

    // Sleep timer state
    this.sleepMode = 'off'; // 'off' | '10' | '20' | '30' | 'end_of_page'
    this.sleepEndsAt = 0;
    this.sleepInterval = null;
  }

  init() {
    eventBus.on('audio:chunkStarted', ({ chunkIndex, activeId }) => {
      if (!this.isActive || activeId !== 'streaming-audiobook') return;
      this.currentSentenceIdx = chunkIndex;
      this._emitSentenceActive();
      this._updateMediaSessionMetadata();
    });

    eventBus.on('audio:stateChanged', (st) => {
      if (!this.isActive || this._startingPlayback) return;
      if (!st.isPlaying && !st.isLoading && !this.streamAbortController) {
        const watchedSession = this.activeSessionId;
        queueMicrotask(() => {
          const latest = stateManager.getState().audioState || {};
          if (
            this.isActive &&
            !this._startingPlayback &&
            this.activeSessionId === watchedSession &&
            !latest.isPlaying &&
            !latest.isLoading &&
            !this.streamAbortController
          ) {
            this.isActive = false;
            eventBus.emit('audiobook:stateChanged', this.getSnapshot());
          }
        });
      } else {
        this._syncMediaSessionPlaybackState(st);
        eventBus.emit('audiobook:stateChanged', this.getSnapshot());
      }
    });
  }

  getSnapshot() {
    const audioSt = stateManager.getState().audioState || {};
    const remainingSec =
      this.sleepEndsAt > Date.now() ? Math.max(0, Math.ceil((this.sleepEndsAt - Date.now()) / 1000)) : 0;
    return {
      isActive: this.isActive,
      isPlaying: Boolean(this.isActive && audioSt.isPlaying && !audioSt.isPaused),
      isPaused: Boolean(this.isActive && audioSt.isPaused),
      isLoading: Boolean(this.isActive && (audioSt.isLoading || Boolean(this.streamAbortController && this.sentences.length === 0))),
      pageNum: this.currentPageNum || stateManager.getState().currentPage || 1,
      sentences: this.sentences,
      sentenceIndex: this.currentSentenceIdx,
      activeSentence: this.sentences[this.currentSentenceIdx] || '',
      sleepMode: this.sleepMode,
      sleepRemainingSec: remainingSec,
      sleepLabel: this.formatSleepBadge(remainingSec)
    };
  }

  formatSleepBadge(remainingSec = 0) {
    if (this.sleepMode === 'off') return 'Sleep: Off';
    if (this.sleepMode === 'end_of_page') return 'Sleep: End of Page';
    const mins = Math.floor(remainingSec / 60);
    const secs = remainingSec % 60;
    return `Sleep ${mins}:${String(secs).padStart(2, '0')}`;
  }

  cycleSleepTimer() {
    const idx = SLEEP_TIMER_MODES.findIndex((m) => m.id === this.sleepMode);
    const next = SLEEP_TIMER_MODES[(idx + 1) % SLEEP_TIMER_MODES.length];
    this.setSleepTimer(next.id);
    return next;
  }

  setSleepTimer(modeId = 'off') {
    if (this.sleepInterval) {
      clearInterval(this.sleepInterval);
      this.sleepInterval = null;
    }
    const mode = SLEEP_TIMER_MODES.find((m) => m.id === String(modeId)) || SLEEP_TIMER_MODES[0];
    this.sleepMode = mode.id;

    if (mode.minutes && mode.minutes > 0) {
      this.sleepEndsAt = Date.now() + mode.minutes * 60 * 1000;
      this.sleepInterval = setInterval(() => {
        const rem = Math.max(0, Math.ceil((this.sleepEndsAt - Date.now()) / 1000));
        eventBus.emit('audiobook:sleepTimerUpdated', this.getSnapshot());
        if (rem <= 0) {
          this.setSleepTimer('off');
          this.stop();
          eventBus.emit('toast', 'Sleep Timer finished — audiobook paused for bedtime');
        }
      }, 1000);
    } else {
      this.sleepEndsAt = 0;
    }

    eventBus.emit('audiobook:sleepTimerUpdated', this.getSnapshot());
    if (mode.id !== 'off') {
      eventBus.emit('toast', `Sleep Timer set: ${mode.label}`);
    }
  }

  stop() {
    this.activeSessionId += 1;
    this.isActive = false;
    if (this.streamAbortController) {
      try {
        this.streamAbortController.abort();
      } catch {
        // Ignore
      }
      this.streamAbortController = null;
    }
    audioPlayer.stop();
    this._clearMediaSession();
    eventBus.emit('audiobook:stateChanged', this.getSnapshot());
  }

  togglePlayPause() {
    const state = stateManager.getState();
    if (!this.isActive) {
      return this.startPage(state.currentPage || 1);
    }
    return audioPlayer.togglePauseResume();
  }

  skipNextSentence() {
    if (!this.isActive) return false;
    return audioPlayer.skipNext();
  }

  skipPrevSentence() {
    if (!this.isActive) return false;
    return audioPlayer.skipPrev();
  }

  async _extractRawPageText(pageNum) {
    const state = stateManager.getState();
    if (state.activeFormat === 'EPUB') {
      return sanitizeExtractedText(epubReader.getChapterText(pageNum));
    }
    if (!state.pdfDoc) return '';
    const ex = await textExtractor.extractPage(state.pdfDoc, state.documentId || state.pdfName, pageNum);
    return ex?.isUsable ? sanitizeExtractedText(ex.text) : '';
  }

  _buildCacheKeyForPage(pageNum, sourceLanguage = 'en') {
    const state = stateManager.getState();
    const targetLanguage = resolveCanonicalSelectionTag(state.targetLanguage || LANGUAGE_CODES.BN, state.targetVariant);
    const forceInstant = state.translationMode === 'basic';
    const modeTag = forceInstant ? 'instant' : `ai:${aiProvider.getActiveModel()}:${state.thinkingSpeed}`;
    return buildPageAiCacheKey({
      documentId: state.documentId,
      pageNum,
      action: 'translate',
      sourceLanguage,
      targetLanguage,
      profile: state.translationProfile,
      depth: state.summaryDepth || 'concise',
      modeTag
    });
  }

  async _findCachedPageTranslation(pageNum) {
    const state = stateManager.getState();
    if (
      state.lastPageAiRenderedPage === pageNum &&
      state.pageAiActiveAction === 'translate' &&
      state.lastPageAiPlainText
    ) {
      return state.lastPageAiPlainText;
    }

    const detLang = state.detectedDocLanguage?.perPage?.[pageNum]?.language || state.detectedDocLanguage?.language || 'en';
    const candidates = Array.from(new Set([detLang, state.sourceLanguage, 'en', 'und']));
    for (const src of candidates) {
      const key = this._buildCacheKeyForPage(pageNum, src);
      const cached = await translationCache.getPageAi(key);
      if (cached?.paragraphs?.length) {
        return cached.paragraphs.join('\n\n');
      }
    }
    return '';
  }

  async startPage(requestedPage = null) {
    const state = stateManager.getState();
    if (!state.pdfDoc && state.activeFormat !== 'EPUB') {
      eventBus.emit('toast', 'Open a PDF or EPUB book first to play Bangla Audiobook');
      return false;
    }

    const pageNum = Math.max(1, Math.min(state.totalPages || 1, Number(requestedPage || state.currentPage) || 1));
    const sessionId = ++this.activeSessionId;

    if (this.streamAbortController) {
      try {
        this.streamAbortController.abort();
      } catch {
        // Ignore
      }
      this.streamAbortController = null;
    }
    audioPlayer.stop();

    this.isActive = true;
    this.currentPageNum = pageNum;
    this.sentences = [];
    this.currentSentenceIdx = 0;
    eventBus.emit('audiobook:stateChanged', this.getSnapshot());
    this._wireMediaSessionHandlers();

    // Background pre-translate Page N+1 if Auto-Next or Pre-Translate is enabled
    if ((state.autoNextPageAudio || state.autoPreTranslateNextPage) && pageNum + 1 <= state.totalPages) {
      this.pretranslatePageInBackground(pageNum + 1).catch(() => {});
    }

    // 1. Check 0ms IndexedDB / In-Memory Cache First!
    const cachedText = await this._findCachedPageTranslation(pageNum);
    if (sessionId !== this.activeSessionId) return false;

    if (cachedText) {
      this.sentences = splitTranslationSentences(cachedText);
      this.currentSentenceIdx = 0;
      this._emitSentenceActive();
      this._startSpeakingSentences(this.sentences, sessionId, pageNum);
      return true;
    }

    // 2. Uncached Page: Extract raw page text & stream plain-text sentences for ~1-2s first speech!
    const rawSourceText = await this._extractRawPageText(pageNum);
    if (sessionId !== this.activeSessionId) return false;

    if (!rawSourceText) {
      this.isActive = false;
      eventBus.emit('audiobook:stateChanged', this.getSnapshot());
      eventBus.emit('toast', {
        message: `Page ${pageNum} has no selectable text yet — run OCR first.`,
        type: 'warning'
      });
      return false;
    }

    const targetLang = resolveCanonicalSelectionTag(state.targetLanguage || LANGUAGE_CODES.BN, state.targetVariant);
    const tgtName = getLanguageDisplayName(targetLang, true);
    const ctrl = new AbortController();
    this.streamAbortController = ctrl;
    const drainer = new StreamingSentenceDrainer();
    let playbackStarted = false;
    let prevAccumLen = 0;

    const handleNewSentences = (newSents) => {
      if (!newSents.length || sessionId !== this.activeSessionId) return;
      this.sentences.push(...newSents);
      if (!playbackStarted) {
        playbackStarted = true;
        this.currentSentenceIdx = 0;
        this._emitSentenceActive();
        this._startSpeakingSentences(newSents, sessionId, pageNum);
      } else {
        banglaNeuralPlayer.appendChunks(newSents);
        eventBus.emit('audiobook:stateChanged', this.getSnapshot());
      }
    };

    try {
      await apiClient.streamGenerate(
        {
          model: 'gemini-3.5-flash-lite',
          thinkingSpeed: 'fast',
          systemInstruction: `You are a master literary audiobook translator for BoiPoka Studio v13. Translate the text directly into smooth, natural spoken ${tgtName} [${targetLang}] sentences suitable for aloud narration. Output plain text only (no JSON, no markdown headings, no commentary). End every Bangla sentence cleanly with "।" or "?" or "!".`,
          userPrompt: rawSourceText.slice(0, 4200),
          temperature: 0.25
        },
        (accumulated, delta) => {
          if (sessionId !== this.activeSessionId) return;
          const piece = delta || accumulated.slice(prevAccumLen);
          prevAccumLen = accumulated.length;
          const ready = drainer.push(piece);
          handleNewSentences(ready);
        },
        ctrl.signal
      );

      if (sessionId !== this.activeSessionId) return false;
      const tail = drainer.flush();
      handleNewSentences(tail);
    } catch (err) {
      if (err?.name === 'AbortError' || sessionId !== this.activeSessionId) return false;
      // Seamless sentence-by-sentence Instant Cloud fallback when Gemini backend is unconfigured/offline
      const srcSentences = splitTranslationSentences(rawSourceText).slice(0, 12);
      for (const s of srcSentences) {
        if (sessionId !== this.activeSessionId) return false;
        const tr = await fetchFreeCloudTranslation(s, 'auto', targetLang);
        if (tr) handleNewSentences([tr.trim()]);
      }
    } finally {
      if (this.streamAbortController === ctrl) {
        this.streamAbortController = null;
      }
    }

    // Persist streamed translation to IndexedDB Page AI cache in background
    if (this.sentences.length > 0 && sessionId === this.activeSessionId) {
      const paragraphs = [this.sentences.join(' ')];
      const cacheKey = this._buildCacheKeyForPage(
        pageNum,
        state.detectedDocLanguage?.perPage?.[pageNum]?.language || 'en'
      );
      const dataPayload = {
        title: `Page ${pageNum}`,
        paragraphs
      };
      translationCache.setPageAi(cacheKey, dataPayload).catch(() => {});
      state.lastPageAiRenderedPage = pageNum;
      state.lastPageAiPlainText = paragraphs[0];
      eventBus.emit('pageAi:result', {
        action: 'translate',
        pageNum,
        sourceLanguage: 'en',
        targetLanguage: targetLang,
        data: dataPayload
      });
    } else if (!playbackStarted) {
      this.isActive = false;
      eventBus.emit('audiobook:stateChanged', this.getSnapshot());
      eventBus.emit('toast', { message: 'Audiobook translation unavailable offline.', type: 'error' });
      return false;
    }

    return true;
  }

  _startSpeakingSentences(initialSentences, sessionId, pageNum) {
    const state = stateManager.getState();
    const onPageFinished = () => {
      if (sessionId !== this.activeSessionId) return;
      if (this.sleepMode === 'end_of_page') {
        this.setSleepTimer('off');
        this.stop();
        eventBus.emit('toast', 'Sleep Timer: Stopped at End of Page');
        return;
      }
      if (stateManager.getState().autoNextPageAudio && pageNum < stateManager.getState().totalPages) {
        const nextPage = pageNum + 1;
        pageManager.scrollToPage(nextPage, 'smooth', { keepAudio: true });
        this.startPage(nextPage);
        return;
      }
      this.isActive = false;
      this._clearMediaSession();
      eventBus.emit('audiobook:stateChanged', this.getSnapshot());
    };

    this._startingPlayback = true;
    try {
      audioPlayer.speakBanglaChunks(initialSentences, {
        id: 'streaming-audiobook',
        rateOverride: state.bnSpeed,
        onDone: onPageFinished
      });
    } finally {
      this._startingPlayback = false;
    }
    this._updateMediaSessionMetadata();
    eventBus.emit('audiobook:stateChanged', this.getSnapshot());
  }

  async pretranslatePageInBackground(pageNum) {
    const state = stateManager.getState();
    if (!state.documentId || pageNum > state.totalPages) return;
    const inflightKey = `${state.documentId}:${pageNum}`;
    if (this.pretranslateInFlight.has(inflightKey)) return;
    const existing = await this._findCachedPageTranslation(pageNum);
    if (existing) return;

    this.pretranslateInFlight.add(inflightKey);
    try {
      const raw = await this._extractRawPageText(pageNum);
      if (!raw) return;
      const targetLang = resolveCanonicalSelectionTag(state.targetLanguage || LANGUAGE_CODES.BN, state.targetVariant);
      const tgtName = getLanguageDisplayName(targetLang, true);
      const res = await apiClient.generate({
        model: 'gemini-3.5-flash-lite',
        thinkingSpeed: 'fast',
        systemInstruction: `Translate into natural literary ${tgtName} [${targetLang}] sentences for audiobook narration. Output plain text only.`,
        userPrompt: raw.slice(0, 3800),
        temperature: 0.25
      });
      if (res?.text) {
        const key = this._buildCacheKeyForPage(pageNum, 'en');
        await translationCache.setPageAi(key, {
          title: `Page ${pageNum}`,
          paragraphs: [res.text.trim()]
        });
      }
    } catch {
      // Background pre-translation is best-effort
    } finally {
      this.pretranslateInFlight.delete(inflightKey);
    }
  }

  _emitSentenceActive() {
    const snap = this.getSnapshot();
    eventBus.emit('audiobook:sentenceActive', {
      pageNum: snap.pageNum,
      sentenceIndex: snap.sentenceIndex,
      sentenceText: snap.activeSentence,
      sentences: snap.sentences
    });
    eventBus.emit('audiobook:stateChanged', snap);
  }

  _wireMediaSessionHandlers() {
    const state = stateManager.getState();
    if (state.enableMediaSession === false) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => audioPlayer.resume());
      navigator.mediaSession.setActionHandler('pause', () => audioPlayer.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => this.skipPrevSentence());
      navigator.mediaSession.setActionHandler('nexttrack', () => this.skipNextSentence());
      navigator.mediaSession.setActionHandler('stop', () => this.stop());
    } catch {
      // Some browsers support a subset of MediaSession actions
    }
  }

  _updateMediaSessionMetadata() {
    const state = stateManager.getState();
    if (state.enableMediaSession === false) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') {
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `Page ${this.currentPageNum || state.currentPage} • ${state.pdfName || 'BoiPoka Audiobook'}`,
        artist: 'BoiPoka Studio v13 Bangla Audiobook',
        album: this.sentences[this.currentSentenceIdx]?.slice(0, 90) || 'BoiPoka Studio v13'
      });
    } catch {
      // Ignore
    }
  }

  _syncMediaSessionPlaybackState(audioSt) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = !audioSt?.isPlaying
        ? 'none'
        : audioSt.isPaused
          ? 'paused'
          : 'playing';
    } catch {
      // Ignore
    }
  }

  _clearMediaSession() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = 'none';
    } catch {
      // Ignore
    }
  }
}

export const audiobookController = new AudiobookController();
