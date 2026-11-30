import test from 'node:test';
import assert from 'node:assert/strict';

import { QUALITY_DISCLAIMER } from '../../js/config/constants.js';
import { ConsistencyChecker } from '../../js/quality/consistencyChecker.js';
import { CorrectionService } from '../../js/quality/correctionService.js';
import { GlossaryManager } from '../../js/quality/glossaryManager.js';
import { computeWeightedQualityScore } from '../../js/quality/qualityScorer.js';
import { runDeterministicChecks } from '../../js/quality/translationValidator.js';

test('weighted quality scorer uses 35/25/20/10/10 weights ONLY when all 5 dimensions have evidence', () => {
  const res = computeWeightedQualityScore({
    meaningAccuracy: 100,
    contextualAccuracy: 80,
    grammarFluency: 90,
    terminologyConsistency: 100,
    completeness: 70
  });
  assert.equal(res.score, 90);
  assert.equal(res.incomplete, false);
  assert.equal(res.uncertain, false);
  assert.equal(res.disclaimer, QUALITY_DISCLAIMER);

  // Critical v8 fix: missing dimension must NOT fabricate fallback scores!
  const incompleteRes = computeWeightedQualityScore({
    meaningAccuracy: 90,
    contextualAccuracy: 85
  });
  assert.equal(incompleteRes.score, null);
  assert.equal(incompleteRes.incomplete, true);
  assert.equal(incompleteRes.uncertain, true);
  assert.deepEqual(incompleteRes.missingDimensions, [
    'grammarFluency',
    'terminologyConsistency',
    'completeness'
  ]);

  const uncertainRes = computeWeightedQualityScore(
    {
      meaningAccuracy: 90,
      contextualAccuracy: 90,
      grammarFluency: 90,
      terminologyConsistency: 90,
      completeness: 90
    },
    { insufficientContext: true }
  );
  assert.equal(uncertainRes.score, null);
  assert.equal(uncertainRes.uncertain, true);
});

test('glossary manager matches terms strictly by (sourceLanguage, targetLanguage) pair', () => {
  const gm = new GlossaryManager();
  const entries = [
    gm.createEntry({
      documentId: 'doc1',
      sourceTerm: 'monsoon',
      targetTerm: 'বর্ষাকাল',
      sourceLanguage: 'en',
      targetLanguage: 'bn',
      approved: true,
      locked: true
    }),
    gm.createEntry({
      documentId: 'doc1',
      sourceTerm: 'monsoon',
      targetTerm: 'mousson',
      sourceLanguage: 'en',
      targetLanguage: 'fr',
      approved: true
    })
  ];

  const bnMatches = gm.findMatchingTerms('The monsoon arrived early.', {
    sourceLanguage: 'en',
    targetLanguage: 'bn',
    documentId: 'doc1',
    entries
  });
  assert.equal(bnMatches.length, 1);
  assert.equal(bnMatches[0].targetTerm, 'বর্ষাকাল');

  const frMatches = gm.findMatchingTerms('The monsoon arrived early.', {
    sourceLanguage: 'en',
    targetLanguage: 'fr',
    documentId: 'doc1',
    entries
  });
  assert.equal(frMatches.length, 1);
  assert.equal(frMatches[0].targetTerm, 'mousson');
});

test('consistency checker and correction service enforce lock protection and max 1 auto pass', () => {
  const checker = new ConsistencyChecker();
  const glossary = [{ sourceTerm: 'sanctuary', targetTerm: 'আশ্রয়স্থল', locked: true }];

  const first = checker.check({
    sourceText: 'sanctuary',
    translatedText: 'নিরাপদ স্থান',
    targetLanguage: 'bn',
    glossaryMatches: glossary
  });
  assert.equal(first.consistent, false);

  const cs = new CorrectionService();
  let rec = cs.createRecord({
    sourceText: 'ephemeral',
    initialTranslation: 'স্বল্পস্থায়ী',
    sourceLanguage: 'en',
    targetLanguage: 'bn'
  });

  rec = cs.applyValidationResult(
    rec,
    { hasGenuineError: true, reviewedTranslation: 'ক্ষণস্থায়ী', correctionType: 'error' },
    { consistent: true, issues: [] }
  );
  assert.equal(rec.reviewedTranslation, 'ক্ষণস্থায়ী');
  assert.equal(rec.autoPassesCompleted, 1);

  const lockedRec = cs.toggleLock(rec);
  const afterLock = cs.applyValidationResult(
    lockedRec,
    { hasGenuineError: true, reviewedTranslation: 'অন্য কিছু' },
    { consistent: true, issues: [] },
    { isManualRetry: true }
  );
  assert.equal(afterLock.skippedOverwriteBecauseProtected, true);
  assert.equal(afterLock.reviewedTranslation, 'ক্ষণস্থায়ী');
});

test('deterministic validator checks numbers and expected target script', () => {
  const missingNums = runDeterministicChecks('Chapter 4 has 250 pages.', 'অধ্যায়ে অনেক পৃষ্ঠা আছে।', 'bn');
  assert.ok(missingNums.some((i) => i.category === 'numbers'));

  const arabicDigitsOk = runDeterministicChecks('Year 2026', 'سنة ٢٠٢٦', 'ar');
  assert.equal(arabicDigitsOk.length, 0);

  const wrongScript = runDeterministicChecks('Hello world', 'Bonjour le monde', 'ar');
  assert.ok(wrongScript.some((i) => i.category === 'language-pair'));
});
