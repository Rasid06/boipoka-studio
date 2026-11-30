/**
 * BoiPoka Studio v8 — Central-Registry-Driven Language, Variant & OCR Control Panel UI
 */

import { LANGUAGE_CODES } from '../config/constants.js';
import { filterLanguages, getRegistryEntry } from '../config/languageRegistry.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import {
  SOURCE_LANGUAGE_OPTIONS,
  TARGET_LANGUAGE_OPTIONS,
  getLanguageDisplayName,
  resolveCanonicalSelectionTag
} from '../language/languageConfig.js';
import { getOcrSelectOptions } from '../ocr/ocrCapabilityMatrix.js';
import { ocrManager } from '../ocr/ocrManager.js';
import { pdfManager } from '../pdf/pdfManager.js';
import { settingsManager } from '../storage/settingsManager.js';
import { translationManager } from '../translation/translationManager.js';
import { escapeHtml } from '../utils/helpers.js';

export class LanguageUI {
  init() {
    this.els = {
      langSearchInput: document.getElementById('langSearchInput'),
      sourceLangSelect: document.getElementById('sourceLangSelect'),
      sourceVariantSelect: document.getElementById('sourceVariantSelect'),
      targetLangSelect: document.getElementById('targetLangSelect'),
      targetVariantSelect: document.getElementById('targetVariantSelect'),
      langStatusBadge: document.getElementById('langStatusBadge'),
      redetectLangBtn: document.getElementById('redetectLangBtn'),
      ocrLangSelect: document.getElementById('ocrLangSelect'),
      ocrPageStatusBadge: document.getElementById('ocrPageStatusBadge'),
      ocrRetryBtn: document.getElementById('ocrRetryBtn'),
      ocrStatusStrip: document.getElementById('ocrStatusStrip'),
      ocrSpinner: document.getElementById('ocrSpinner'),
      ocrStatusText: document.getElementById('ocrStatusText'),
      ocrPauseResumeBtn: document.getElementById('ocrPauseResumeBtn'),
      ocrCancelBtn: document.getElementById('ocrCancelBtn')
    };

    this.populateLanguageSelectors('');
    this.populateOcrSelector();
    this._bindEvents();
    this.syncControlsFromState();
    this.renderLanguageStatus();
  }

  populateLanguageSelectors(searchQuery = '') {
    const state = stateManager.getState();
    const filtered = filterLanguages(searchQuery);
    const filteredIds = new Set(filtered.map((e) => e.id));

    if (this.els.sourceLangSelect) {
      const prevSrc = state.sourceLanguage || LANGUAGE_CODES.AUTO;
      const srcOpts = SOURCE_LANGUAGE_OPTIONS.filter(
        (opt) => opt.code === LANGUAGE_CODES.AUTO || opt.code === prevSrc || filteredIds.has(opt.code)
      );
      this.els.sourceLangSelect.innerHTML = srcOpts
        .map((opt) => {
          const text =
            opt.code === LANGUAGE_CODES.AUTO
              ? 'Auto Detect (Default)'
              : `${opt.label} — ${opt.nativeLabel}`;
          return `<option value="${escapeHtml(opt.code)}">${escapeHtml(text)}</option>`;
        })
        .join('');
      this.els.sourceLangSelect.value = prevSrc;
    }

    if (this.els.targetLangSelect) {
      const prevTgt = state.targetLanguage || LANGUAGE_CODES.BN;
      const prevEntryId = getRegistryEntry(prevTgt)?.id || prevTgt;
      const tgtOpts = TARGET_LANGUAGE_OPTIONS.filter(
        (opt) => opt.code === prevEntryId || filteredIds.has(opt.code)
      );
      this.els.targetLangSelect.innerHTML = tgtOpts
        .map((opt) => {
          const defTag = opt.isDefault ? ' — Default' : '';
          return `<option value="${escapeHtml(opt.code)}">${escapeHtml(`${opt.label} (${opt.nativeLabel})${defTag}`)}</option>`;
        })
        .join('');
      this.els.targetLangSelect.value = prevEntryId;
    }

    this._syncVariantDropdown('source');
    this._syncVariantDropdown('target');
  }

  _syncVariantDropdown(role) {
    const state = stateManager.getState();
    const selectEl = role === 'source' ? this.els.sourceVariantSelect : this.els.targetVariantSelect;
    if (!selectEl) return;

    const choice = role === 'source' ? state.sourceLanguage : state.targetLanguage;
    if (!choice || choice === LANGUAGE_CODES.AUTO) {
      selectEl.classList.add('hidden');
      selectEl.innerHTML = '';
      return;
    }

    const entry = getRegistryEntry(choice);
    if (!entry?.variants?.length) {
      selectEl.classList.add('hidden');
      selectEl.innerHTML = '';
      if (role === 'source') state.sourceVariant = '';
      else state.targetVariant = '';
      return;
    }

    selectEl.innerHTML = entry.variants
      .map((v) => `<option value="${escapeHtml(v.tag)}">${escapeHtml(v.label)}</option>`)
      .join('');

    const currentVariant = role === 'source' ? state.sourceVariant : state.targetVariant;
    const valid = entry.variants.some((v) => v.tag === currentVariant)
      ? currentVariant
      : entry.defaultVariant || entry.variants[0].tag;

    selectEl.value = valid;
    if (role === 'source') state.sourceVariant = valid;
    else state.targetVariant = valid;
    selectEl.classList.remove('hidden');
  }

  populateOcrSelector() {
    if (!this.els.ocrLangSelect) return;
    const options = getOcrSelectOptions();
    this.els.ocrLangSelect.innerHTML = options
      .map((opt) => {
        const suffix = opt.supported ? '' : ' [Unavailable]';
        return `<option value="${escapeHtml(opt.value)}" ${opt.supported ? '' : 'data-unsupported="1"'}>${escapeHtml(opt.label + suffix)}</option>`;
      })
      .join('');
    this.els.ocrLangSelect.value = stateManager.getState().ocr.languageConfig || 'auto';
  }

  _bindEvents() {
    this.els.langSearchInput?.addEventListener('input', (e) => {
      this.populateLanguageSelectors(e.target.value);
    });

    this.els.sourceLangSelect?.addEventListener('change', async (e) => {
      const val = e.target.value;
      const state = stateManager.getState();
      state.sourceLanguage = val;
      this._syncVariantDropdown('source');
      await settingsManager.save(state);
      this.renderLanguageStatus();
      const canon = resolveCanonicalSelectionTag(val, state.sourceVariant);
      eventBus.emit('toast', `Source language: ${getLanguageDisplayName(canon)}`);
    });

    this.els.sourceVariantSelect?.addEventListener('change', async (e) => {
      const state = stateManager.getState();
      state.sourceVariant = e.target.value;
      await settingsManager.save(state);
      this.renderLanguageStatus();
      eventBus.emit('toast', `Source variant: ${getLanguageDisplayName(state.sourceVariant)}`);
    });

    const handleTargetChange = async () => {
      const state = stateManager.getState();
      const newTargetTag = resolveCanonicalSelectionTag(state.targetLanguage, state.targetVariant);
      await settingsManager.save(state);
      eventBus.emit('language:targetChanged', newTargetTag);
      eventBus.emit('toast', `Translate To: ${getLanguageDisplayName(newTargetTag)}`);
      await translationManager.onTargetLanguageChanged(newTargetTag);
    };

    this.els.targetLangSelect?.addEventListener('change', async (e) => {
      const state = stateManager.getState();
      state.targetLanguage = e.target.value;
      this._syncVariantDropdown('target');
      await handleTargetChange();
    });

    this.els.targetVariantSelect?.addEventListener('change', async (e) => {
      const state = stateManager.getState();
      state.targetVariant = e.target.value;
      await handleTargetChange();
    });

    this.els.redetectLangBtn?.addEventListener('click', async () => {
      const state = stateManager.getState();
      state.sourceLanguage = LANGUAGE_CODES.AUTO;
      state.sourceVariant = '';
      if (this.els.sourceLangSelect) this.els.sourceLangSelect.value = LANGUAGE_CODES.AUTO;
      this._syncVariantDropdown('source');
      await settingsManager.save(state);
      if (state.pdfDoc) {
        state.detectedDocLanguage.statusText = 'Detecting language...';
        this.renderLanguageStatus();
        await pdfManager.detectDocumentLanguage();
        eventBus.emit('toast', stateManager.getState().detectedDocLanguage.statusText);
      } else {
        this.renderLanguageStatus();
      }
    });

    this.els.ocrLangSelect?.addEventListener('change', async (e) => {
      const val = e.target.value;
      const state = stateManager.getState();
      state.ocr.languageConfig = val;
      state.ocrLanguage = val;
      await settingsManager.save(state);
      if (val.startsWith('unsupported:')) {
        eventBus.emit('toast', {
          message: 'Translation supported for this language, but local OCR is unavailable.',
          type: 'error'
        });
      } else {
        eventBus.emit('toast', `OCR model set to: ${val}`);
      }
    });

    this.els.ocrRetryBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      ocrManager.enqueue(state.currentPage, {
        includeNeighbors: false,
        langOverride: this.els.ocrLangSelect?.value || state.ocr.languageConfig,
        forceRetry: true
      });
    });

    this.els.ocrPauseResumeBtn?.addEventListener('click', () => ocrManager.togglePause());
    this.els.ocrCancelBtn?.addEventListener('click', () => ocrManager.cancel(false));

    eventBus.on('language:updated', () => this.renderLanguageStatus());
    eventBus.on('page:changed', () => {
      this.renderLanguageStatus();
      this.renderOcrPageMeta();
    });
    eventBus.on('ocr:status', (payload) => this.renderOcrStrip(payload));
    eventBus.on('ocr:pageComplete', () => {
      this.renderOcrPageMeta();
      this.renderLanguageStatus();
    });
    eventBus.on('ocr:pageError', () => this.renderOcrPageMeta());
  }

  syncControlsFromState() {
    const state = stateManager.getState();
    const srcId = state.sourceLanguage === 'auto' ? 'auto' : getRegistryEntry(state.sourceLanguage)?.id || state.sourceLanguage;
    const tgtId = getRegistryEntry(state.targetLanguage)?.id || state.targetLanguage;
    if (this.els.sourceLangSelect) this.els.sourceLangSelect.value = srcId;
    if (this.els.targetLangSelect) this.els.targetLangSelect.value = tgtId;
    this._syncVariantDropdown('source');
    this._syncVariantDropdown('target');
    if (this.els.ocrLangSelect) this.els.ocrLangSelect.value = state.ocr.languageConfig || 'auto';
  }

  renderLanguageStatus() {
    const badge = this.els.langStatusBadge;
    if (!badge) return;
    const state = stateManager.getState();

    if (state.sourceLanguage !== LANGUAGE_CODES.AUTO) {
      const canon = resolveCanonicalSelectionTag(state.sourceLanguage, state.sourceVariant);
      badge.className =
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-500/30 text-[10px] font-medium text-sky-300';
      badge.textContent = `Manual: ${getLanguageDisplayName(canon)}`;
      return;
    }

    const pageDet = state.detectedDocLanguage?.perPage?.[state.currentPage];
    const det = pageDet || state.detectedDocLanguage;
    if (!det || !state.pdfDoc) {
      badge.className =
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-800 border border-zinc-700 text-[10px] text-zinc-400';
      badge.textContent = 'Auto Detect Ready';
      return;
    }

    const confPct = det.confidence ? ` (${Math.round(det.confidence * 100)}%)` : '';
    if (det.uncertain) {
      badge.className =
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-[10px] font-medium text-amber-300';
      badge.textContent = det.statusText || 'Language uncertain — choose manually';
    } else if (det.isMixed) {
      badge.className =
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-500/15 border border-violet-500/35 text-[10px] font-medium text-violet-300';
      badge.textContent = `${det.statusText}${confPct}`;
    } else {
      badge.className =
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-300';
      badge.textContent = `${det.statusText}${confPct}`;
    }
  }

  renderOcrPageMeta() {
    const badge = this.els.ocrPageStatusBadge;
    if (!badge) return;
    const state = stateManager.getState();
    const meta = state.ocr.pageMetadata?.[state.currentPage];
    if (!meta) {
      badge.className = 'text-[10px] text-zinc-500';
      badge.textContent = 'Native/Idle';
      return;
    }
    if (meta.status === 'unsupported') {
      badge.className = 'text-[10px] text-amber-300 font-medium';
      badge.textContent = 'OCR Unavailable';
      return;
    }
    if (meta.status === 'failed') {
      badge.className = 'text-[10px] text-rose-300 font-medium';
      badge.textContent = 'OCR Failed — Retry';
      return;
    }
    if (meta.status === 'native-text-usable') {
      badge.className = 'text-[10px] text-emerald-400';
      badge.textContent = 'Native Text';
      return;
    }
    const confStr = meta.confidence !== null && meta.confidence !== undefined ? `${meta.confidence}%` : '—';
    badge.className = meta.uncertain ? 'text-[10px] text-amber-300 font-medium' : 'text-[10px] text-violet-300 font-medium';
    badge.textContent = meta.uncertain
      ? `OCR Uncertain (${confStr})`
      : `OCR ${meta.languageConfig} (${confStr})`;
  }

  renderOcrStrip({ visible, paused, text }) {
    if (!this.els.ocrStatusStrip) return;
    this.els.ocrStatusStrip.classList.toggle('hidden', !visible);
    if (visible) {
      this.els.ocrStatusText.textContent = text;
      this.els.ocrSpinner.classList.toggle('hidden', Boolean(paused));
      this.els.ocrPauseResumeBtn.textContent = paused ? 'Resume' : 'Pause';
    }
  }
}

export const languageUI = new LanguageUI();
