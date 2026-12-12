/**
 * BoiPoka Studio v13 — 10-Category Settings Screen Controller
 * Includes:
 * - Instant Offline Bangla + English Settings Search (jump chips + target highlight + empty state)
 * - Strict Developer Mode Gating (Category I completely hidden from UI & search until enabled)
 * - Live Bangla Typography Preview, Screen Wake Lock API, Real Reading Statistics Chart,
 *   and Safe AI/OCR Cache Clearing (strictly preserving books, bookmarks, highlights, notes, wordbook & glossary)
 */

import { apiClient } from '../api/apiClient.js';
import { ttsCircuitBreaker } from '../audio/ttsCircuitBreaker.js';
import { DEFAULT_USER_SETTINGS } from '../config/appConfig.js';
import { PRESET_MODELS } from '../config/constants.js';
import { LANGUAGE_REGISTRY } from '../config/languageRegistry.js';
import { errorHandler } from '../core/errorHandler.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { bookStore } from '../library/bookStore.js';
import { readingStats } from '../library/readingStats.js';
import { searchSettingsCatalog } from '../settings/settingsSchema.js';
import { database } from '../storage/database.js';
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
import { perfMonitor } from '../utils/performance.js';
import { languageUI } from './languageUI.js';
import { readerToolsUI } from './readerToolsUI.js';

export class SettingsUI {
  constructor() {
    this.wakeLockSentinel = null;
    this.callbacks = {};
  }

  init(callbacks = {}) {
    this.callbacks = callbacks;
    this.els = {
      modal: document.getElementById('settingsModal'),
      openBtn: document.getElementById('openSettingsBtn'),
      emptyOpenBtn: document.getElementById('emptyOpenSettingsBtn'),
      closeBtn: document.getElementById('closeSettingsBtn'),
      cancelBtn: document.getElementById('cancelSettingsBtn'),
      saveBtn: document.getElementById('saveSettingsBtn'),

      // Search & Navigation
      searchInput: document.getElementById('settingsSearchInput'),
      searchJumpChips: document.getElementById('settingsSearchJumpChips'),
      searchEmptyState: document.getElementById('settingsSearchEmptyState'),
      categoryNav: document.getElementById('settingsCategoryNav'),
      scrollCanvas: document.getElementById('settingsScrollCanvas'),

      // Category A: Account & Sync
      profileNameInput: document.getElementById('setProfileNameInput'),
      lastSyncLabel: document.getElementById('setLastSyncLabel'),
      fullBackupExportBtn: document.getElementById('setFullBackupExportBtn'),
      fullBackupImportInput: document.getElementById('setFullBackupImportInput'),

      // Category B: Appearance
      uiLanguageSelect: document.getElementById('setUiLanguageSelect'),
      reduceAnimationsToggle: document.getElementById('setReduceAnimationsToggle'),

      // Category C: AI & Translation
      translationModeSelect: document.getElementById('setTranslationModeSelect'),
      thinkingSpeedSelect: document.getElementById('thinkingSpeedSelect'),
      literaryStyleSelect: document.getElementById('literaryStyleSelect'),
      sourceLangQuickSelect: document.getElementById('setSourceLangQuickSelect'),
      targetLangQuickSelect: document.getElementById('setTargetLangQuickSelect'),
      enableAsyncQcCheckbox: document.getElementById('enableAsyncQcCheckbox'),
      lookupHistoryToggle: document.getElementById('setLookupHistoryToggle'),

      // Category D: Reading & Live Bangla Preview
      bnFontFamilySelect: document.getElementById('setBnFontFamilySelect'),
      bnLineHeightSelect: document.getElementById('setBnLineHeightSelect'),
      readingAlignSelect: document.getElementById('setReadingAlignSelect'),
      readingWidthSelect: document.getElementById('setReadingWidthSelect'),
      bnFontSizeSlider: document.getElementById('setBnFontSizeSlider'),
      bnFontSizeVal: document.getElementById('setBnFontSizeVal'),
      nightDimmerSlider: document.getElementById('setNightDimmerSlider'),
      nightDimmerVal: document.getElementById('setNightDimmerVal'),
      bnLetterSpacingSlider: document.getElementById('setBnLetterSpacingSlider'),
      bnLetterSpacingVal: document.getElementById('setBnLetterSpacingVal'),
      bnParaSpacingSlider: document.getElementById('setBnParaSpacingSlider'),
      bnParaSpacingVal: document.getElementById('setBnParaSpacingVal'),
      banglaLivePreview: document.getElementById('setBanglaLivePreview'),

      // Category E: Audio & Voice
      bnVoiceModeSelect: document.getElementById('setBnVoiceModeSelect'),
      bnVoiceSelect: document.getElementById('bnVoiceSelect'),
      bnSpeedSelect: document.getElementById('bnSpeedSelect'),
      bnPitchSlider: document.getElementById('setBnPitchSlider'),
      bnPitchVal: document.getElementById('setBnPitchVal'),
      bnVolumeSlider: document.getElementById('setBnVolumeSlider'),
      bnVolumeVal: document.getElementById('setBnVolumeVal'),
      audioQualitySelect: document.getElementById('setAudioQualitySelect'),
      bnAutoPlayCheckbox: document.getElementById('bnAutoPlayCheckbox'),
      mediaSessionToggle: document.getElementById('setMediaSessionToggle'),
      autoNextAudioToggle: document.getElementById('setAutoNextAudioToggle'),
      testBnAudioBtn: document.getElementById('testBnAudioBtn'),
      bnAudioTestStatus: document.getElementById('bnAudioTestStatus'),

      // Category F: Reading Habits
      dailyGoalMinutesInput: document.getElementById('setDailyGoalMinutesInput'),
      dailyGoalCardsInput: document.getElementById('setDailyGoalCardsInput'),
      autoScrollSpeedInput: document.getElementById('setAutoScrollSpeedInput'),
      keepAwakeToggle: document.getElementById('setKeepAwakeToggle'),
      autoPreTranslateToggle: document.getElementById('setAutoPreTranslateToggle'),
      dailyReminderToggle: document.getElementById('setDailyReminderToggle'),

      // Category G & H: Statistics & Storage
      statsOverview: document.getElementById('settingsStatsOverview'),
      storageBreakdown: document.getElementById('settingsStorageBreakdown'),
      safeClearCacheBtn: document.getElementById('setSafeClearCacheBtn'),

      // Category I & J: Developer Mode & About
      devSection: document.getElementById('cat-developer'),
      devNavBtn: document.querySelector('[data-settings-cat-nav="cat-developer"]'),
      developerModeToggle: document.getElementById('developerModeToggle'),
      apiStatusDot: document.getElementById('apiStatusDot'),
      desktopApiStatusDot: document.getElementById('desktopApiStatusDot'),
      backendBanner: document.getElementById('backendConfigBanner'),
      serverWakingBanner: document.getElementById('serverWakingBanner'),
      serverWakingBannerText: document.getElementById('serverWakingBannerText'),
      backendUrlInput: document.getElementById('backendUrlInput'),
      testBackendBtn: document.getElementById('testApiKeyBtn'),
      testResultCard: document.getElementById('apiTestResultCard'),
      fetchModelsBtn: document.getElementById('fetchModelsBtn'),
      modelSelect: document.getElementById('modelSelect'),
      fetchedGroup: document.getElementById('fetchedModelsOptGroup'),
      modelSyncStatus: document.getElementById('modelSyncStatus'),
      customModelWrapper: document.getElementById('customModelInputWrapper'),
      customModelInput: document.getElementById('customModelInput'),
      resetCircuitBreakerBtn: document.getElementById('setResetCircuitBreakerBtn'),
      devDiagnosticsBox: document.getElementById('settingsDevDiagnosticsBox')
    };

    this._populateLanguageSelects();
    this.populateBanglaVoiceSelect();
    this._bindEvents();
    this.updateBackendStatusUI();
    this.syncWakeLock(stateManager.getState().keepScreenAwake);
  }

  _populateLanguageSelects() {
    if (this.els.sourceLangQuickSelect) {
      this.els.sourceLangQuickSelect.innerHTML = [
        `<option value="auto">Auto Detect (Default)</option>`,
        ...LANGUAGE_REGISTRY.map(
          (l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.englishName)} (${escapeHtml(l.nativeName)})</option>`
        )
      ].join('');
    }
    if (this.els.targetLangQuickSelect) {
      this.els.targetLangQuickSelect.innerHTML = LANGUAGE_REGISTRY.map(
        (l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.englishName)} (${escapeHtml(l.nativeName)})</option>`
      ).join('');
    }
  }

  _bindEvents() {
    this.els.openBtn?.addEventListener('click', () => this.open());
    this.els.emptyOpenBtn?.addEventListener('click', () => this.open());
    this.els.closeBtn?.addEventListener('click', () => this.close());
    this.els.cancelBtn?.addEventListener('click', () => this.close());
    this.els.modal?.addEventListener('click', (e) => {
      if (e.target === this.els.modal) this.close();
    });

    // Offline Instant Bangla & English Search
    this.els.searchInput?.addEventListener('input', () => {
      this.applySearchFilter(this.els.searchInput.value || '');
    });

    this.els.searchJumpChips?.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-settings-jump-target]');
      if (!chip) return;
      this.scrollToSettingTarget(chip.dataset.settingsJumpTarget);
    });

    this.els.categoryNav?.addEventListener('click', (e) => {
      const navBtn = e.target.closest('[data-settings-cat-nav]');
      if (!navBtn) return;
      const catId = navBtn.dataset.settingsCatNav;
      if (this.els.searchInput?.value) {
        this.els.searchInput.value = '';
        this.applySearchFilter('');
      }
      const section = document.getElementById(catId);
      section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Developer Mode Strict Gate Toggle
    this.els.developerModeToggle?.addEventListener('change', () => {
      const state = stateManager.getState();
      state.developerMode = Boolean(this.els.developerModeToggle.checked);
      settingsManager.save(state);
      this.syncDeveloperModeGate();
      this.applySearchFilter(this.els.searchInput?.value || '');
      if (state.developerMode) {
        this.renderDeveloperDiagnostics();
        eventBus.emit('toast', 'Developer Mode enabled — Category I diagnostics unlocked');
      } else {
        eventBus.emit('toast', 'Developer Mode hidden');
      }
    });

    // Live Bangla Typography Preview Listeners
    const updatePreview = () => this.updateLiveBanglaPreview();
    this.els.bnFontFamilySelect?.addEventListener('change', updatePreview);
    this.els.bnLineHeightSelect?.addEventListener('change', updatePreview);
    this.els.readingAlignSelect?.addEventListener('change', updatePreview);
    this.els.bnFontSizeSlider?.addEventListener('input', updatePreview);
    this.els.bnLetterSpacingSlider?.addEventListener('input', updatePreview);
    this.els.bnParaSpacingSlider?.addEventListener('input', updatePreview);
    this.els.nightDimmerSlider?.addEventListener('input', () => {
      const v = Number(this.els.nightDimmerSlider.value) || 0;
      if (this.els.nightDimmerVal) this.els.nightDimmerVal.textContent = `${v}%`;
      readerToolsUI.applyNightDimmer(v);
    });

    // Audio Sliders & Voice Preview
    this.els.bnPitchSlider?.addEventListener('input', () => {
      if (this.els.bnPitchVal) this.els.bnPitchVal.textContent = `${Number(this.els.bnPitchSlider.value).toFixed(2)}x`;
    });
    this.els.bnVolumeSlider?.addEventListener('input', () => {
      if (this.els.bnVolumeVal) this.els.bnVolumeVal.textContent = `${Math.round(Number(this.els.bnVolumeSlider.value) * 100)}%`;
    });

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
      state.bnVoiceMode = this.els.bnVoiceModeSelect?.value || state.bnVoiceMode || 'ai';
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

    // Account Full Backup / Restore
    this.els.fullBackupExportBtn?.addEventListener('click', () => {
      this.callbacks.onExportFullBackup?.();
      if (this.els.lastSyncLabel) {
        this.els.lastSyncLabel.textContent = `Last Local Backup: ${new Date().toLocaleTimeString()}`;
      }
    });
    this.els.fullBackupImportInput?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f && this.callbacks.onImportFullBackup) {
        await this.callbacks.onImportFullBackup(f);
        await this.renderStorageAndStats();
      }
    });

    // Safe AI & OCR Cache Clear (strictly preserves books, bookmarks, highlights, notes, wordbook & glossary)
    this.els.safeClearCacheBtn?.addEventListener('click', async () => {
      await database.clearCaches();
      await translationCache.clearAll();
      await this.renderStorageAndStats();
      eventBus.emit('toast', 'Cleared AI & OCR caches safely — all books, notes & Wordbook preserved');
    });

    // Wake Lock Toggle
    this.els.keepAwakeToggle?.addEventListener('change', () => {
      const enabled = Boolean(this.els.keepAwakeToggle.checked);
      stateManager.getState().keepScreenAwake = enabled;
      this.syncWakeLock(enabled);
    });

    // Developer Diagnostics Controls
    this.els.modelSelect?.addEventListener('change', () => {
      this.els.customModelWrapper?.classList.toggle('hidden', this.els.modelSelect.value !== 'custom');
    });
    this.els.fetchModelsBtn?.addEventListener('click', () => this.fetchLiveModels());
    this.els.testBackendBtn?.addEventListener('click', () => this.runBackendDiagnostic());
    this.els.resetCircuitBreakerBtn?.addEventListener('click', () => {
      ttsCircuitBreaker.reset();
      this.renderDeveloperDiagnostics();
      eventBus.emit('toast', 'Reset TTS 404 circuit breaker');
    });

    this.els.saveBtn?.addEventListener('click', () => this.save());
    eventBus.on('backend:status', () => this.updateBackendStatusUI());
  }

  async syncWakeLock(shouldLock) {
    if (typeof navigator === 'undefined' || !navigator.wakeLock?.request) return;
    try {
      if (shouldLock && !this.wakeLockSentinel) {
        this.wakeLockSentinel = await navigator.wakeLock.request('screen');
        this.wakeLockSentinel.addEventListener?.('release', () => {
          this.wakeLockSentinel = null;
        });
      } else if (!shouldLock && this.wakeLockSentinel) {
        await this.wakeLockSentinel.release();
        this.wakeLockSentinel = null;
      }
    } catch {
      // Browser denied Wake Lock (e.g. background tab or low battery)
    }
  }

  syncDeveloperModeGate() {
    const devEnabled = Boolean(stateManager.getState().developerMode);
    if (this.els.developerModeToggle) this.els.developerModeToggle.checked = devEnabled;
    this.els.devSection?.classList.toggle('hidden', !devEnabled);
    this.els.devNavBtn?.classList.toggle('hidden', !devEnabled);
  }

  applySearchFilter(query = '') {
    const devMode = Boolean(stateManager.getState().developerMode);
    const res = searchSettingsCatalog(query, { developerMode: devMode });
    const visibleSet = new Set(res.visibleCategoryIds);

    document.querySelectorAll('[data-settings-cat]').forEach((sec) => {
      const catId = sec.dataset.settingsCat;
      if (catId === 'cat-developer' && !devMode) {
        sec.classList.add('hidden');
        return;
      }
      sec.classList.toggle('hidden', !visibleSet.has(catId));
    });

    this.els.searchEmptyState?.classList.toggle('hidden', res.hasMatches);

    if (this.els.searchJumpChips) {
      if (!res.query || res.matchedItems.length === 0) {
        this.els.searchJumpChips.classList.add('hidden');
        this.els.searchJumpChips.innerHTML = '';
      } else {
        this.els.searchJumpChips.classList.remove('hidden');
        this.els.searchJumpChips.innerHTML = res.matchedItems
          .slice(0, 8)
          .map(
            (hit) =>
              `<button type="button" data-settings-jump-target="${escapeHtml(hit.targetId)}" class="px-2.5 py-1 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] font-medium text-emerald-200 whitespace-nowrap transition">${escapeHtml(hit.categoryCode)}. ${escapeHtml(hit.labelEn)}</button>`
          )
          .join('');
      }
    }
  }

  scrollToSettingTarget(targetId) {
    const el = document.getElementById(targetId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const box = el.closest('section') || el;
    box.classList.add('ring-2', 'ring-emerald-400');
    setTimeout(() => box.classList.remove('ring-2', 'ring-emerald-400'), 1400);
    el.focus?.();
  }

  updateLiveBanglaPreview() {
    const fam = this.els.bnFontFamilySelect?.value || 'serif';
    const lh = Number(this.els.bnLineHeightSelect?.value) || 1.85;
    const align = this.els.readingAlignSelect?.value || 'left';
    const size = Number(this.els.bnFontSizeSlider?.value) || 16;
    const ls = Number(this.els.bnLetterSpacingSlider?.value) || 0;
    const ps = Number(this.els.bnParaSpacingSlider?.value) || 1.0;

    if (this.els.bnFontSizeVal) this.els.bnFontSizeVal.textContent = `${size}px`;
    if (this.els.bnLetterSpacingVal) this.els.bnLetterSpacingVal.textContent = `${ls}em`;
    if (this.els.bnParaSpacingVal) this.els.bnParaSpacingVal.textContent = `${ps.toFixed(1)}em`;

    if (this.els.banglaLivePreview) {
      this.els.banglaLivePreview.style.fontFamily =
        fam === 'sans'
          ? "'Noto Sans Bengali', 'Hind Siliguri', sans-serif"
          : "'Noto Serif Bengali', 'Hind Siliguri', serif";
      this.els.banglaLivePreview.style.fontSize = `${size}px`;
      this.els.banglaLivePreview.style.lineHeight = String(lh);
      this.els.banglaLivePreview.style.letterSpacing = `${ls}em`;
      this.els.banglaLivePreview.style.textAlign = align;
    }
  }

  async renderStorageAndStats() {
    const stats = readingStats.getSummary();
    const state = stateManager.getState();

    // Category G: Real Reading Statistics + 7-Day Weekly Bar Chart
    if (this.els.statsOverview) {
      const series = Array.isArray(stats.weeklySeries) ? stats.weeklySeries : [];
      const maxWeekMin = Math.max(5, ...series.map((d) => d.minutes || 0));
      const goalPct = Math.min(100, Math.round((stats.todayMinutes / Math.max(1, state.dailyGoalMinutes || 20)) * 100));
      const barsHtml = series
        .map((day) => {
          const hPct = Math.max(8, Math.round(((day.minutes || 0) / maxWeekMin) * 100));
          return `
            <div class="flex-1 flex flex-col items-center gap-1">
              <span class="text-[9px] font-mono text-zinc-400">${day.minutes}m</span>
              <div class="w-full h-16 bg-[#11161D] rounded-lg border border-white/[0.06] flex items-end p-1">
                <div class="w-full bg-gradient-to-t from-emerald-600 to-emerald-400 rounded transition-all" style="height: ${hPct}%"></div>
              </div>
              <span class="text-[9px] font-mono text-zinc-500">${escapeHtml(day.label)}</span>
            </div>
          `;
        })
        .join('');

      this.els.statsOverview.innerHTML = `
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div class="p-2.5 rounded-xl bg-[#11161D] border border-white/10">
            <div class="text-[10px] text-zinc-400">Reading Streak</div>
            <div class="text-sm font-mono font-bold text-amber-300 mt-0.5">🔥 ${stats.streakDays} days</div>
          </div>
          <div class="p-2.5 rounded-xl bg-[#11161D] border border-white/10">
            <div class="text-[10px] text-zinc-400">Total Reading Time</div>
            <div class="text-sm font-mono font-bold text-emerald-300 mt-0.5">${stats.totalMinutes} mins</div>
          </div>
          <div class="p-2.5 rounded-xl bg-[#11161D] border border-white/10">
            <div class="text-[10px] text-zinc-400">Pages / Completed</div>
            <div class="text-sm font-mono font-bold text-sky-300 mt-0.5">${stats.totalPagesRead}p • ${stats.booksCompleted} books</div>
          </div>
          <div class="p-2.5 rounded-xl bg-[#11161D] border border-white/10">
            <div class="text-[10px] text-zinc-400">Today / 30-Day</div>
            <div class="text-sm font-mono font-bold text-zinc-100 mt-0.5">${stats.todayMinutes}m (${goalPct}%) • ${stats.monthlyMinutes}m</div>
          </div>
        </div>
        <div class="p-3 rounded-xl bg-[#11161D] border border-white/10 space-y-2">
          <div class="flex items-center justify-between text-[10px] text-zinc-400">
            <span>Last 7 Days Activity (Minutes)</span>
            <span>Daily Goal: ${state.dailyGoalMinutes || 20}m</span>
          </div>
          <div class="flex items-end gap-2">${barsHtml}</div>
        </div>
      `;
    }

    // Category H: Real IndexedDB & Cache Breakdown
    if (this.els.storageBreakdown) {
      const counts = await database.getCounts();
      const perf = perfMonitor.getSnapshot();
      let quotaLabel = 'Local IDB';
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        try {
          const est = await navigator.storage.estimate();
          if (est?.usage) {
            quotaLabel = `${(est.usage / (1024 * 1024)).toFixed(1)} MB used`;
          }
        } catch {
          // Optional estimate
        }
      }

      this.els.storageBreakdown.innerHTML = `
        <div class="p-2.5 rounded-xl bg-[#11161D] border border-white/10">
          <div class="text-[10px] text-zinc-400">Protected User Data</div>
          <div class="text-xs font-mono font-semibold text-emerald-300 mt-0.5">${bookStore.books.length}B • ${counts.wordbook || 0}W • ${(counts.highlights || 0) + (counts.notes || 0)}N</div>
        </div>
        <div class="p-2.5 rounded-xl bg-[#11161D] border border-white/10">
          <div class="text-[10px] text-zinc-400">AI &amp; Page Caches</div>
          <div class="text-xs font-mono font-semibold text-amber-300 mt-0.5">${counts.translationCache || 0} lookup • ${counts.pageAiResults || 0} page</div>
        </div>
        <div class="p-2.5 rounded-xl bg-[#11161D] border border-white/10">
          <div class="text-[10px] text-zinc-400">OCR Cache &amp; Disk</div>
          <div class="text-xs font-mono font-semibold text-sky-300 mt-0.5">${counts.ocrResults || 0} OCR • ${escapeHtml(quotaLabel)}</div>
        </div>
        <div class="p-2.5 rounded-xl bg-[#11161D] border border-white/10">
          <div class="text-[10px] text-zinc-400">Cache Hit / PDF Render</div>
          <div class="text-xs font-mono font-semibold text-zinc-200 mt-0.5">${perf.cacheHitRatePct}% hit • ${perf.avgRenderMs ?? '—'}ms</div>
        </div>
      `;
    }
  }

  renderDeveloperDiagnostics() {
    if (!this.els.devDiagnosticsBox) return;
    const state = stateManager.getState();
    const cb = ttsCircuitBreaker.getDiagnostics();
    const diag = {
      version: '13.0.0',
      activeModel: state.model === 'custom' ? state.customModel : state.model,
      backendStatus: state.backendStatus,
      ttsCircuitBreaker: cb,
      recentErrorCount: errorHandler.getErrorCount()
    };
    this.els.devDiagnosticsBox.textContent = JSON.stringify(diag, null, 2);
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
    if (this.els.searchInput) this.els.searchInput.value = '';

    // Sync all 10 categories from state
    if (this.els.profileNameInput) this.els.profileNameInput.value = state.profileName || 'BoiPoka Reader';
    if (this.els.uiLanguageSelect) this.els.uiLanguageSelect.value = state.uiLanguage || 'en';
    if (this.els.reduceAnimationsToggle) this.els.reduceAnimationsToggle.checked = Boolean(state.reduceAnimations);
    if (this.els.translationModeSelect) this.els.translationModeSelect.value = state.translationMode || 'book-ai';
    if (this.els.thinkingSpeedSelect) this.els.thinkingSpeedSelect.value = state.thinkingSpeed || 'fast';
    if (this.els.literaryStyleSelect) this.els.literaryStyleSelect.value = state.literaryStyle || 'literary';
    if (this.els.sourceLangQuickSelect) this.els.sourceLangQuickSelect.value = state.sourceLanguage || 'auto';
    if (this.els.targetLangQuickSelect) this.els.targetLangQuickSelect.value = state.targetLanguage || 'bn';
    if (this.els.enableAsyncQcCheckbox) this.els.enableAsyncQcCheckbox.checked = Boolean(state.enableAsyncQc);
    if (this.els.lookupHistoryToggle) this.els.lookupHistoryToggle.checked = state.enableLookupHistory !== false;

    if (this.els.bnFontFamilySelect) this.els.bnFontFamilySelect.value = state.bnFontFamily || 'serif';
    if (this.els.bnLineHeightSelect) this.els.bnLineHeightSelect.value = String(state.bnLineHeight || 1.85);
    if (this.els.readingAlignSelect) this.els.readingAlignSelect.value = state.readingAlign || 'left';
    if (this.els.readingWidthSelect) this.els.readingWidthSelect.value = state.readingWidth || 'comfortable';
    if (this.els.bnFontSizeSlider) this.els.bnFontSizeSlider.value = String(state.bnFontSize || 16);
    if (this.els.nightDimmerSlider) this.els.nightDimmerSlider.value = String(state.nightDimmer || 0);
    if (this.els.nightDimmerVal) this.els.nightDimmerVal.textContent = `${state.nightDimmer || 0}%`;
    if (this.els.bnLetterSpacingSlider) this.els.bnLetterSpacingSlider.value = String(state.bnLetterSpacing || 0);
    if (this.els.bnParaSpacingSlider) this.els.bnParaSpacingSlider.value = String(state.bnParagraphSpacing || 1.0);
    this.updateLiveBanglaPreview();

    this.populateBanglaVoiceSelect();
    if (this.els.bnVoiceModeSelect) this.els.bnVoiceModeSelect.value = state.bnVoiceMode || 'ai';
    if (this.els.bnSpeedSelect) this.els.bnSpeedSelect.value = String(state.bnSpeed);
    if (this.els.bnPitchSlider) this.els.bnPitchSlider.value = String(state.bnPitch || 1.0);
    if (this.els.bnPitchVal) this.els.bnPitchVal.textContent = `${Number(state.bnPitch || 1).toFixed(2)}x`;
    if (this.els.bnVolumeSlider) this.els.bnVolumeSlider.value = String(state.bnVolume ?? 1.0);
    if (this.els.bnVolumeVal) this.els.bnVolumeVal.textContent = `${Math.round(Number(state.bnVolume ?? 1) * 100)}%`;
    if (this.els.audioQualitySelect) this.els.audioQualitySelect.value = state.audioQuality || 'high';
    if (this.els.bnAutoPlayCheckbox) this.els.bnAutoPlayCheckbox.checked = Boolean(state.bnAutoPlay);
    if (this.els.mediaSessionToggle) this.els.mediaSessionToggle.checked = state.enableMediaSession !== false;
    if (this.els.autoNextAudioToggle) this.els.autoNextAudioToggle.checked = state.autoNextPageAudio !== false;

    if (this.els.dailyGoalMinutesInput) this.els.dailyGoalMinutesInput.value = String(state.dailyGoalMinutes || 20);
    if (this.els.dailyGoalCardsInput) this.els.dailyGoalCardsInput.value = String(state.dailyGoalCards || 10);
    if (this.els.autoScrollSpeedInput) this.els.autoScrollSpeedInput.value = String(state.autoScrollSpeed || 1.0);
    if (this.els.keepAwakeToggle) this.els.keepAwakeToggle.checked = Boolean(state.keepScreenAwake);
    if (this.els.autoPreTranslateToggle) this.els.autoPreTranslateToggle.checked = state.autoPreTranslateNextPage !== false;
    if (this.els.dailyReminderToggle) this.els.dailyReminderToggle.checked = Boolean(state.dailyReminderEnabled);

    const allKnown = new Set([...PRESET_MODELS, ...(state.fetchedModels || []).map((m) => m.id)]);
    const isKnown = allKnown.has(state.model);
    if (this.els.modelSelect) this.els.modelSelect.value = isKnown ? state.model : 'custom';
    this.els.customModelWrapper?.classList.toggle('hidden', isKnown);
    if (this.els.customModelInput) this.els.customModelInput.value = isKnown ? state.customModel : state.model;
    if (this.els.backendUrlInput) this.els.backendUrlInput.value = state.backendBaseUrl || '/api';

    this.syncDeveloperModeGate();
    this.applySearchFilter('');
    if (state.developerMode) this.renderDeveloperDiagnostics();

    this.els.testResultCard?.classList.add('hidden');
    this.els.modelSyncStatus?.classList.add('hidden');
    this.els.modal?.classList.remove('hidden');

    await this.renderStorageAndStats();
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
    card.className = 'mt-2.5 rounded-xl p-3 text-xs bg-zinc-950 border border-sky-500/35 text-sky-200';
    card.textContent = `Testing backend proxy with ${selectedModel}...`;

    try {
      const res = await apiClient.testConnection(selectedModel);
      card.className = 'mt-2.5 rounded-xl p-3 text-xs bg-emerald-950/50 border border-emerald-500/40 text-emerald-100 space-y-1.5';
      card.innerHTML = `<div class="font-semibold text-emerald-300">✅ Connected via Secure Backend (${escapeHtml(res.model)} • ${res.latencyMs}ms)</div>
        <div class="font-bn-book text-sm text-emerald-200">${escapeHtml(res.sampleOutput || 'OK')}</div>`;
      await apiClient.checkHealth();
    } catch (err) {
      card.className = 'mt-2.5 rounded-xl p-3 text-xs bg-rose-950/45 border border-rose-500/45 text-rose-100 space-y-1';
      card.innerHTML = `<div class="font-semibold text-rose-200">❌ ${escapeHtml(err.userMessage || err.message)}</div>
        <p class="text-[11px] text-amber-200">${escapeHtml(err.fixHint || '')}</p>`;
    }
  }

  async save() {
    const state = stateManager.getState();
    state.profileName = String(this.els.profileNameInput?.value || 'BoiPoka Reader').trim() || 'BoiPoka Reader';
    state.uiLanguage = this.els.uiLanguageSelect?.value || 'en';
    state.reduceAnimations = Boolean(this.els.reduceAnimationsToggle?.checked);
    document.documentElement.classList.toggle('reduce-motion', state.reduceAnimations);

    const nextMode = this.els.translationModeSelect?.value || state.translationMode;
    this.callbacks.onApplyTranslationMode?.(nextMode);

    state.thinkingSpeed = this.els.thinkingSpeedSelect?.value || 'fast';
    state.literaryStyle = this.els.literaryStyleSelect?.value || 'literary';
    if (this.els.sourceLangQuickSelect?.value) {
      state.sourceLanguage = this.els.sourceLangQuickSelect.value;
    }
    if (this.els.targetLangQuickSelect?.value) {
      state.targetLanguage = this.els.targetLangQuickSelect.value;
    }
    languageUI.syncControlsFromState();
    languageUI.renderLanguageStatus();

    state.enableAsyncQc = Boolean(this.els.enableAsyncQcCheckbox?.checked);
    state.enableLookupHistory = Boolean(this.els.lookupHistoryToggle?.checked);

    state.bnFontFamily = this.els.bnFontFamilySelect?.value || 'serif';
    state.bnLineHeight = Number(this.els.bnLineHeightSelect?.value) || 1.85;
    state.readingAlign = this.els.readingAlignSelect?.value || 'left';
    state.readingWidth = this.els.readingWidthSelect?.value || 'comfortable';
    state.bnFontSize = Number(this.els.bnFontSizeSlider?.value) || 16;
    state.nightDimmer = Number(this.els.nightDimmerSlider?.value) || 0;
    state.bnLetterSpacing = Number(this.els.bnLetterSpacingSlider?.value) || 0;
    state.bnParagraphSpacing = Number(this.els.bnParaSpacingSlider?.value) || 1.0;
    readerToolsUI.applyNightDimmer(state.nightDimmer, { skipSave: true });

    state.bnVoiceMode = this.els.bnVoiceModeSelect?.value || 'ai';
    state.bnVoicePref = this.els.bnVoiceSelect?.value || DEFAULT_BANGLA_NEURAL_VOICE;
    state.bnSpeed = Number(this.els.bnSpeedSelect?.value) || DEFAULT_STORYTELLING_SPEED;
    state.bnPitch = Number(this.els.bnPitchSlider?.value) || 1.0;
    state.bnVolume = Number(this.els.bnVolumeSlider?.value ?? 1.0);
    state.audioQuality = this.els.audioQualitySelect?.value || 'high';
    safeStorageSet(VOICE_PREF_STORAGE_KEY, state.bnVoicePref);
    state.bnAutoPlay = Boolean(this.els.bnAutoPlayCheckbox?.checked);
    state.enableMediaSession = Boolean(this.els.mediaSessionToggle?.checked);
    state.autoNextPageAudio = Boolean(this.els.autoNextAudioToggle?.checked);

    state.dailyGoalMinutes = Math.max(5, Number(this.els.dailyGoalMinutesInput?.value) || 20);
    state.dailyGoalCards = Math.max(3, Number(this.els.dailyGoalCardsInput?.value) || 10);
    state.autoScrollSpeed = Math.max(0.5, Number(this.els.autoScrollSpeedInput?.value) || 1.0);
    state.keepScreenAwake = Boolean(this.els.keepAwakeToggle?.checked);
    state.autoPreTranslateNextPage = Boolean(this.els.autoPreTranslateToggle?.checked);
    state.dailyReminderEnabled = Boolean(this.els.dailyReminderToggle?.checked);
    readerToolsUI.updateSpeedLabel();
    this.syncWakeLock(state.keepScreenAwake);

    state.developerMode = Boolean(this.els.developerModeToggle?.checked);
    state.model = this.els.modelSelect?.value || state.model;
    state.customModel = normalizeModelId(this.els.customModelInput?.value || '');
    state.backendBaseUrl = String(this.els.backendUrlInput?.value || '/api').trim() || '/api';

    await settingsManager.save(state);
    await translationCache.clearAll();
    this.close();
    await apiClient.checkHealth();
    eventBus.emit('toast', 'Preferences saved securely');
  }
}

export const settingsUI = new SettingsUI();
