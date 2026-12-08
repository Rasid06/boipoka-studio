/**
 * BoiPoka Studio v13 — Settings Modal UI (Secure Backend Proxy Status, Models & Audio)
 */

import { apiClient } from '../api/apiClient.js';
import { DEFAULT_USER_SETTINGS } from '../config/appConfig.js';
import { PRESET_MODELS } from '../config/constants.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { settingsManager } from '../storage/settingsManager.js';
import { translationCache } from '../translation/translationCache.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import {
  DEFAULT_BANGLA_NEURAL_VOICE,
  DEFAULT_STORYTELLING_SPEED,
  NEURAL_BANGLA_VOICES,
  VOICE_PREF_STORAGE_KEY
} from '../utils/banglaNeuralPlayer.js';
import { escapeHtml, normalizeModelId, safeStorageSet } from '../utils/helpers.js';

export class SettingsUI {
  init() {
    this.els = {
      modal: document.getElementById('settingsModal'),
      openBtn: document.getElementById('openSettingsBtn'),
      emptyOpenBtn: document.getElementById('emptyOpenSettingsBtn'),
      closeBtn: document.getElementById('closeSettingsBtn'),
      cancelBtn: document.getElementById('cancelSettingsBtn'),
      saveBtn: document.getElementById('saveSettingsBtn'),
      apiStatusDot: document.getElementById('apiStatusDot'),
      desktopApiStatusDot: document.getElementById('desktopApiStatusDot'),
      backendBanner: document.getElementById('backendConfigBanner'),
      serverWakingBanner: document.getElementById('serverWakingBanner'),
      serverWakingBannerText: document.getElementById('serverWakingBannerText'),
      testBackendBtn: document.getElementById('testApiKeyBtn'),
      testResultCard: document.getElementById('apiTestResultCard'),
      fetchModelsBtn: document.getElementById('fetchModelsBtn'),
      modelSelect: document.getElementById('modelSelect'),
      fetchedGroup: document.getElementById('fetchedModelsOptGroup'),
      modelSyncStatus: document.getElementById('modelSyncStatus'),
      customModelWrapper: document.getElementById('customModelInputWrapper'),
      customModelInput: document.getElementById('customModelInput'),
      thinkingSpeedSelect: document.getElementById('thinkingSpeedSelect'),
      literaryStyleSelect: document.getElementById('literaryStyleSelect'),
      enableAsyncQcCheckbox: document.getElementById('enableAsyncQcCheckbox'),
      backendUrlInput: document.getElementById('backendUrlInput'),
      bnVoiceSelect: document.getElementById('bnVoiceSelect'),
      bnSpeedSelect: document.getElementById('bnSpeedSelect'),
      bnAutoPlayCheckbox: document.getElementById('bnAutoPlayCheckbox'),
      testBnAudioBtn: document.getElementById('testBnAudioBtn'),
      bnAudioTestStatus: document.getElementById('bnAudioTestStatus')
    };

    this._bindEvents();
    this.populateBanglaVoiceSelect();
    this.updateBackendStatusUI();
  }

  _bindEvents() {
    this.els.openBtn?.addEventListener('click', () => this.open());
    this.els.emptyOpenBtn?.addEventListener('click', () => this.open());
    this.els.closeBtn?.addEventListener('click', () => this.close());
    this.els.cancelBtn?.addEventListener('click', () => this.close());
    this.els.modal?.addEventListener('click', (e) => {
      if (e.target === this.els.modal) this.close();
    });

    this.els.modelSelect?.addEventListener('change', () => {
      this.els.customModelWrapper?.classList.toggle('hidden', this.els.modelSelect.value !== 'custom');
    });

    this.els.fetchModelsBtn?.addEventListener('click', () => this.fetchLiveModels());
    this.els.testBackendBtn?.addEventListener('click', () => this.runBackendDiagnostic());

    this.els.bnVoiceSelect?.addEventListener('change', () => {
      const state = stateManager.getState();
      const val = this.els.bnVoiceSelect.value || DEFAULT_BANGLA_NEURAL_VOICE;
      state.bnVoicePref = val;
      safeStorageSet(VOICE_PREF_STORAGE_KEY, val);
      settingsManager.save(state);
    });

    this.els.bnSpeedSelect?.addEventListener('change', () => {
      const state = stateManager.getState();
      state.bnSpeed = Number(this.els.bnSpeedSelect.value) || DEFAULT_STORYTELLING_SPEED;
      settingsManager.save(state);
    });

    this.els.testBnAudioBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      const selectedVoice = this.els.bnVoiceSelect?.value || DEFAULT_BANGLA_NEURAL_VOICE;
      state.bnVoicePref = selectedVoice;
      state.bnSpeed = Number(this.els.bnSpeedSelect?.value) || DEFAULT_STORYTELLING_SPEED;
      safeStorageSet(VOICE_PREF_STORAGE_KEY, selectedVoice);
      settingsManager.save(state);
      const sampleBn = 'বইপোকা স্টুডিওতে আপনাকে স্বাগতম।';
      audioPlayer.toggleBangla(sampleBn, {
        id: 'settings-test',
        voiceOverride: selectedVoice,
        rateOverride: state.bnSpeed,
        onEngineResolved: (engineName) => {
          if (this.els.bnAudioTestStatus) {
            this.els.bnAudioTestStatus.textContent = `🔊 ${engineName} (${state.bnSpeed}x)`;
            this.els.bnAudioTestStatus.classList.remove('hidden');
          }
        },
        onDone: () => {
          if (this.els.bnAudioTestStatus) {
            this.els.bnAudioTestStatus.textContent = `✅ অডিও প্রিভিউ সম্পন্ন হয়েছে`;
          }
        }
      });
    });

    this.els.saveBtn?.addEventListener('click', () => this.save());
    eventBus.on('backend:status', () => this.updateBackendStatusUI());
  }

  populateBanglaVoiceSelect() {
    if (!this.els.bnVoiceSelect) return;
    const prevVal = stateManager.getState().bnVoicePref || DEFAULT_BANGLA_NEURAL_VOICE;
    this.els.bnVoiceSelect.innerHTML = '';

    NEURAL_BANGLA_VOICES.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.id === DEFAULT_BANGLA_NEURAL_VOICE ? `${v.label} ★ Default` : v.label;
      this.els.bnVoiceSelect.appendChild(opt);
    });

    const hasPrev = Array.from(this.els.bnVoiceSelect.options).some((o) => o.value === prevVal);
    this.els.bnVoiceSelect.value = hasPrev ? prevVal : DEFAULT_BANGLA_NEURAL_VOICE;
  }

  renderFetchedModels() {
    const group = this.els.fetchedGroup;
    if (!group) return;
    const fetched = stateManager.getState().fetchedModels || [];
    const presetSet = new Set(PRESET_MODELS);
    const extras = fetched.filter((m) => !presetSet.has(m.id));
    if (extras.length === 0) {
      group.classList.add('hidden');
      group.innerHTML = '';
      return;
    }
    group.innerHTML = extras
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.displayName || m.id)} (${escapeHtml(m.id)})</option>`)
      .join('');
    group.classList.remove('hidden');
  }

  async open() {
    const state = stateManager.getState();
    this.renderFetchedModels();

    const allKnown = new Set([...PRESET_MODELS, ...(state.fetchedModels || []).map((m) => m.id)]);
    const isKnown = allKnown.has(state.model);
    if (this.els.modelSelect) this.els.modelSelect.value = isKnown ? state.model : 'custom';
    this.els.customModelWrapper?.classList.toggle('hidden', isKnown);
    if (this.els.customModelInput) this.els.customModelInput.value = isKnown ? state.customModel : state.model;
    if (this.els.thinkingSpeedSelect) this.els.thinkingSpeedSelect.value = state.thinkingSpeed;
    if (this.els.literaryStyleSelect) this.els.literaryStyleSelect.value = state.literaryStyle;
    if (this.els.enableAsyncQcCheckbox) this.els.enableAsyncQcCheckbox.checked = Boolean(state.enableAsyncQc);
    if (this.els.backendUrlInput) this.els.backendUrlInput.value = state.backendBaseUrl || '/api';

    this.populateBanglaVoiceSelect();
    if (this.els.bnSpeedSelect) this.els.bnSpeedSelect.value = String(state.bnSpeed);
    if (this.els.bnAutoPlayCheckbox) this.els.bnAutoPlayCheckbox.checked = Boolean(state.bnAutoPlay);
    this.els.testResultCard?.classList.add('hidden');
    this.els.modelSyncStatus?.classList.add('hidden');

    this.els.modal?.classList.remove('hidden');
    await apiClient.checkHealth();
  }

  close() {
    this.els.modal?.classList.add('hidden');
  }

  updateBackendStatusUI() {
    const state = stateManager.getState();
    const bs = state.backendStatus;
    const banner = this.els.backendBanner;
    if (this.els.serverWakingBanner) {
      this.els.serverWakingBanner.classList.toggle('hidden', !bs.waking);
      if (bs.waking && this.els.serverWakingBannerText) {
        this.els.serverWakingBannerText.textContent = bs.message || 'Waking up AI server... (free-tier cold start)';
      }
    }
    const dots = [this.els.apiStatusDot, this.els.desktopApiStatusDot].filter(Boolean);
    for (const dot of dots) {
      if (bs.waking) {
        dot.className = 'w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0';
        dot.title = bs.message;
      } else if (bs.available && bs.configured) {
        dot.className = 'w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] shrink-0';
        dot.title = bs.message;
      } else if (bs.available && !bs.configured) {
        dot.className = 'w-2 h-2 rounded-full bg-amber-400 shrink-0';
        dot.title = bs.message;
      } else {
        dot.className = 'w-2 h-2 rounded-full bg-rose-500 shrink-0';
        dot.title = bs.message;
      }
    }

    if (banner) {
      if (bs.waking) {
        banner.className = 'p-3 rounded-xl bg-amber-950/40 border border-amber-500/35 text-xs text-amber-100 space-y-1';
        banner.innerHTML = `<div class="font-semibold text-amber-300">⏳ Waking Up Backend Server...</div>
          <p class="text-[11px] text-amber-100/90">${escapeHtml(bs.message || 'Render free-tier instance is waking up; this may take up to 50 seconds.')}</p>`;
      } else if (bs.available && bs.configured) {
        banner.className = 'p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/35 text-xs text-emerald-100 space-y-1';
        banner.innerHTML = `<div class="font-semibold text-emerald-300">🔒 Secure Server-Side AI Proxy Active</div>
          <p class="text-[11px] text-emerald-100/80">Provider: <span class="font-mono">${escapeHtml(bs.provider)}</span> • Keys remain safely on the server (.env).</p>`;
      } else if (bs.available && !bs.configured) {
        banner.className = 'p-3 rounded-xl bg-amber-950/40 border border-amber-500/35 text-xs text-amber-100 space-y-1';
        banner.innerHTML = `<div class="font-semibold text-amber-300">⚠️ Server Key Not Configured</div>
          <p class="text-[11px] text-amber-100/90">Set <code class="font-mono">GEMINI_API_KEY</code> in your server <code class="font-mono">.env</code> file and restart <code class="font-mono">npm run server</code>. Instant mode remains available.</p>`;
      } else {
        banner.className = 'p-3 rounded-xl bg-rose-950/40 border border-rose-500/35 text-xs text-rose-100 space-y-1';
        banner.innerHTML = `<div class="font-semibold text-rose-200">⚠️ Backend Proxy Unavailable</div>
          <p class="text-[11px] text-rose-100/90">Start the secure backend with <code class="font-mono">npm run server</code>. Frontend never stores API secrets in localStorage.</p>`;
      }
    }
  }

  async fetchLiveModels() {
    if (!this.els.modelSyncStatus) return;
    this.els.fetchModelsBtn.disabled = true;
    this.els.modelSyncStatus.textContent = '🔄 Fetching enabled models from backend proxy...';
    this.els.modelSyncStatus.className = 'text-[11px] text-violet-300 mt-1.5';
    this.els.modelSyncStatus.classList.remove('hidden');

    try {
      const models = await apiClient.fetchModels();
      stateManager.getState().fetchedModels = models;
      this.renderFetchedModels();
      this.els.modelSyncStatus.textContent = `✅ Synced ${models.length} models from server provider.`;
      this.els.modelSyncStatus.className = 'text-[11px] text-emerald-300 mt-1.5';
    } catch (err) {
      this.els.modelSyncStatus.textContent = `❌ ${err.userMessage || err.message}`;
      this.els.modelSyncStatus.className = 'text-[11px] text-rose-300 mt-1.5';
    } finally {
      this.els.fetchModelsBtn.disabled = false;
    }
  }

  async runBackendDiagnostic() {
    const card = this.els.testResultCard;
    if (!card) return;
    const selectedModel =
      this.els.modelSelect?.value === 'custom'
        ? normalizeModelId(this.els.customModelInput?.value) || DEFAULT_USER_SETTINGS.model
        : normalizeModelId(this.els.modelSelect?.value) || DEFAULT_USER_SETTINGS.model;

    card.classList.remove('hidden');
    card.className = 'mt-3 rounded-xl p-3 text-xs bg-zinc-950 border border-sky-500/35 text-sky-200';
    card.textContent = `Testing backend proxy with ${selectedModel}...`;

    try {
      const res = await apiClient.testConnection(selectedModel);
      card.className = 'mt-3 rounded-xl p-3 text-xs bg-emerald-950/50 border border-emerald-500/40 text-emerald-100 space-y-1.5';
      card.innerHTML = `<div class="font-semibold text-emerald-300">✅ Connected via Secure Backend (${escapeHtml(res.model)} • ${res.latencyMs}ms)</div>
        <div class="font-bn-book text-sm text-emerald-200">${escapeHtml(res.sampleOutput || 'OK')}</div>`;
      await apiClient.checkHealth();
    } catch (err) {
      card.className = 'mt-3 rounded-xl p-3 text-xs bg-rose-950/45 border border-rose-500/45 text-rose-100 space-y-1';
      card.innerHTML = `<div class="font-semibold text-rose-200">❌ ${escapeHtml(err.userMessage || err.message)}</div>
        <p class="text-[11px] text-amber-200">${escapeHtml(err.fixHint || '')}</p>`;
    }
  }

  async save() {
    const state = stateManager.getState();
    state.model = this.els.modelSelect?.value || state.model;
    state.customModel = normalizeModelId(this.els.customModelInput?.value || '');
    state.thinkingSpeed = this.els.thinkingSpeedSelect?.value || 'fast';
    state.literaryStyle = this.els.literaryStyleSelect?.value || 'literary';
    state.enableAsyncQc = Boolean(this.els.enableAsyncQcCheckbox?.checked);
    state.backendBaseUrl = String(this.els.backendUrlInput?.value || '/api').trim() || '/api';
    state.bnVoicePref = this.els.bnVoiceSelect?.value || DEFAULT_BANGLA_NEURAL_VOICE;
    state.bnSpeed = Number(this.els.bnSpeedSelect?.value) || DEFAULT_STORYTELLING_SPEED;
    safeStorageSet(VOICE_PREF_STORAGE_KEY, state.bnVoicePref);
    state.bnAutoPlay = Boolean(this.els.bnAutoPlayCheckbox?.checked);

    await settingsManager.save(state);
    await translationCache.clearAll();
    this.close();
    await apiClient.checkHealth();
    eventBus.emit('toast', 'Preferences saved securely');
  }
}

export const settingsUI = new SettingsUI();
