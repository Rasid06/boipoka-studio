/**
 * BoiPoka Studio v13 — Translation Quality Control (TQC) & Document Glossary Panel UI
 */

import { QUALITY_DISCLAIMER } from '../config/constants.js';
import { getFontStackForLanguage, getTextDirection } from '../config/languageRegistry.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { resolveCanonicalSelectionTag } from '../language/languageConfig.js';
import { correctionService } from '../quality/correctionService.js';
import { glossaryManager } from '../quality/glossaryManager.js';
import { qualityController } from '../quality/qualityController.js';
import { settingsManager } from '../storage/settingsManager.js';
import { escapeHtml } from '../utils/helpers.js';

export class QualityUI {
  init() {
    this.els = {
      profileSelect: document.getElementById('qcProfileSelect'),
      autoQcToggle: document.getElementById('qcAutoReviewToggle'),
      qcPanelContainer: document.getElementById('qcPanelContainer'),
      glossaryForm: document.getElementById('glossaryAddForm'),
      glossarySourceInput: document.getElementById('glossarySourceInput'),
      glossaryTargetInput: document.getElementById('glossaryTargetInput'),
      glossaryNoteInput: document.getElementById('glossaryNoteInput'),
      glossaryListEl: document.getElementById('glossaryListContainer'),
      glossaryExportBtn: document.getElementById('glossaryExportBtn'),
      glossaryImportInput: document.getElementById('glossaryImportInput')
    };

    this._bindEvents();
    this.syncControls();
    this.renderQualityCard();
    this.renderGlossaryList();
  }

  _bindEvents() {
    this.els.profileSelect?.addEventListener('change', async (e) => {
      const state = stateManager.getState();
      state.translationProfile = e.target.value;
      await settingsManager.save(state);
      eventBus.emit('toast', `Translation profile: ${state.translationProfile}`);
    });

    this.els.autoQcToggle?.addEventListener('change', async (e) => {
      const state = stateManager.getState();
      state.enableAsyncQc = Boolean(e.target.checked);
      await settingsManager.save(state);
      eventBus.emit('toast', state.enableAsyncQc ? 'Auto quality review enabled' : 'Auto quality review disabled');
    });

    this.els.qcPanelContainer?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-qc-action]');
      if (!btn) return;
      const action = btn.dataset.qcAction;
      const lookup = stateManager.getState().currentLookup;
      if (!lookup?.qcRecord) return;

      if (action === 'accept') {
        lookup.qcRecord = correctionService.acceptCorrection(lookup.qcRecord);
        lookup.bangla = correctionService.getDisplayTranslation(lookup.qcRecord);
        eventBus.emit('lookup:result', { result: lookup, showTooltip: false });
        this.renderQualityCard();
        eventBus.emit('toast', 'Accepted reviewed translation');
      } else if (action === 'reject') {
        lookup.qcRecord = correctionService.rejectCorrection(lookup.qcRecord);
        lookup.bangla = correctionService.getDisplayTranslation(lookup.qcRecord);
        eventBus.emit('lookup:result', { result: lookup, showTooltip: false });
        this.renderQualityCard();
        eventBus.emit('toast', 'Kept initial translation');
      } else if (action === 'switch-initial') {
        lookup.qcRecord.activeVariant = 'initial';
        lookup.bangla = correctionService.getDisplayTranslation(lookup.qcRecord);
        eventBus.emit('lookup:result', { result: lookup, showTooltip: false });
        this.renderQualityCard();
      } else if (action === 'switch-reviewed') {
        lookup.qcRecord.activeVariant = 'reviewed';
        lookup.bangla = correctionService.getDisplayTranslation(lookup.qcRecord);
        eventBus.emit('lookup:result', { result: lookup, showTooltip: false });
        this.renderQualityCard();
      } else if (action === 'approve') {
        lookup.qcRecord = correctionService.toggleApprove(lookup.qcRecord);
        this.renderQualityCard();
      } else if (action === 'lock') {
        lookup.qcRecord = correctionService.toggleLock(lookup.qcRecord);
        this.renderQualityCard();
        eventBus.emit('toast', lookup.qcRecord.locked ? 'Translation locked' : 'Translation unlocked');
      } else if (action === 'retry-qc') {
        qualityController.reviewAsync(lookup, {}, { isManualRetry: true });
      } else if (action === 'save-manual') {
        const input = this.els.qcPanelContainer.querySelector('#qcManualEditArea');
        if (input) {
          lookup.qcRecord = correctionService.setManualEdit(lookup.qcRecord, input.value);
          lookup.bangla = correctionService.getDisplayTranslation(lookup.qcRecord);
          eventBus.emit('lookup:result', { result: lookup, showTooltip: false });
          this.renderQualityCard();
          eventBus.emit('toast', 'Saved manual translation edit');
        }
      }
    });

    this.els.glossaryForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const sourceTerm = this.els.glossarySourceInput?.value.trim();
      const targetTerm = this.els.glossaryTargetInput?.value.trim();
      const notes = this.els.glossaryNoteInput?.value.trim();
      if (!sourceTerm || !targetTerm) return;

      const state = stateManager.getState();
      const srcLang = state.sourceLanguage === 'auto'
        ? (state.detectedDocLanguage?.language && state.detectedDocLanguage.language !== 'mixed' && state.detectedDocLanguage.language !== 'und'
            ? state.detectedDocLanguage.language
            : 'en')
        : resolveCanonicalSelectionTag(state.sourceLanguage, state.sourceVariant);
      const tgtLang = resolveCanonicalSelectionTag(state.targetLanguage, state.targetVariant);

      await glossaryManager.addOrUpdate({
        sourceTerm,
        targetTerm,
        sourceLanguage: srcLang,
        targetLanguage: tgtLang,
        notes,
        approved: true,
        locked: false
      });

      this.els.glossarySourceInput.value = '';
      this.els.glossaryTargetInput.value = '';
      if (this.els.glossaryNoteInput) this.els.glossaryNoteInput.value = '';
      eventBus.emit('toast', `Added "${sourceTerm}" to document glossary`);
    });

    this.els.glossaryListEl?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-glossary-action]');
      if (!btn) return;
      const id = btn.dataset.glossaryId;
      const action = btn.dataset.glossaryAction;
      if (action === 'approve') await glossaryManager.toggleApprove(id);
      else if (action === 'lock') await glossaryManager.toggleLock(id);
      else if (action === 'delete') await glossaryManager.remove(id);
    });

    this.els.glossaryExportBtn?.addEventListener('click', () => {
      const json = glossaryManager.exportJson();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'BoiPoka_Glossary.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      eventBus.emit('toast', 'Exported BoiPoka_Glossary.json');
    });

    this.els.glossaryImportInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const count = await glossaryManager.importJson(text);
        eventBus.emit('toast', `Imported ${count} glossary entries`);
      } catch (err) {
        eventBus.emit('toast', `Invalid glossary file: ${err.message}`);
      }
      e.target.value = '';
    });

    eventBus.on('lookup:result', () => this.renderQualityCard());
    eventBus.on('quality:updated', () => this.renderQualityCard());
    eventBus.on('glossary:updated', () => this.renderGlossaryList());
    eventBus.on('pdf:loaded', () => this.renderGlossaryList());
  }

  syncControls() {
    const state = stateManager.getState();
    if (this.els.profileSelect) this.els.profileSelect.value = state.translationProfile;
    if (this.els.autoQcToggle) this.els.autoQcToggle.checked = Boolean(state.enableAsyncQc);
  }

  renderQualityCard() {
    const container = this.els.qcPanelContainer;
    if (!container) return;

    const lookup = stateManager.getState().currentLookup;
    if (!lookup || !lookup.qcRecord) {
      container.innerHTML = `
        <div class="p-4 rounded-2xl bg-zinc-950 border border-zinc-800 text-center text-xs text-zinc-500">
          Translate a word or passage with Book-Grade AI to inspect Quality Score, Initial vs Reviewed comparison, and approval controls.
        </div>
      `;
      return;
    }

    const qc = lookup.qcRecord;
    const scoreObj = qc.scoreResult;
    const srcDir = getTextDirection(qc.sourceLanguage);
    const tgtDir = getTextDirection(qc.targetLanguage);
    const tgtFont = getFontStackForLanguage(qc.targetLanguage);

    const scoreBadge = !scoreObj
      ? `<span class="px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-400 text-[10px]">Review ${escapeHtml(qc.reviewStatus)}</span>`
      : scoreObj.incomplete || scoreObj.uncertain || scoreObj.score === null
        ? `<span class="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px]" title="${escapeHtml(scoreObj.label || '')}">${escapeHtml(scoreObj.incomplete ? 'Incomplete Review (No Score)' : 'Uncertain Context (No Score)')}</span>`
        : `<span class="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-mono font-bold">${scoreObj.score}/100 (${escapeHtml(scoreObj.label)})</span>`;

    const missingInfo = scoreObj?.missingDimensions?.length
      ? `<p class="text-[10px] text-amber-300">Not evaluated: ${escapeHtml(scoreObj.missingDimensions.join(', '))}</p>`
      : '';

    const notesHtml = (qc.notes || []).length
      ? `<ul class="space-y-1 text-[11px] text-zinc-300 list-disc ps-4">${qc.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>`
      : `<p class="text-[11px] text-zinc-500">No issues flagged.</p>`;

    container.innerHTML = `
      <div class="p-3.5 rounded-2xl bg-zinc-950 border border-zinc-800 space-y-3 text-xs">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <span class="font-semibold text-zinc-200">Quality Review [${escapeHtml(qc.sourceLanguage)} → ${escapeHtml(qc.targetLanguage)}] (${escapeHtml(qc.reviewStatus)})</span>
          ${scoreBadge}
        </div>
        ${missingInfo}

        <p class="text-[10px] text-zinc-500 italic">${escapeHtml(QUALITY_DISCLAIMER)}</p>

        <div class="space-y-2">
          <div class="p-2.5 rounded-xl bg-zinc-900/70 border border-zinc-800">
            <div class="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">Original (${escapeHtml(qc.sourceLanguage)})</div>
            <p dir="${srcDir}" class="text-xs text-zinc-200 mt-1">${escapeHtml(qc.sourceText)}</p>
          </div>

          <div class="p-2.5 rounded-xl bg-zinc-900/70 border ${qc.activeVariant === 'initial' ? 'border-emerald-500/40' : 'border-zinc-800'}">
            <div class="flex items-center justify-between">
              <span class="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">Initial Translation</span>
              <button data-qc-action="switch-initial" class="text-[10px] text-emerald-300 hover:underline">Use Initial</button>
            </div>
            <p dir="${tgtDir}" style="font-family: ${escapeHtml(tgtFont)}" class="text-sm text-emerald-100 mt-1">${escapeHtml(qc.initialTranslation)}</p>
          </div>

          ${
            qc.reviewedTranslation
              ? `<div class="p-2.5 rounded-xl bg-emerald-950/30 border ${qc.activeVariant === 'reviewed' ? 'border-emerald-400/50' : 'border-emerald-500/20'}">
                  <div class="flex items-center justify-between">
                    <span class="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">Reviewed (${escapeHtml(qc.correctionType)})</span>
                    <button data-qc-action="switch-reviewed" class="text-[10px] text-emerald-300 hover:underline">Use Reviewed</button>
                  </div>
                  <p dir="${tgtDir}" style="font-family: ${escapeHtml(tgtFont)}" class="text-sm text-emerald-100 mt-1">${escapeHtml(qc.reviewedTranslation)}</p>
                  <div class="flex items-center gap-1.5 mt-2">
                    <button data-qc-action="accept" class="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-semibold">Accept</button>
                    <button data-qc-action="reject" class="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px]">Reject</button>
                  </div>
                </div>`
              : ''
          }
        </div>

        <div class="space-y-1">
          <div class="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">Reviewer &amp; Consistency Notes</div>
          ${notesHtml}
        </div>

        <div class="space-y-1.5 pt-2 border-t border-zinc-800">
          <label for="qcManualEditArea" class="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">Manual Edit</label>
          <textarea id="qcManualEditArea" dir="${tgtDir}" style="font-family: ${escapeHtml(tgtFont)}" rows="2" class="w-full bg-zinc-900 border border-zinc-800 rounded-xl p-2 text-xs text-zinc-100">${escapeHtml(correctionService.getDisplayTranslation(qc))}</textarea>
          <div class="flex flex-wrap items-center gap-1.5">
            <button data-qc-action="save-manual" class="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-semibold">Save Edit</button>
            <button data-qc-action="approve" class="px-2.5 py-1 rounded-lg ${qc.approved ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-500/40' : 'bg-zinc-800 text-zinc-300'} text-[10px] font-semibold">${qc.approved ? '✓ Approved' : 'Approve'}</button>
            <button data-qc-action="lock" class="px-2.5 py-1 rounded-lg ${qc.locked ? 'bg-amber-600/30 text-amber-200 border border-amber-500/40' : 'bg-zinc-800 text-zinc-300'} text-[10px] font-semibold">${qc.locked ? '🔒 Locked' : 'Lock'}</button>
            <button data-qc-action="retry-qc" class="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px]">🔄 Re-review</button>
          </div>
        </div>
      </div>
    `;
  }

  renderGlossaryList() {
    const listEl = this.els.glossaryListEl;
    if (!listEl) return;
    const entries = stateManager.getState().glossaryEntries || [];

    if (entries.length === 0) {
      listEl.innerHTML = `<p class="text-[11px] text-zinc-500 text-center py-4">No glossary terms yet. Add preferred terms above for consistent translations.</p>`;
      return;
    }

    listEl.innerHTML = entries
      .map(
        (g) => `
        <div class="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 flex items-start justify-between gap-2 text-xs">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-semibold text-white">${escapeHtml(g.sourceTerm)}</span>
              <span class="text-zinc-500">→</span>
              <span class="font-bn text-emerald-300 font-medium">${escapeHtml(g.targetTerm)}</span>
              <span class="px-1 py-0.5 rounded bg-zinc-900 text-[9px] text-zinc-400 font-mono">${escapeHtml(g.sourceLanguage)}→${escapeHtml(g.targetLanguage)}</span>
            </div>
            ${g.notes ? `<p class="text-[10px] text-zinc-400 mt-0.5">${escapeHtml(g.notes)}</p>` : ''}
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button data-glossary-action="approve" data-glossary-id="${escapeHtml(g.id)}" class="px-1.5 py-0.5 rounded text-[10px] ${g.approved ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-800 text-zinc-400'}" title="Approve term">${g.approved ? '✓' : '○'}</button>
            <button data-glossary-action="lock" data-glossary-id="${escapeHtml(g.id)}" class="px-1.5 py-0.5 rounded text-[10px] ${g.locked ? 'bg-amber-500/20 text-amber-300' : 'bg-zinc-800 text-zinc-400'}" title="Lock term">${g.locked ? '🔒' : '🔓'}</button>
            <button data-glossary-action="delete" data-glossary-id="${escapeHtml(g.id)}" class="px-1.5 py-0.5 rounded text-[10px] bg-zinc-900 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300" title="Delete">✕</button>
          </div>
        </div>
      `
      )
      .join('');
  }
}

export const qualityUI = new QualityUI();
