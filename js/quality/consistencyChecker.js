/**
 * BoiPoka Studio v13 — Document-Wide Terminology Consistency Checker
 * Flags inconsistent translations of the same source term and glossary violations,
 * while permitting valid context-dependent variations when flagged.
 */

export class ConsistencyChecker {
  constructor() {
    // Map: `${targetLanguage}|${sourceTermLower}` -> Array<{ translatedTerm, context, allowedContextVariant }>
    this._observedTerms = new Map();
  }

  reset() {
    this._observedTerms.clear();
  }

  /**
   * Check a translation against approved glossary entries and prior document observations.
   */
  check({
    sourceText,
    translatedText,
    targetLanguage = 'bn',
    glossaryMatches = []
  }) {
    const issues = [];
    const lowerTranslated = String(translatedText || '').toLowerCase();

    // 1. Glossary adherence check
    for (const entry of glossaryMatches) {
      const preferred = String(entry.targetTerm || '').trim();
      if (!preferred) continue;
      const variants = preferred.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      const matched = variants.some((v) => lowerTranslated.includes(v));
      if (!matched) {
        issues.push({
          type: 'glossary-mismatch',
          severity: entry.locked ? 'error' : 'warning',
          sourceTerm: entry.sourceTerm,
          expectedTerm: entry.targetTerm,
          locked: Boolean(entry.locked),
          message: `Approved glossary term "${entry.sourceTerm}" should map to "${entry.targetTerm}".`
        });
      }
    }

    // 2. Single-term/phrase consistency tracking across the document
    const cleanSource = String(sourceText || '').trim();
    if (cleanSource && cleanSource.split(/\s+/).length <= 3) {
      const key = `${targetLanguage}|${cleanSource.toLowerCase()}`;
      const existing = this._observedTerms.get(key) || [];
      const cleanTrans = String(translatedText || '').trim();

      if (existing.length > 0) {
        const previousPrimary = existing[0].translatedTerm;
        if (
          cleanTrans &&
          previousPrimary.toLowerCase() !== cleanTrans.toLowerCase() &&
          !existing.some((e) => e.translatedTerm.toLowerCase() === cleanTrans.toLowerCase())
        ) {
          issues.push({
            type: 'term-variation',
            severity: 'info',
            sourceTerm: cleanSource,
            previousTranslation: previousPrimary,
            currentTranslation: cleanTrans,
            message: `"${cleanSource}" was previously translated as "${previousPrimary}" and now as "${cleanTrans}". Verify if context requires a different shade of meaning.`
          });
        }
      }

      if (cleanTrans && !existing.some((e) => e.translatedTerm.toLowerCase() === cleanTrans.toLowerCase())) {
        existing.push({ translatedTerm: cleanTrans, timestamp: Date.now() });
        this._observedTerms.set(key, existing);
      }
    }

    return {
      consistent: issues.filter((i) => i.severity !== 'info').length === 0,
      issues
    };
  }
}

export const consistencyChecker = new ConsistencyChecker();
