/**
 * BoiPoka Studio v13 — Multilingual Translation Validator
 * Runs deterministic script/number/completeness checks + 10-criteria AI quality review
 * without fabricating missing subscores.
 */

import { aiProvider } from '../api/aiProvider.js';
import { canonicalizeLanguageTag, getRegistryEntry } from '../config/languageRegistry.js';
import { getLanguageDisplayName } from '../language/languageConfig.js';
import { analyzeScript } from '../language/scriptDetector.js';
import { buildProfileInstructions } from '../translation/translationService.js';
import { computeWeightedQualityScore } from './qualityScorer.js';

const NON_LATIN_EXPECTED_SCRIPTS = {
  bn: 'Beng',
  ar: 'Arab',
  fa: 'Arab',
  hi: 'Deva',
  ta: 'Taml',
  el: 'Grek',
  ru: 'Cyrl',
  'sr-Cyrl': 'Cyrl',
  'zh-Hans': 'Hani',
  'zh-Hant': 'Hani',
  zh: 'Hani',
  ja: 'Jpan'
};

export function runDeterministicChecks(sourceText, translatedText, targetLanguage = null) {
  const issues = [];
  const srcNums = String(sourceText || '').match(/\d+(?:[.,]\d+)?/g) || [];
  // Match ASCII, Bengali, Arabic-Indic, and Extended Arabic-Indic (Persian) digits
  const tgtNums =
    String(translatedText || '').match(/[\d\u09E6-\u09EF\u0660-\u0669\u06F0-\u06F9]+(?:[.,][\d\u09E6-\u09EF\u0660-\u0669\u06F0-\u06F9]+)?/g) ||
    [];

  if (srcNums.length > 0 && tgtNums.length === 0) {
    issues.push({
      kind: 'error',
      category: 'numbers',
      message: 'Numeric values in source text appear missing in translation.'
    });
  }

  const srcLen = String(sourceText || '').trim().length;
  const tgtLen = String(translatedText || '').trim().length;
  if (srcLen > 45 && tgtLen < srcLen * 0.16) {
    issues.push({
      kind: 'error',
      category: 'completeness',
      message: 'Translation appears significantly shorter than source text; verify completeness.'
    });
  }

  // Verify target script presence for distinct non-Latin target languages
  if (targetLanguage && tgtLen >= 6) {
    const canon = canonicalizeLanguageTag(targetLanguage);
    const expectedScript = NON_LATIN_EXPECTED_SCRIPTS[canon];
    if (expectedScript) {
      const stats = analyzeScript(translatedText);
      const count =
        expectedScript === 'Jpan'
          ? (stats.counts.Hira || 0) + (stats.counts.Kana || 0) + (stats.counts.Hani || 0)
          : expectedScript === 'Hani'
            ? (stats.counts.Hani || 0)
            : (stats.counts[expectedScript] || 0);

      if (stats.totalLetters >= 6 && count === 0) {
        const name = getRegistryEntry(canon)?.englishName || canon;
        issues.push({
          kind: 'error',
          category: 'language-pair',
          message: `Output does not appear to be written in the expected ${name} script (${expectedScript}).`
        });
      }
    }
  }

  return issues;
}

export class TranslationValidator {
  async validate({
    sourceText,
    initialTranslation,
    existingNuance = '',
    sourceLanguage,
    targetLanguage,
    profile,
    literaryStyle,
    contextInfo = {},
    consistencyResult = { consistent: true, issues: [] },
    signal = null
  }) {
    const deterministicIssues = runDeterministicChecks(sourceText, initialTranslation, targetLanguage);
    const hasSufficientContext = String(sourceText || '').trim().length >= 8;

    const srcName = getLanguageDisplayName(sourceLanguage);
    const tgtName = getLanguageDisplayName(targetLanguage);
    const profileGuidance = buildProfileInstructions(profile, literaryStyle, targetLanguage, false);
    const bookCtx = contextInfo?.documentTitle ? `Book/Document: "${contextInfo.documentTitle}". ` : '';

    const { data, latencyMs } = await aiProvider.generateStructured({
      systemInstruction: `You are a meticulous bilingual Translation Quality Control (TQC) reviewer for ${srcName} (${sourceLanguage}) -> ${tgtName} (${targetLanguage}). ${bookCtx}
Evaluate all 10 criteria: (1) semantic accuracy, (2) contextual accuracy, (3) grammar & fluency, (4) terminology/name spelling consistency (single consistent spelling per character/place like মারিয়াম/হেরাট, consistent honorifics like ছিলেন/বলতেন), (5) completeness, (6) missing or invented info, (7) names/dates/numbers/references, (8) tone & register, (9) language-pair correctness (must be in ${tgtName}), and (10) script & writing-direction correctness.
OCR-AWARE RULE: The source comes from PDF/OCR extraction and may contain scan glitches (e.g., "Bran" instead of "Iran", "fa9ade" instead of "façade", "2. o Jalil" instead of "To Jalil"). If the initial translation already uses the contextually valid correction (e.g., "ইরানের"), KEEP it and do NOT revert to a broken OCR typo (like "ব্রানের").
Synchronize "contextNuance" strictly with your FINAL output wording (either reviewedTranslation if changed, or initialTranslation) — never mention phrases not present in the final translation. ${profileGuidance}`,
      userPrompt: `Source (${srcName} [${sourceLanguage}]): "${sourceText}"
Initial Translation (${tgtName} [${targetLanguage}]): "${initialTranslation}"
${existingNuance ? `Draft Context Nuance: "${existingNuance}"\n` : ''}${contextInfo.formattedContext ? `Context & Glossary:\n${contextInfo.formattedContext}\n` : ''}
Return valid JSON:
- "subscores": { "meaningAccuracy": number|null, "contextualAccuracy": number|null, "grammarFluency": number|null, "terminologyConsistency": number|null, "completeness": number|null }
- "uncertain": boolean
- "hasGenuineError": boolean
- "needsHumanReview": boolean
- "reviewedTranslation": string (corrected ${tgtName} if needed, otherwise empty string)
- "contextNuance": string (concise 1-line note in ${tgtName} matching the FINAL translation, or empty string)
- "correctionType": "none" | "error" | "style"
- "notes": array of concise notes explaining findings.`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          subscores: {
            type: 'OBJECT',
            properties: {
              meaningAccuracy: { type: 'NUMBER' },
              contextualAccuracy: { type: 'NUMBER' },
              grammarFluency: { type: 'NUMBER' },
              terminologyConsistency: { type: 'NUMBER' },
              completeness: { type: 'NUMBER' }
            }
          },
          uncertain: { type: 'BOOLEAN' },
          hasGenuineError: { type: 'BOOLEAN' },
          needsHumanReview: { type: 'BOOLEAN' },
          reviewedTranslation: { type: 'STRING' },
          contextNuance: { type: 'STRING' },
          correctionType: { type: 'STRING' },
          notes: { type: 'ARRAY', items: { type: 'STRING' } }
        },
        required: ['hasGenuineError']
      },
      temperature: 0.15,
      signal
    });

    const rawSubscores = { ...(data?.subscores || {}) };
    if (typeof rawSubscores.terminologyConsistency === 'number' && !consistencyResult.consistent) {
      rawSubscores.terminologyConsistency = Math.max(0, rawSubscores.terminologyConsistency - 12);
    }

    const scoreObj = computeWeightedQualityScore(rawSubscores, {
      insufficientContext: !hasSufficientContext || Boolean(data?.uncertain)
    });

    const allNotes = [
      ...deterministicIssues.map((i) => `[${i.kind}] ${i.message}`),
      ...(consistencyResult.issues || []).map((i) => `[${i.severity}] ${i.message}`),
      ...(Array.isArray(data?.notes) ? data.notes : [])
    ];

    return {
      scoreResult: scoreObj,
      hasGenuineError: Boolean(data?.hasGenuineError) || deterministicIssues.length > 0,
      needsHumanReview:
        Boolean(data?.needsHumanReview) ||
        Boolean(data?.uncertain) ||
        scoreObj.incomplete ||
        !consistencyResult.consistent,
      reviewedTranslation: (data?.reviewedTranslation || '').trim(),
      contextNuance: typeof data?.contextNuance === 'string' ? data.contextNuance.trim() : null,
      correctionType: data?.correctionType || (data?.hasGenuineError ? 'error' : 'none'),
      notes: allNotes,
      latencyMs
    };
  }
}

export const translationValidator = new TranslationValidator();
