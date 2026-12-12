/**
 * BoiPoka Studio v13 — Gapless Bangladeshi Bengali Neural TTS Player
 * Fetches MP3 chunks from POST /api/tts with 1-chunk look-ahead pre-fetching,
 * AbortController cancellation, URL.revokeObjectURL cleanup, pause/resume/skip,
 * and automatic SpeechSynthesis fallback when offline.
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { TtsCircuitBreaker, ttsCircuitBreaker } from '../audio/ttsCircuitBreaker.js';
import { prepareBanglaForTTS } from './banglaTtsPrep.js';

export const NEURAL_BANGLA_VOICES = [
  { id: 'bn-BD-NabanitaNeural', label: 'নবনীতা (বাংলাদেশ - নারী)', shortLabel: 'নবনীতা' },
  { id: 'bn-BD-PradeepNeural', label: 'প্রদীপ (বাংলাদেশ - পুরুষ)', shortLabel: 'প্রদীপ' },
  { id: 'bn-IN-TanishaaNeural', label: 'তানিশা (কলকাতা - নারী)', shortLabel: 'তানিশা' },
  { id: 'bn-IN-BashkarNeural', label: 'ভাস্কর (কলকাতা - পুরুষ)', shortLabel: 'ভাস্কর' }
];

export const DEFAULT_BANGLA_NEURAL_VOICE = 'bn-BD-NabanitaNeural';
export const DEFAULT_STORYTELLING_SPEED = 0.94;
export const VOICE_PREF_STORAGE_KEY = 'boipoka_v10_bn_neural_voice';

export function resolveNeuralVoiceId(pref) {
  const valid = new Set(NEURAL_BANGLA_VOICES.map((v) => v.id));
  if (valid.has(pref)) return pref;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const stored = window.localStorage.getItem(VOICE_PREF_STORAGE_KEY);
      if (valid.has(stored)) return stored;
    } catch {
      // Ignore storage restrictions
    }
  }
  return DEFAULT_BANGLA_NEURAL_VOICE;
}

export function speedMultiplierToEdgeRate(speed = DEFAULT_STORYTELLING_SPEED) {
  const num = Number(speed);
  const clampedSpeed = Number.isFinite(num) ? Math.max(0.75, Math.min(1.4, num)) : DEFAULT_STORYTELLING_SPEED;
  const pct = Math.max(-25, Math.min(40, Math.round((clampedSpeed - 1) * 100)));
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

export class BanglaNeuralPlayer {
  constructor(options = {}) {
    this._fetchFn = options.fetchFn || ((url, init) => fetch(url, init));
    this._createAudioFn = options.createAudioFn || ((src) => new Audio(src));
    this._revokeUrlFn = options.revokeUrlFn || ((url) => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function' && url) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore
        }
      }
    });
    this._createUrlFn = options.createUrlFn || ((blob) => URL.createObjectURL(blob));
    this._circuitBreaker = options.circuitBreaker || new TtsCircuitBreaker();

    this._sessionId = 0;
    this._chunks = [];
    this._currentIdx = 0;
    this._options = {};
    this._audioEl = null;
    this._currentUrl = null;
    this._controllers = new Set();
    this._prefetchPromises = new Map(); // idx -> Promise<{ url, blob }>
    this._objectUrls = new Set();
    this._fallbackMode = false;
    this._fallbackHandler = null;
  }

  _updateAudioState(patch = {}) {
    const state = stateManager.getState();
    state.audioState = {
      isPlaying: false,
      isLoading: false,
      isPaused: false,
      activeId: null,
      engine: null,
      currentChunk: 0,
      totalChunks: 0,
      ...state.audioState,
      ...patch
    };
    eventBus.emit('audio:stateChanged', state.audioState);
  }

  _revokeTrackedUrl(url) {
    if (!url) return;
    if (this._objectUrls.has(url)) {
      this._objectUrls.delete(url);
    }
    this._revokeUrlFn(url);
  }

  _releaseAudioEl() {
    if (this._audioEl) {
      try {
        this._audioEl.onended = null;
        this._audioEl.onerror = null;
        this._audioEl.pause();
        this._audioEl.src = '';
      } catch {
        // Ignore
      }
      this._audioEl = null;
    }
    if (this._currentUrl) {
      this._revokeTrackedUrl(this._currentUrl);
      this._currentUrl = null;
    }
  }

  _abortAllFetchesAndUrls() {
    for (const ctrl of this._controllers) {
      try {
        ctrl.abort();
      } catch {
        // Ignore
      }
    }
    this._controllers.clear();
    this._prefetchPromises.clear();
    for (const url of Array.from(this._objectUrls)) {
      this._revokeUrlFn(url);
    }
    this._objectUrls.clear();
  }

  stop() {
    this._sessionId += 1;
    this._releaseAudioEl();
    this._abortAllFetchesAndUrls();
    this._chunks = [];
    this._currentIdx = 0;
    this._fallbackMode = false;
    this._fallbackHandler = null;
    this._updateAudioState({
      isPlaying: false,
      isLoading: false,
      isPaused: false,
      activeId: null,
      engine: null,
      currentChunk: 0,
      totalChunks: 0
    });
  }

  pause() {
    if (!this._audioEl) return false;
    try {
      this._audioEl.pause();
      this._updateAudioState({ isPaused: true, isPlaying: true });
      return true;
    } catch {
      return false;
    }
  }

  async resume() {
    if (!this._audioEl) return false;
    try {
      await this._audioEl.play();
      this._updateAudioState({ isPaused: false, isPlaying: true });
      return true;
    } catch {
      return false;
    }
  }

  togglePauseResume() {
    const st = stateManager.getState().audioState;
    if (!st?.isPlaying) return false;
    if (st.isPaused) return this.resume();
    return this.pause();
  }

  async skipNext() {
    if (!this._chunks.length) return false;
    const nextIdx = this._currentIdx + 1;
    if (nextIdx >= this._chunks.length) {
      this.stop();
      this._options.onDone?.();
      return false;
    }
    return this._playChunkAt(nextIdx, this._sessionId);
  }

  async skipPrev() {
    if (!this._chunks.length) return false;
    const prevIdx = Math.max(0, this._currentIdx - 1);
    return this._playChunkAt(prevIdx, this._sessionId);
  }

  _fetchChunk(idx, sessionId) {
    if (this._prefetchPromises.has(idx)) {
      return this._prefetchPromises.get(idx);
    }

    const state = stateManager.getState();
    const base = (state.backendBaseUrl || '/api').replace(/\/+$/, '');
    const urlEndpoint = `${base}/tts`;
    const voice = this._options.voiceOverride || resolveNeuralVoiceId(state.bnVoicePref);
    const speed = Number(this._options.rateOverride || state.bnSpeed) || DEFAULT_STORYTELLING_SPEED;
    const rate = speedMultiplierToEdgeRate(speed);
    const chunkText = this._chunks[idx];

    const ctrl = new AbortController();
    this._controllers.add(ctrl);

    const promise = (async () => {
      try {
        const res = await this._fetchFn(urlEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: chunkText,
            voice,
            rate,
            pitch: '+0Hz'
          }),
          signal: ctrl.signal
        });
        if (!res.ok) {
          const err = new Error(`Neural TTS HTTP ${res.status}`);
          err.status = res.status;
          if (res.status === 404 || res.status === 410 || res.status === 501) {
            this._circuitBreaker.recordFailure(err);
          }
          throw err;
        }
        this._circuitBreaker.recordSuccess();
        const blob = await res.blob();
        if (!blob || blob.size === 0) {
          throw new Error('Neural TTS returned empty blob');
        }
        if (sessionId !== this._sessionId) {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const objUrl = this._createUrlFn(blob);
        this._objectUrls.add(objUrl);
        return { url: objUrl, blob, voice, rate };
      } finally {
        this._controllers.delete(ctrl);
      }
    })();

    this._prefetchPromises.set(idx, promise);
    return promise;
  }

  _prefetchNext(nextIdx, sessionId) {
    if (sessionId !== this._sessionId) return;
    // 2-Sentence Parallel Audio Lookahead Prefetch for zero dead silence between sentences
    for (let offset = 0; offset < 2; offset++) {
      const targetIdx = nextIdx + offset;
      if (targetIdx >= this._chunks.length) break;
      this._fetchChunk(targetIdx, sessionId).catch(() => {
        // Handled lazily if playback advances to targetIdx
      });
    }
  }

  async _playChunkAt(idx, sessionId) {
    if (sessionId !== this._sessionId) return false;
    if (idx >= this._chunks.length) {
      const onDone = this._options.onDone;
      this.stop();
      if (typeof onDone === 'function') onDone();
      return true;
    }

    this._currentIdx = idx;
    this._releaseAudioEl();

    const voice = this._options.voiceOverride || resolveNeuralVoiceId(stateManager.getState().bnVoicePref);
    const meta = NEURAL_BANGLA_VOICES.find((v) => v.id === voice);
    const engineLabel = meta ? `Neural • ${meta.shortLabel} (${voice})` : `Neural • ${voice}`;

    this._updateAudioState({
      isPlaying: true,
      isLoading: idx === 0,
      isPaused: false,
      activeId: this._options.id || 'generic-bn',
      engine: engineLabel,
      currentChunk: idx + 1,
      totalChunks: this._chunks.length
    });

    try {
      const clip = await this._fetchChunk(idx, sessionId);
      if (sessionId !== this._sessionId) return false;

      // Consume prefetched entry and assign object URL as active playback URL
      this._prefetchPromises.delete(idx);
      this._currentUrl = clip.url;

      const audio = this._createAudioFn(clip.url);
      this._audioEl = audio;

      this._updateAudioState({
        isPlaying: true,
        isLoading: false,
        isPaused: false,
        currentChunk: idx + 1,
        totalChunks: this._chunks.length
      });
      eventBus.emit('audio:chunkStarted', {
        chunkIndex: idx,
        totalChunks: this._chunks.length,
        activeId: this._options.id || 'generic-bn'
      });

      if (idx === 0 && typeof this._options.onEngineResolved === 'function') {
        this._options.onEngineResolved(engineLabel);
      }

      // Immediately pre-fetch chunk i + 1 in background as soon as chunk i starts playing
      this._prefetchNext(idx + 1, sessionId);

      audio.onended = () => {
        if (sessionId === this._sessionId) {
          this._playChunkAt(idx + 1, sessionId);
        }
      };

      audio.onerror = () => {
        if (sessionId !== this._sessionId) return;
        this._triggerOfflineFallback(idx, sessionId);
      };

      const playRes = audio.play();
      if (playRes && typeof playRes.catch === 'function') {
        playRes.catch((err) => {
          if (sessionId !== this._sessionId) return;
          if (err?.name === 'NotAllowedError') {
            this.stop();
            eventBus.emit('toast', { message: 'Audio playback blocked by browser autoplay policy.', type: 'error' });
          } else {
            this._triggerOfflineFallback(idx, sessionId);
          }
        });
      }
      return true;
    } catch (err) {
      if (err?.name === 'AbortError' || sessionId !== this._sessionId) return false;
      return this._triggerOfflineFallback(idx, sessionId);
    }
  }

  _triggerOfflineFallback(startIdx, sessionId) {
    if (sessionId !== this._sessionId) return false;
    const chunksCopy = [...this._chunks];
    const optsCopy = { ...this._options };
    const fallbackFn = this._fallbackHandler;
    this.stop();
    eventBus.emit('toast', { message: 'Neural voice offline — using browser fallback', type: 'warning' });
    if (typeof fallbackFn === 'function') {
      return fallbackFn(chunksCopy, startIdx, optsCopy);
    }
    return false;
  }

  appendChunks(extraChunks = []) {
    const clean = (Array.isArray(extraChunks) ? extraChunks : [])
      .map((c) => String(c || '').trim())
      .filter(Boolean);
    if (!clean.length) return;
    if (this._fallbackMode && typeof this._appendFallbackChunks === 'function') {
      this._appendFallbackChunks(clean);
      return;
    }
    this._chunks.push(...clean);
    this._updateAudioState({ totalChunks: this._chunks.length });
    this._prefetchNext(this._currentIdx + 1, this._sessionId);
  }

  async playChunks(rawChunks = [], options = {}, fallbackHandler = null) {
    const chunks = (Array.isArray(rawChunks) ? rawChunks : [])
      .map((c) => String(c || '').trim())
      .filter(Boolean);
    if (chunks.length === 0) {
      eventBus.emit('toast', 'No Bangla text to play');
      return false;
    }

    this.stop();
    const state = stateManager.getState();
    if (this._circuitBreaker.isOpen() || state.bnVoiceMode === 'browser') {
      if (typeof fallbackHandler === 'function') {
        const dynamicChunks = [...chunks];
        this._fallbackMode = true;
        this._appendFallbackChunks = (more) => {
          dynamicChunks.push(...more);
        };
        return fallbackHandler(dynamicChunks, 0, options);
      }
      return false;
    }

    const sessionId = this._sessionId;
    this._chunks = [...chunks];
    this._currentIdx = 0;
    this._options = options;
    this._fallbackHandler = fallbackHandler;

    return this._playChunkAt(0, sessionId);
  }

  async play(text, options = {}, fallbackHandler = null) {
    const chunks = prepareBanglaForTTS(text);
    if (chunks.length === 0) {
      eventBus.emit('toast', 'No Bangla text to play');
      return false;
    }
    return this.playChunks(chunks, options, fallbackHandler);
  }
}

export const banglaNeuralPlayer = new BanglaNeuralPlayer({ circuitBreaker: ttsCircuitBreaker });
