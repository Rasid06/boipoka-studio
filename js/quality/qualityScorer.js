/**
 * BoiPoka Studio v13 — Evidence-Based Weighted Translation Quality Scorer
 *
 * Critical rule (v8 fix):
 * NEVER substitute fabricated default subscores for missing dimensions.
 * If any required dimension is missing or un-evaluated, return no numeric total score
 * and clearly list which dimensions lacked review evidence.
 */

import { QUALITY_DISCLAIMER, QUALITY_WEIGHTS } from '../config/constants.js';

const REQUIRED_DIMENSIONS = [
  'meaningAccuracy',
  'contextualAccuracy',
  'grammarFluency',
  'terminologyConsistency',
  'completeness'
];

export function computeWeightedQualityScore(subscores = {}, options = {}) {
  const { insufficientContext = false } = options;

  const normalized = {};
  const evaluatedDimensions = [];
  const missingDimensions = [];

  for (const dim of REQUIRED_DIMENSIONS) {
    const raw = subscores?.[dim];
    const num = typeof raw === 'number' ? raw : raw !== null && raw !== undefined && raw !== '' ? Number(raw) : NaN;
    if (Number.isFinite(num) && num >= 0 && num <= 100) {
      normalized[dim] = Math.round(num);
      evaluatedDimensions.push(dim);
    } else {
      normalized[dim] = null;
      missingDimensions.push(dim);
    }
  }

  if (insufficientContext || missingDimensions.length > 0) {
    return {
      score: null,
      incomplete: missingDimensions.length > 0,
      uncertain: true,
      evaluatedDimensions,
      missingDimensions,
      breakdown: normalized,
      disclaimer: QUALITY_DISCLAIMER,
      label: insufficientContext
        ? 'Insufficient context — numeric score withheld'
        : `Incomplete review (missing: ${missingDimensions.join(', ')})`
    };
  }

  const weighted =
    normalized.meaningAccuracy * QUALITY_WEIGHTS.meaningAccuracy +
    normalized.contextualAccuracy * QUALITY_WEIGHTS.contextualAccuracy +
    normalized.grammarFluency * QUALITY_WEIGHTS.grammarFluency +
    normalized.terminologyConsistency * QUALITY_WEIGHTS.terminologyConsistency +
    normalized.completeness * QUALITY_WEIGHTS.completeness;

  const score = Math.round(weighted);

  return {
    score,
    incomplete: false,
    uncertain: false,
    evaluatedDimensions,
    missingDimensions: [],
    breakdown: normalized,
    disclaimer: QUALITY_DISCLAIMER,
    label: score >= 88 ? 'High Quality' : score >= 72 ? 'Good' : 'Needs Human Review'
  };
}
