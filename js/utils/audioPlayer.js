/**
 * BoiPoka Studio v7 — Bilingual Audio Engine (English + Multi-Tier Bengali TTS)
 * Preserves v6 Neural Browser TTS + Cloud Bangla TTS Fallback + Preloading + Keep-Alive
 */

import { canonicalizeLanguageTag, getRegistryEntry } from '../config/languageRegistry.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';

export function matchSpeechSynthesisVoice(voices = [], canonicalTag = 'en') {
  if (!Array.isArray(voices) || voices.length === 0) return null;
  const normTarget = String(canonicalTag || 'en').toLowerCase();
  const basePrefix = normTarget.split('-')[0];

  // Exact BCP 47 tag match first (handling zh-Hans -> zh-CN / zh-TW mapping)
  const exactTargets = [normTarget];
  if (normTarget === 'zh-hans') exactTargets.push('zh-cn');
  if (normTarget === 'zh-hant') exactTargets.push('zh-tw', 'zh-hk');

  const exact = voices.find((v) => {
    const vl = String(v.lang || '').toLowerCase().replace(/_/g, '-');
    return exactTargets.includes(vl);
  });
  if (exact) return exact;

  return (
    voices.find((v) => {
      const vl = String(v.lang || '').toLowerCase().replace(/_/g, '-');
      return vl === basePrefix || vl.startsWith(`${basePrefix}-`);
    }) || null
  );
}

class AudioPlayer {
  constructor() {
    this._internal = {
      sessionId: 0,
      currentAudioEl: null,
      preloadedAudioEl: null,
      preloadedChunkIdx: -1,
      keepAliveTimer: null,
      onProgress: null
    };
  }

  getAvailableBanglaVoices() {
    if (typeof window === 'undefined' || typeof window.speechSynthesis === 'undefined') return [];
    const allVoices = window.speechSynthesis.getVoices() || [];
    const bnVoices = allVoices.filter((v) => {
      const lang = (v.lang || '').toLowerCase();
      const name = (v.name || '').toLowerCase();
      return lang.startsWith('bn') || name.includes('bengali') || name.includes('bangla');
    });

    const scoreVoice = (v) => {
      const lang = (v.lang || '').toLowerCase();
      const name = (v.name || '').toLowerCase();
      const isEdgeNeural =
        name.includes('nabanita') ||
        name.includes('pradeep') ||
        name.includes('tanishaa') ||
        name.includes('bashkar');
      const isNatural =
        isEdgeNeural || name.includes('natural') || name.includes('online') || name.includes('neural');
      const isGoogle = name.includes('google');
      if (isEdgeNeural && lang.includes('bn-bd')) return 120;
      if (isEdgeNeural) return 110;
      if (lang.includes('bn-bd') && isNatural) return 100;
      if (lang.includes('bn-bd')) return 85;
      if (lang.includes('bn-in') && isNatural) return 75;
      if (isGoogle) return 65;
      if (lang.includes('bn-in')) return 50;
      return isNatural ? 40 : 20;
    };

    return bnVoices.sort((a, b) => scoreVoice(b) - scoreVoice(a));
  }

  resolveBanglaVoice() {
    const pref = stateManager.getState().bnVoicePref;
    if (pref === 'cloud') return null;
    const voices = this.getAvailableBanglaVoices();
    if (voices.length === 0) return null;
    if (pref === 'auto') return voices[0];
    return voices.find((v) => (v.voiceURI || v.name) === pref) || voices[0];
  }

  chunkText(text, maxLen = 165) {
    const cleaned = String(text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim();
    if (!cleaned) return [];

    const rawSentences = cleaned
      .split(/(?<=[।?!.\n])\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    const chunks = [];
    for (const sentence of rawSentences) {
      if (sentence.length <= maxLen) {
        chunks.push(sentence);
        continue;
      }
      const subParts = sentence.split(/(?<=[,;—–-])\s*/).filter(Boolean);
      let buffer = '';
      for (const part of subParts) {
        if (part.length > maxLen) {
          if (buffer) {
            chunks.push(buffer.trim());
            buffer = '';
          }
          const words = part.split(/\s+/);
          let wordBuf = '';
          for (const w of words) {
            if (`${wordBuf} ${w}`.trim().length > maxLen) {
              if (wordBuf) chunks.push(wordBuf.trim());
              wordBuf = w;
            } else {
              wordBuf = wordBuf ? `${wordBuf} ${w}` : w;
            }
          }
          if (wordBuf) chunks.push(wordBuf.trim());
        } else if (`${buffer} ${part}`.trim().length > maxLen) {
          if (buffer) chunks.push(buffer.trim());
          buffer = part;
        } else {
          buffer = buffer ? `${buffer} ${part}` : part;
        }
      }
      if (buffer) chunks.push(buffer.trim());
    }
    return chunks.filter(Boolean);
  }

  stop() {
    this._internal.sessionId += 1;
    if (this._internal.keepAliveTimer) {
      clearInterval(this._internal.keepAliveTimer);
      this._internal.keepAliveTimer = null;
    }
    if (typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined') {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    if (this._internal.currentAudioEl) {
      try {
        this._internal.currentAudioEl.pause();
        this._internal.currentAudioEl.src = '';
      } catch {
        // Ignore
      }
      this._internal.currentAudioEl = null;
    }
    if (this._internal.preloadedAudioEl) {
      try {
        this._internal.preloadedAudioEl.pause();
        this._internal.preloadedAudioEl.src = '';
      } catch {
        // Ignore
      }
      this._internal.preloadedAudioEl = null;
      this._internal.preloadedChunkIdx = -1;
    }
    stateManager.getState().audioState = {
      isPlaying: false,
      activeId: null,
      engine: null,
      currentChunk: 0,
      totalChunks: 0
    };
    eventBus.emit('audio:stateChanged', stateManager.getState().audioState);
  }

  speakEnglish(text, options = {}) {
    return this.speak(text, 'en', options);
  }

  async waitForVoices(timeoutMs = 350) {
    if (typeof window === 'undefined' || typeof window.speechSynthesis === 'undefined') return [];
    const current = window.speechSynthesis.getVoices() || [];
    if (current.length > 0) return current;

    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (typeof window.speechSynthesis.removeEventListener === 'function') {
          window.speechSynthesis.removeEventListener('voiceschanged', finish);
        }
        resolve(window.speechSynthesis.getVoices() || []);
      };
      const timer = setTimeout(finish, timeoutMs);
      if (typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', finish, { once: true });
      }
    });
  }

  async speakWithSpeechSynthesis(text, langTag = 'en-US', options = {}) {
    if (!text || typeof window === 'undefined' || typeof window.speechSynthesis === 'undefined') {
      eventBus.emit('toast', { message: 'Speech synthesis unavailable in this browser.', type: 'error' });
      return false;
    }

    const canon = canonicalizeLanguageTag(langTag);
    const entry = getRegistryEntry(canon);
    if (entry && entry.tts && entry.tts.supported === false) {
      eventBus.emit('toast', {
        message: `Audio voice unavailable for ${entry.englishName} (${canon}).`,
        type: 'error'
      });
      return false;
    }

    try {
      this.stop();
      const voices = await this.waitForVoices(350);
      const matchingVoice = matchSpeechSynthesisVoice(voices, canon);
      if (!matchingVoice && voices.length > 0 && canon.split('-')[0] !== 'en') {
        const label = entry?.englishName || canon;
        eventBus.emit('toast', {
          message: `No browser TTS voice installed for ${label} (${canon}). Install an OS voice pack to listen.`,
          type: 'error'
        });
        return false;
      }

      const utter = new SpeechSynthesisUtterance(text);
      if (matchingVoice) utter.voice = matchingVoice;
      utter.lang = matchingVoice?.lang || canon;
      utter.rate = Math.max(0.5, Math.min(2.0, Number(options.rateOverride || stateManager.getState().bnSpeed) || 0.95));

      const sessionId = this._internal.sessionId;
      stateManager.getState().audioState = {
        isPlaying: true,
        activeId: options.id || `tts-${canon}`,
        engine: matchingVoice ? `${matchingVoice.name} (${matchingVoice.lang})` : `SpeechSynthesis (${canon})`,
        currentChunk: 1,
        totalChunks: 1
      };
      eventBus.emit('audio:stateChanged', stateManager.getState().audioState);

      utter.onend = () => {
        if (sessionId === this._internal.sessionId) this.stop();
      };
      utter.onerror = () => {
        if (sessionId === this._internal.sessionId) this.stop();
      };

      window.speechSynthesis.speak(utter);
      return true;
    } catch {
      eventBus.emit('toast', { message: `Unable to play audio for ${canon}.`, type: 'error' });
      return false;
    }
  }

  speak(text, langTag = 'bn', options = {}) {
    if (!text) return false;
    const canon = canonicalizeLanguageTag(langTag || 'bn');
    const base = canon.split('-')[0];
    const entry = getRegistryEntry(canon);
    if (entry && entry.tts && entry.tts.supported === false) {
      eventBus.emit('toast', {
        message: `TTS playback is unavailable for ${entry.englishName}.`,
        type: 'error'
      });
      return false;
    }
    if (base === 'bn') {
      this.toggleBangla(text, options);
      return true;
    }
    return this.speakWithSpeechSynthesis(text, canon, options);
  }

  speakForLanguage(text, langTag = 'bn', options = {}) {
    return this.speak(text, langTag, options);
  }

  speakBangla(text, options = {}) {
    const chunks = this.chunkText(text, 165);
    if (chunks.length === 0) {
      eventBus.emit('toast', 'No Bangla text to play');
      return;
    }

    this.stop();
    const state = stateManager.getState();
    const sessionId = this._internal.sessionId;
    const rate = Number(options.rateOverride || state.bnSpeed) || 1.0;
    const selectedVoice = this.resolveBanglaVoice();
    const useCloud =
      state.bnVoicePref === 'cloud' ||
      !selectedVoice ||
      typeof window === 'undefined' ||
      typeof window.speechSynthesis === 'undefined';

    state.audioState = {
      isPlaying: true,
      activeId: options.id || 'generic-bn',
      engine: useCloud ? 'Cloud Bangla TTS' : `${selectedVoice.name} (${selectedVoice.lang})`,
      currentChunk: 1,
      totalChunks: chunks.length
    };
    eventBus.emit('audio:stateChanged', state.audioState);

    if (typeof options.onEngineResolved === 'function') {
      options.onEngineResolved(state.audioState.engine);
    }

    const buildCloudCandidates = (chunkText) => {
      const candidates = [];
      const base = (state.backendBaseUrl || '/api').replace(/\/+$/, '');
      if (state.backendStatus?.available) {
        candidates.push(`${base}/tts?lang=bn&q=${encodeURIComponent(chunkText)}`);
      }
      candidates.push(
        `https://translate.google.com/translate_tts?ie=UTF-8&client=gtx&tl=bn&q=${encodeURIComponent(chunkText)}`,
        `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=bn&q=${encodeURIComponent(chunkText)}`
      );
      return candidates;
    };

    const createAudioEl = (url) => {
      const audio = new Audio(url);
      try {
        audio.referrerPolicy = 'no-referrer';
        audio.setAttribute('referrerpolicy', 'no-referrer');
      } catch {
        // Ignore on browsers that do not expose referrerPolicy on Audio
      }
      audio.playbackRate = Math.max(0.5, Math.min(2.0, rate));
      return audio;
    };

    const preloadNextCloud = (nextIdx) => {
      if (nextIdx >= chunks.length || sessionId !== this._internal.sessionId) return;
      try {
        const urls = buildCloudCandidates(chunks[nextIdx]);
        const nextAudio = createAudioEl(urls[0]);
        nextAudio.preload = 'auto';
        this._internal.preloadedAudioEl = nextAudio;
        this._internal.preloadedChunkIdx = nextIdx;
      } catch {
        this._internal.preloadedAudioEl = null;
        this._internal.preloadedChunkIdx = -1;
      }
    };

    const playCloudChunk = (idx, candidateIdx = 0) => {
      if (sessionId !== this._internal.sessionId) return;
      if (idx >= chunks.length) {
        this.stop();
        if (typeof options.onDone === 'function') options.onDone();
        return;
      }

      state.audioState.currentChunk = idx + 1;
      eventBus.emit('audio:stateChanged', state.audioState);

      const candidates = buildCloudCandidates(chunks[idx]);
      if (candidateIdx >= candidates.length) {
        this.stop();
        eventBus.emit('toast', {
          message: 'Bangla TTS unavailable (check internet, restart backend, or install a Bengali OS voice).',
          type: 'error'
        });
        return;
      }

      let audio;
      if (candidateIdx === 0 && this._internal.preloadedAudioEl && this._internal.preloadedChunkIdx === idx) {
        audio = this._internal.preloadedAudioEl;
        this._internal.preloadedAudioEl = null;
        this._internal.preloadedChunkIdx = -1;
        audio.playbackRate = Math.max(0.5, Math.min(2.0, rate));
      } else {
        audio = createAudioEl(candidates[candidateIdx]);
      }
      this._internal.currentAudioEl = audio;
      if (candidateIdx === 0) preloadNextCloud(idx + 1);

      audio.onended = () => {
        if (sessionId === this._internal.sessionId) playCloudChunk(idx + 1, 0);
      };
      audio.onerror = () => {
        if (sessionId === this._internal.sessionId) {
          playCloudChunk(idx, candidateIdx + 1);
        }
      };

      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => {
          if (sessionId !== this._internal.sessionId) return;
          if (err?.name === 'NotAllowedError') {
            this.stop();
            eventBus.emit('toast', { message: 'Audio playback blocked by browser autoplay policy.', type: 'error' });
          } else {
            playCloudChunk(idx, candidateIdx + 1);
          }
        });
      }
    };

    const playNativeChunk = (idx) => {
      if (sessionId !== this._internal.sessionId) return;
      if (idx >= chunks.length) {
        this.stop();
        if (typeof options.onDone === 'function') options.onDone();
        return;
      }

      state.audioState.currentChunk = idx + 1;
      eventBus.emit('audio:stateChanged', state.audioState);

      const utter = new SpeechSynthesisUtterance(chunks[idx]);
      utter.voice = selectedVoice;
      utter.lang = selectedVoice.lang || 'bn-BD';
      utter.rate = Math.max(0.5, Math.min(2.0, rate));

      utter.onend = () => {
        if (sessionId === this._internal.sessionId) playNativeChunk(idx + 1);
      };
      utter.onerror = (ev) => {
        if (sessionId !== this._internal.sessionId) return;
        if (ev.error === 'canceled' || ev.error === 'interrupted') return;
        state.audioState.engine = 'Cloud Bangla TTS (Auto-Fallback)';
        playCloudChunk(idx);
      };

      try {
        window.speechSynthesis.speak(utter);
      } catch {
        playCloudChunk(idx);
      }
    };

    if (useCloud) {
      playCloudChunk(0);
    } else {
      this._internal.keepAliveTimer = setInterval(() => {
        if (sessionId !== this._internal.sessionId) {
          clearInterval(this._internal.keepAliveTimer);
          this._internal.keepAliveTimer = null;
          return;
        }
        if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
          try {
            window.speechSynthesis.pause();
            window.speechSynthesis.resume();
          } catch {
            // Ignore
          }
        }
      }, 10000);
      playNativeChunk(0);
    }
  }

  toggleBangla(text, options = {}) {
    const audioState = stateManager.getState().audioState;
    if (audioState.isPlaying && audioState.activeId === options.id) {
      this.stop();
      return;
    }
    this.speakBangla(text, options);
  }
}

export const audioPlayer = new AudioPlayer();
