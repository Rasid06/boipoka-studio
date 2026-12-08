/**
 * BoiPoka Studio v13 — Translation Correction & Human-Approval Protection Service
 *
 * Rules:
 * - Preserves original source text, initial translation, and reviewed translation separately.
 * - Maximum of 1 normal automatic correction pass unless user explicitly requests retry.
 * - Never overwrites a user-approved or locked translation automatically.
 */

export class CorrectionService {
  /**
   * Build an immutable-history QC record around a translation result.
   */
  createRecord({
    sourceText,
    initialTranslation,
    sourceLanguage,
    targetLanguage
  }) {
    return {
      sourceText,
      initialTranslation,
      reviewedTranslation: '',
      activeVariant: 'initial', // 'initial' | 'reviewed' | 'manual'
      manualTranslation: '',
      approved: false,
      locked: false,
      autoPassesCompleted: 0,
      reviewStatus: 'pending', // 'pending' | 'verified' | 'corrected' | 'style-suggestion' | 'human-review' | 'disabled'
      correctionType: 'none', // 'none' | 'error' | 'style'
      notes: [],
      scoreResult: null,
      consistencyIssues: [],
      sourceLanguage,
      targetLanguage
    };
  }

  /**
   * Apply a validation review result to a QC record, enforcing max-1 pass & lock protection.
   */
  applyValidationResult(record, validation, consistencyResult, options = {}) {
    const { isManualRetry = false } = options;

    // Never overwrite user-approved or locked translation
    if (record.locked || record.approved) {
      return { ...record, skippedOverwriteBecauseProtected: true };
    }

    // Enforce max 1 normal automatic correction pass unless explicitly retried
    if (!isManualRetry && record.autoPassesCompleted >= 1) {
      return record;
    }

    const reviewed = (validation.reviewedTranslation || '').trim();
    const hasChange = reviewed && reviewed !== record.initialTranslation;

    let reviewStatus = 'verified';
    if (validation.needsHumanReview) {
      reviewStatus = 'human-review';
    } else if (hasChange && validation.hasGenuineError) {
      reviewStatus = 'corrected';
    } else if (hasChange) {
      reviewStatus = 'style-suggestion';
    }

    return {
      ...record,
      reviewedTranslation: hasChange ? reviewed : '',
      activeVariant: hasChange && validation.hasGenuineError ? 'reviewed' : record.activeVariant,
      autoPassesCompleted: record.autoPassesCompleted + 1,
      reviewStatus,
      correctionType: validation.correctionType || (validation.hasGenuineError ? 'error' : 'none'),
      notes: validation.notes || [],
      scoreResult: validation.scoreResult || null,
      consistencyIssues: consistencyResult?.issues || []
    };
  }

  getDisplayTranslation(record) {
    if (!record) return '';
    if (record.activeVariant === 'manual' && record.manualTranslation) {
      return record.manualTranslation;
    }
    if (record.activeVariant === 'reviewed' && record.reviewedTranslation) {
      return record.reviewedTranslation;
    }
    return record.initialTranslation;
  }

  acceptCorrection(record) {
    if (!record || !record.reviewedTranslation) return record;
    return {
      ...record,
      activeVariant: 'reviewed',
      approved: true
    };
  }

  rejectCorrection(record) {
    if (!record) return record;
    return {
      ...record,
      activeVariant: 'initial',
      reviewStatus: 'rejected'
    };
  }

  setManualEdit(record, editedText) {
    if (!record) return record;
    return {
      ...record,
      manualTranslation: String(editedText || '').trim(),
      activeVariant: 'manual',
      approved: true
    };
  }

  toggleApprove(record) {
    if (!record) return record;
    return { ...record, approved: !record.approved };
  }

  toggleLock(record) {
    if (!record) return record;
    const nextLocked = !record.locked;
    return { ...record, locked: nextLocked, approved: nextLocked ? true : record.approved };
  }
}

export const correctionService = new CorrectionService();
