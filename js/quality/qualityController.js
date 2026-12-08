/**
 * BoiPoka Studio v13 — Translation Quality Control (TQC) Orchestrator
 */

import { requestManager } from '../api/requestManager.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { perfMonitor } from '../utils/performance.js';
import { consistencyChecker } from './consistencyChecker.js';
import { correctionService } from './correctionService.js';
import { glossaryManager } from './glossaryManager.js';
import { translationValidator } from './translationValidator.js';

export class QualityController {
  createInitialRecord({ sourceText, initialTranslation, sourceLanguage, targetLanguage }) {
    return correctionService.createRecord({
      sourceText,
      initialTranslation,
      sourceLanguage,
      targetLanguage
    });
  }

  /**
   * Run asynchronous quality review without blocking initial translation display.
   */
  async reviewAsync(lookupResult, contextInfo = {}, options = {}) {
    const state = stateManager.getState();
    const { isManualRetry = false, onUpdated = null } = options;

    if (!state.enableAsyncQc && !isManualRetry) {
      if (lookupResult.qcRecord) {
        lookupResult.qcRecord.reviewStatus = 'disabled';
      }
      return lookupResult;
    }

    if (lookupResult.qcRecord?.locked || lookupResult.qcRecord?.approved) {
      return lookupResult;
    }

    if (!isManualRetry && (lookupResult.qcRecord?.autoPassesCompleted || 0) >= 1) {
      return lookupResult;
    }

    const ctrl = requestManager.replaceController('qc');
    const qcStart = performance.now();

    try {
      const glossaryMatches = glossaryManager.findMatchingTerms(lookupResult.english, {
        sourceLanguage: lookupResult.sourceLanguage,
        targetLanguage: lookupResult.targetLanguage,
        documentId: state.documentId
      });

      const consistencyResult = consistencyChecker.check({
        sourceText: lookupResult.english,
        translatedText: lookupResult.bangla,
        targetLanguage: lookupResult.targetLanguage,
        glossaryMatches
      });

      const validation = await translationValidator.validate({
        sourceText: lookupResult.english,
        initialTranslation: lookupResult.qcRecord?.initialTranslation || lookupResult.bangla,
        existingNuance: lookupResult.nuance || '',
        sourceLanguage: lookupResult.sourceLanguage,
        targetLanguage: lookupResult.targetLanguage,
        profile: state.translationProfile,
        literaryStyle: state.literaryStyle,
        contextInfo,
        consistencyResult,
        signal: ctrl.signal
      });

      const updatedRecord = correctionService.applyValidationResult(
        lookupResult.qcRecord,
        validation,
        consistencyResult,
        { isManualRetry }
      );

      lookupResult.qcRecord = updatedRecord;
      const finalTranslation = correctionService.getDisplayTranslation(updatedRecord);
      lookupResult.bangla = finalTranslation;
      lookupResult.translatedText = finalTranslation;
      lookupResult.qcStatus = updatedRecord.reviewStatus;
      if (typeof validation.contextNuance === 'string') {
        lookupResult.nuance = validation.contextNuance;
      } else if (updatedRecord.reviewStatus === 'corrected' && updatedRecord.reviewedTranslation) {
        // Prevent stale pre-QC nuance notes when QC modified wording without providing updated nuance
        lookupResult.nuance = '';
      }

      perfMonitor.recordQualityReview(performance.now() - qcStart, updatedRecord.reviewStatus === 'corrected');
      eventBus.emit('quality:updated', { lookupResult, qcRecord: updatedRecord });
      if (typeof onUpdated === 'function') onUpdated(lookupResult);
      return lookupResult;
    } catch (err) {
      if (err?.name === 'AbortError') return lookupResult;
      // Keep initial translation intact when background review fails
      if (lookupResult.qcRecord) {
        lookupResult.qcRecord.reviewStatus = 'human-review';
        lookupResult.qcRecord.notes = [
          'Automatic review could not complete; verify manually if needed.'
        ];
      }
      eventBus.emit('quality:updated', { lookupResult, qcRecord: lookupResult.qcRecord });
      eventBus.emit('quality:error', { lookupResult, error: err });
      return lookupResult;
    }
  }
}

export const qualityController = new QualityController();
