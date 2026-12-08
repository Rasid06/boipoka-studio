/**
 * BoiPoka Studio v13 — Accessible Combobox Language Pickers, Variants & Capability Control UI
 */

import { aiProvider } from '../api/aiProvider.js';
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
    this._highlightedIdx = { source: 0, target: 0 };
    this._outsideClickHandler = null;

    this.els = {
      langSummaryPillBtn: document.getElementById('langSummaryPillBtn'),
      langSummaryPillText: document.getElementById('langSummaryPillText'),
      mobileLangTriggerBtn: document.getElementById('mobileLangTriggerBtn'),
      mobileLangSummaryText: document.getElementById('mobileLangSummaryText'),
      langSummaryDot: document.getElementById('langSummaryDot'),
      langPortalPopover: document.getElementById('langPortalPopover'),
      closeLangPortalBtn: document.getElementById('closeLangPortalBtn'),

      sourceComboWrapper: document.getElementById('sourceComboWrapper'),
      sourceComboBtn: document.getElementById('sourceLangComboBtn'),
      sourceComboBtnText: document.getElementById('sourceLangComboBtnText'),
      sourcePopover: document.getElementById('sourceLangPopover'),
      sourceSearchInput: document.getElementById('sourceLangSearchInput'),
      sourceListbox: document.getElementById('sourceLangListbox'),
      sourceLangSelect: document.getElementById('sourceLangSelect'),
      sourceVariantSelect: document.getElementById('sourceVariantSelect'),

      targetComboWrapper: document.getElementById('targetComboWrapper'),
      targetComboBtn: document.getElementById('targetLangComboBtn'),
      targetComboBtnText: document.getElementById('targetLangComboBtnText'),
      targetPopover: document.getElementById('targetLangPopover'),
      targetSearchInput: document.getElementById('targetLangSearchInput'),
      targetListbox: document.getElementById('targetLangListbox'),
      targetLangSelect: document.getElementById('targetLangSelect'),
      targetVariantSelect: document.getElementById('targetVariantSelect'),

      langStatusBadge: document.getElementById('langStatusBadge'),
      langCapabilityNotice: document.getElementById('langCapabilityNotice'),
      redetectLangBtn: document.getElementById('redetectLangBtn'),
      ocrLangSelect: document.getElementById('ocrLangSelect'),
      ocrPageStatusBadge: document.getElementById('ocrPageStatusBadge'),
      ocrRetryBtn: document.getElementById('ocrRetryBtn'),
      subOcrPageBtn: document.getElementById('subOcrPageBtn'),
      modeBasicBtn: document.getElementById('modeBasicBtn'),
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
    this.updateCapabilityControls();
  }

  _formatOptionLabel(opt, role) {
    if (role === 'source') {
      return opt.code === LANGUAGE_CODES.AUTO ? 'Auto Detect (Default)' : `${opt.label} — ${opt.nativeLabel}`;
    }
    const defTag = opt.isDefault ? ' — Default' : '';
    return `${opt.label} (${opt.nativeLabel})${defTag}`;
  }

  populateLanguageSelectors() {
    const state = stateManager.getState();

    if (this.els.sourceLangSelect) {
      const prevSrc = state.sourceLanguage || LANGUAGE_CODES.AUTO;
      this.els.sourceLangSelect.innerHTML = SOURCE_LANGUAGE_OPTIONS.map(
        (opt) => `<option value="${escapeHtml(opt.code)}">${escapeHtml(this._formatOptionLabel(opt, 'source'))}</option>`
      ).join('');
      this.els.sourceLangSelect.value = prevSrc;
    }

    if (this.els.targetLangSelect) {
      const prevTgt = state.targetLanguage || LANGUAGE_CODES.BN;
      const prevEntryId = getRegistryEntry(prevTgt)?.id || prevTgt;
      this.els.targetLangSelect.innerHTML = TARGET_LANGUAGE_OPTIONS.map(
        (opt) => `<option value="${escapeHtml(opt.code)}">${escapeHtml(this._formatOptionLabel(opt, 'target'))}</option>`
      ).join('');
      this.els.targetLangSelect.value = prevEntryId;
    }

    this._renderComboboxList('source', this.els.sourceSearchInput?.value || '');
    this._renderComboboxList('target', this.els.targetSearchInput?.value || '');
    this._syncComboButtonText();
    this._syncVariantDropdown('source');
    this._syncVariantDropdown('target');
  }

  _syncComboButtonText() {
    const state = stateManager.getState();
    const srcCode = state.sourceLanguage || LANGUAGE_CODES.AUTO;
    const srcOpt = SOURCE_LANGUAGE_OPTIONS.find((o) => o.code === srcCode);
    if (this.els.sourceComboBtnText && srcOpt) {
      this.els.sourceComboBtnText.textContent = this._formatOptionLabel(srcOpt, 'source');
    }

    const tgtId = getRegistryEntry(state.targetLanguage)?.id || state.targetLanguage || LANGUAGE_CODES.BN;
    const tgtOpt = TARGET_LANGUAGE_OPTIONS.find((o) => o.code === tgtId);
    if (this.els.targetComboBtnText && tgtOpt) {
      this.els.targetComboBtnText.textContent = this._formatOptionLabel(tgtOpt, 'target');
    }
    this.syncSummaryPill();
  }

  syncSummaryPill() {
    if (!this.els.langSummaryPillText) return;
    const state = stateManager.getState();
    let srcShort = 'AUTO';
    if (state.sourceLanguage !== LANGUAGE_CODES.AUTO) {
      const canon = resolveCanonicalSelectionTag(state.sourceLanguage, state.sourceVariant);
      srcShort = String(canon || state.sourceLanguage).split('-')[0].toUpperCase();
    } else if (state.pdfDoc) {
      const pageDet = state.detectedDocLanguage?.perPage?.[state.currentPage];
      const det = pageDet || state.detectedDocLanguage;
      if (det?.language && !det.uncertain && det.language !== 'auto' && det.language !== 'und') {
        srcShort = det.isMixed
          ? 'MIX'
          : String(det.language).split('-')[0].toUpperCase();
      }
    }

    const tgtCanon = resolveCanonicalSelectionTag(state.targetLanguage || LANGUAGE_CODES.BN, state.targetVariant);
    const tgtEntry = getRegistryEntry(tgtCanon);
    const tgtCode = String(tgtCanon || 'bn').split('-')[0].toUpperCase();
    const tgtShort = tgtEntry?.nativeName && tgtCode === 'BN'
      ? `BN (${tgtEntry.nativeName})`
      : `${tgtCode} (${tgtEntry?.englishName?.split('/')[0]?.trim() || tgtCode})`;
    const label = `${srcShort} → ${tgtShort}`;
    this.els.langSummaryPillText.textContent = label;
    if (this.els.mobileLangSummaryText) this.els.mobileLangSummaryText.textContent = label;
  }

  openLangPortal(anchorEl = null) {
    const portal = this.els.langPortalPopover;
    const trigger = anchorEl || this.els.langSummaryPillBtn;
    if (!portal || !trigger) return;
    portal.classList.remove('hidden');
    this.els.langSummaryPillBtn?.setAttribute('aria-expanded', 'true');

    if (typeof window !== 'undefined') {
      const r = trigger.getBoundingClientRect();
      const width = portal.offsetWidth || Math.min(400, window.innerWidth - 16);
      const validAnchor = r && r.width > 0;
      const centeredLeft = validAnchor ? r.left + r.width / 2 - width / 2 : (window.innerWidth - width) / 2;
      const top = validAnchor ? Math.min(window.innerHeight - 180, r.bottom + 8) : 60;
      const clampedLeft = Math.max(8, Math.min(window.innerWidth - width - 8, centeredLeft));
      portal.style.top = `${Math.max(56, Math.round(top))}px`;
      portal.style.left = `${Math.round(clampedLeft)}px`;
    }
  }

  closeLangPortal(returnFocus = false) {
    this._closePopover('source', false);
    this._closePopover('target', false);
    this.els.langPortalPopover?.classList.add('hidden');
    this.els.langSummaryPillBtn?.setAttribute('aria-expanded', 'false');
    if (returnFocus) this.els.langSummaryPillBtn?.focus();
  }

  _renderComboboxList(role, query = '') {
    const listbox = role === 'source' ? this.els.sourceListbox : this.els.targetListbox;
    if (!listbox) return;

    const state = stateManager.getState();
    const filteredIds = new Set(filterLanguages(query).map((e) => e.id));
    const sourceList = role === 'source' ? SOURCE_LANGUAGE_OPTIONS : TARGET_LANGUAGE_OPTIONS;
    const q = String(query || '').trim().toLowerCase();

    const opts = sourceList.filter((opt) => {
      if (opt.code === LANGUAGE_CODES.AUTO) return !q || 'auto detect'.includes(q);
      return filteredIds.has(opt.code);
    });

    const selectedCode =
      role === 'source'
        ? state.sourceLanguage || LANGUAGE_CODES.AUTO
        : getRegistryEntry(state.targetLanguage)?.id || state.targetLanguage || LANGUAGE_CODES.BN;

    if (opts.length === 0) {
      listbox.innerHTML = '<li class="px-2.5 py-2 text-zinc-500 italic">No matching languages</li>';
      return;
    }

    this._highlightedIdx[role] = Math.max(0, opts.findIndex((o) => o.code === selectedCode));
    listbox.innerHTML = opts
      .map((opt, idx) => {
        const isSelected = opt.code === selectedCode;
        const entry = opt.code === 'auto' ? null : getRegistryEntry(opt.code);
        const dirBadge = entry?.direction === 'rtl' ? '<span class="px-1 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[9px] font-mono">RTL</span>' : '';
        const optId = `${role}-lang-opt-${opt.code}`;
        return `<li id="${escapeHtml(optId)}" role="option" data-lang-code="${escapeHtml(opt.code)}" data-opt-idx="${idx}" aria-selected="${isSelected ? 'true' : 'false'}" class="px-2.5 py-1.5 rounded-lg cursor-pointer flex items-center justify-between gap-2 ${isSelected ? 'bg-emerald-600/25 text-emerald-200 font-semibold' : 'text-zinc-200 hover:bg-zinc-800'}">
          <span class="truncate">${escapeHtml(this._formatOptionLabel(opt, role))}</span>
          ${dirBadge}
        </li>`;
      })
      .join('');
    this._applyHighlight(role);
  }

  _applyHighlight(role) {
    const listbox = role === 'source' ? this.els.sourceListbox : this.els.targetListbox;
    const comboBtn = role === 'source' ? this.els.sourceComboBtn : this.els.targetComboBtn;
    if (!listbox) return;
    const items = Array.from(listbox.querySelectorAll('[role="option"]'));
    if (!items.length) return;
    const idx = Math.max(0, Math.min(items.length - 1, this._highlightedIdx[role] || 0));
    this._highlightedIdx[role] = idx;
    items.forEach((el, i) => {
      el.classList.toggle('ring-1', i === idx);
      el.classList.toggle('ring-emerald-400', i === idx);
      el.classList.toggle('bg-zinc-800', i === idx && el.getAttribute('aria-selected') !== 'true');
    });
    const active = items[idx];
    if (comboBtn && active?.id) comboBtn.setAttribute('aria-activedescendant', active.id);
    active?.scrollIntoView?.({ block: 'nearest' });
  }

  _openPopover(role) {
    if (this.els.langPortalPopover?.classList.contains('hidden')) {
      this.openLangPortal();
    }
    const otherRole = role === 'source' ? 'target' : 'source';
    this._closePopover(otherRole, false);

    const popover = role === 'source' ? this.els.sourcePopover : this.els.targetPopover;
    const comboBtn = role === 'source' ? this.els.sourceComboBtn : this.els.targetComboBtn;
    const searchInput = role === 'source' ? this.els.sourceSearchInput : this.els.targetSearchInput;
    if (!popover || !comboBtn) return;

    popover.classList.remove('hidden');
    comboBtn.setAttribute('aria-expanded', 'true');
    if (searchInput) {
      searchInput.value = '';
      this._renderComboboxList(role, '');
      searchInput.focus();
    }
  }

  _closePopover(role, returnFocus = false) {
    const popover = role === 'source' ? this.els.sourcePopover : this.els.targetPopover;
    const comboBtn = role === 'source' ? this.els.sourceComboBtn : this.els.targetComboBtn;
    popover?.classList.add('hidden');
    comboBtn?.setAttribute('aria-expanded', 'false');
    if (returnFocus) comboBtn?.focus();
  }

  _selectLanguageFromCombobox(role, code) {
    if (!code) return;
    const sel = role === 'source' ? this.els.sourceLangSelect : this.els.targetLangSelect;
    if (sel) {
      sel.value = code;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    this._closePopover(role, true);
  }

  _setupCombobox(role) {
    const comboBtn = role === 'source' ? this.els.sourceComboBtn : this.els.targetComboBtn;
    const popover = role === 'source' ? this.els.sourcePopover : this.els.targetPopover;
    const searchInput = role === 'source' ? this.els.sourceSearchInput : this.els.targetSearchInput;
    const listbox = role === 'source' ? this.els.sourceListbox : this.els.targetListbox;
    if (!comboBtn || !popover) return;

    comboBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = !popover.classList.contains('hidden');
      if (isOpen) this._closePopover(role, false);
      else this._openPopover(role);
    });

    const handleKey = (e) => {
      const items = listbox ? Array.from(listbox.querySelectorAll('[role="option"]')) : [];
      if (e.key === 'Escape') {
        e.preventDefault();
        this._closePopover(role, true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (popover.classList.contains('hidden')) {
          this._openPopover(role);
          return;
        }
        this._highlightedIdx[role] = Math.min(Math.max(0, items.length - 1), (this._highlightedIdx[role] || 0) + 1);
        this._applyHighlight(role);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this._highlightedIdx[role] = Math.max(0, (this._highlightedIdx[role] || 0) - 1);
        this._applyHighlight(role);
      } else if (e.key === 'Enter' && !popover.classList.contains('hidden')) {
        e.preventDefault();
        const active = items[this._highlightedIdx[role] || 0];
        if (active?.dataset?.langCode) {
          this._selectLanguageFromCombobox(role, active.dataset.langCode);
        }
      }
    };

    comboBtn.addEventListener('keydown', handleKey);
    searchInput?.addEventListener('keydown', handleKey);
    searchInput?.addEventListener('input', (e) => {
      this._highlightedIdx[role] = 0;
      this._renderComboboxList(role, e.target.value);
    });

    listbox?.addEventListener('click', (e) => {
      const opt = e.target.closest('[role="option"]');
      if (opt?.dataset?.langCode) {
        this._selectLanguageFromCombobox(role, opt.dataset.langCode);
      }
    });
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

  /**
   * Enforce truthful capability matrix in UI: disable unsupported Instant / OCR / TTS actions cleanly
   * with clear user-facing notices and zero fake success states.
   */
  updateCapabilityControls() {
    const state = stateManager.getState();
    const srcTag =
      state.sourceLanguage === LANGUAGE_CODES.AUTO
        ? state.detectedDocLanguage?.language || 'auto'
        : resolveCanonicalSelectionTag(state.sourceLanguage, state.sourceVariant);
    const tgtTag = resolveCanonicalSelectionTag(state.targetLanguage || LANGUAGE_CODES.BN, state.targetVariant);

    const instantCap = aiProvider.checkPairCapability(srcTag, tgtTag, 'basic');
    const ocrPref = state.ocr.languageConfig || state.ocrLanguage || 'auto';
    const ocrUnsupported = ocrPref.startsWith('unsupported:');

    const notes = [];
    if (!instantCap.supported) {
      notes.push(instantCap.reason);
      if (this.els.modeBasicBtn) {
        this.els.modeBasicBtn.disabled = true;
        this.els.modeBasicBtn.title = instantCap.reason;
        this.els.modeBasicBtn.classList.add('opacity-45', 'cursor-not-allowed');
      }
      if (state.translationMode === 'basic') {
        eventBus.emit('mode:forceBookAi', instantCap.reason);
      }
    } else if (this.els.modeBasicBtn) {
      this.els.modeBasicBtn.disabled = false;
      this.els.modeBasicBtn.title = 'Instant Translation Mode';
      this.els.modeBasicBtn.classList.remove('opacity-45', 'cursor-not-allowed');
    }

    const srcEntry = srcTag !== 'auto' && srcTag !== 'und' && srcTag !== 'mixed' ? getRegistryEntry(srcTag) : null;
    const tgtEntry = getRegistryEntry(tgtTag);
    if (srcEntry?.ocr?.supported === false || ocrUnsupported) {
      notes.push(srcEntry?.ocr?.note || 'Local OCR unavailable for this language.');
    }
    if (srcEntry?.tts?.supported === false) {
      notes.push(`Audio TTS unavailable for ${srcEntry.englishName}.`);
    }
    if (tgtEntry?.tts?.supported === false) {
      notes.push(`Audio TTS unavailable for ${tgtEntry.englishName}.`);
    }

    if (this.els.ocrRetryBtn) {
      this.els.ocrRetryBtn.disabled = ocrUnsupported;
      this.els.ocrRetryBtn.title = ocrUnsupported ? 'Local OCR unavailable for this selected language.' : 'Run / Retry OCR on Current Page';
    }
    if (this.els.subOcrPageBtn) {
      this.els.subOcrPageBtn.disabled = ocrUnsupported;
      this.els.subOcrPageBtn.title = ocrUnsupported ? 'Local OCR unavailable for this selected language.' : 'Run Web Worker OCR on scanned pages';
    }

    const unique = Array.from(new Set(notes));
    if (this.els.langCapabilityNotice) {
      if (unique.length > 0) {
        this.els.langCapabilityNotice.textContent = unique[0];
        this.els.langCapabilityNotice.title = unique.join(' • ');
        this.els.langCapabilityNotice.classList.remove('hidden');
      } else {
        this.els.langCapabilityNotice.classList.add('hidden');
        this.els.langCapabilityNotice.textContent = '';
      }
    }
    if (this.els.langSummaryDot) {
      const hasNotice = unique.length > 0;
      this.els.langSummaryDot.className = hasNotice
        ? 'w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0'
        : 'w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0';
    }
  }

  _bindEvents() {
    this._setupCombobox('source');
    this._setupCombobox('target');

    this.els.langSummaryPillBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = this.els.langPortalPopover?.classList.contains('hidden');
      if (isHidden) this.openLangPortal();
      else this.closeLangPortal(false);
    });
    this.els.mobileLangTriggerBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      document.getElementById('workspaceMenuPopover')?.classList.add('hidden');
      document.getElementById('workspaceMenuBtn')?.setAttribute('aria-expanded', 'false');
      this.openLangPortal(this.els.mobileLangTriggerBtn);
    });
    this.els.closeLangPortalBtn?.addEventListener('click', () => this.closeLangPortal(true));
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => {
        if (this.els.langPortalPopover && !this.els.langPortalPopover.classList.contains('hidden')) {
          this.openLangPortal();
        }
      });
    }

    if (typeof document !== 'undefined') {
      this._outsideClickHandler = (e) => {
        if (e.target && e.target.isConnected === false) return;
        if (!this.els.sourceComboWrapper?.contains(e.target)) this._closePopover('source', false);
        if (!this.els.targetComboWrapper?.contains(e.target)) this._closePopover('target', false);
        if (
          this.els.langPortalPopover &&
          !this.els.langPortalPopover.classList.contains('hidden') &&
          !this.els.langPortalPopover.contains(e.target) &&
          !this.els.langSummaryPillBtn?.contains(e.target) &&
          !this.els.mobileLangTriggerBtn?.contains(e.target)
        ) {
          this.closeLangPortal(false);
        }
      };
      document.addEventListener('click', this._outsideClickHandler);
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.els.langPortalPopover && !this.els.langPortalPopover.classList.contains('hidden')) {
          this.closeLangPortal(true);
        }
      });
    }

    this.els.sourceLangSelect?.addEventListener('change', async (e) => {
      const val = e.target.value;
      const state = stateManager.getState();
      state.sourceLanguage = val;
      this._syncVariantDropdown('source');
      this._syncComboButtonText();
      this._renderComboboxList('source', this.els.sourceSearchInput?.value || '');
      await settingsManager.save(state);
      this.renderLanguageStatus();
      this.updateCapabilityControls();
      const canon = resolveCanonicalSelectionTag(val, state.sourceVariant);
      eventBus.emit('toast', `Source language: ${getLanguageDisplayName(canon)}`);
    });

    this.els.sourceVariantSelect?.addEventListener('change', async (e) => {
      const state = stateManager.getState();
      state.sourceVariant = e.target.value;
      await settingsManager.save(state);
      this.renderLanguageStatus();
      this.updateCapabilityControls();
      eventBus.emit('toast', `Source variant: ${getLanguageDisplayName(state.sourceVariant)}`);
    });

    const handleTargetChange = async () => {
      const state = stateManager.getState();
      const newTargetTag = resolveCanonicalSelectionTag(state.targetLanguage, state.targetVariant);
      this._syncComboButtonText();
      this._renderComboboxList('target', this.els.targetSearchInput?.value || '');
      await settingsManager.save(state);
      this.updateCapabilityControls();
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
      this._syncComboButtonText();
      this._syncVariantDropdown('source');
      await settingsManager.save(state);
      this.updateCapabilityControls();
      if (state.pdfDoc) {
        state.detectedDocLanguage.statusText = 'Detecting language...';
        this.renderLanguageStatus();
        await pdfManager.detectDocumentLanguage();
        this.updateCapabilityControls();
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
      this.updateCapabilityControls();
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

    eventBus.on('language:updated', () => {
      this.renderLanguageStatus();
      this.updateCapabilityControls();
    });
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
    this._syncComboButtonText();
    this._renderComboboxList('source', '');
    this._renderComboboxList('target', '');
    this._syncVariantDropdown('source');
    this._syncVariantDropdown('target');
    const ocrPref = state.ocr.languageConfig || state.ocrLanguage || 'auto';
    state.ocr.languageConfig = ocrPref;
    state.ocrLanguage = ocrPref;
    if (this.els.ocrLangSelect) this.els.ocrLangSelect.value = ocrPref;
    this.updateCapabilityControls();
  }

  renderLanguageStatus() {
    this.syncSummaryPill();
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
