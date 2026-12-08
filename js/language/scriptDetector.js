/**
 * BoiPoka Studio v13 — Multilingual Unicode Script Analyzer
 * Identifies Unicode script distributions without conflating script identity with language identity.
 */

const SCRIPT_PATTERNS = [
  ['Beng', /[\u0980-\u09FF]/],
  ['Arab', /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/],
  ['Deva', /[\u0900-\u097F]/],
  ['Taml', /[\u0B80-\u0BFF]/],
  ['Cyrl', /[\u0400-\u04FF\u0500-\u052F]/],
  ['Grek', /[\u0370-\u03FF\u1F00-\u1FFF]/],
  ['Hira', /[\u3040-\u309F]/],
  ['Kana', /[\u30A0-\u30FF\u31F0-\u31FF]/],
  ['Hani', /[\u4E00-\u9FFF\u3400-\u4DBF]/],
  ['Tfng', /[\u2D30-\u2D7F]/],
  ['Latn', /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/]
];

/**
 * Analyze script distribution across all scripts used by BoiPoka's 24 language choices.
 * @param {string} text
 */
export function analyzeScript(text) {
  const str = String(text || '');
  const counts = {};
  let totalLetters = 0;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    for (let s = 0; s < SCRIPT_PATTERNS.length; s++) {
      const [scriptCode, re] = SCRIPT_PATTERNS[s];
      if (re.test(ch)) {
        counts[scriptCode] = (counts[scriptCode] || 0) + 1;
        totalLetters += 1;
        break;
      }
    }
  }

  if (totalLetters === 0) {
    return {
      counts: {},
      ratios: {},
      totalLetters: 0,
      dominantScript: 'Zyyy',
      activeScripts: [],
      isMixedScript: false,
      bengaliCount: 0,
      latinCount: 0,
      bengaliRatio: 0,
      latinRatio: 0,
      isMixed: false
    };
  }

  const ratios = {};
  for (const [k, v] of Object.entries(counts)) {
    ratios[k] = v / totalLetters;
  }

  // Japanese naturally mixes Hani + Hira/Kana — treat Jpan scripts as cohesive Japanese script group
  const hasKana = (counts.Hira || 0) + (counts.Kana || 0) > 0;
  const effectiveGroups = { ...counts };
  if (hasKana && counts.Hani) {
    effectiveGroups.Jpan = (counts.Hira || 0) + (counts.Kana || 0) + counts.Hani;
    delete effectiveGroups.Hira;
    delete effectiveGroups.Kana;
    delete effectiveGroups.Hani;
  } else if (hasKana) {
    effectiveGroups.Jpan = (counts.Hira || 0) + (counts.Kana || 0);
    delete effectiveGroups.Hira;
    delete effectiveGroups.Kana;
  }

  const sortedGroups = Object.entries(effectiveGroups).sort((a, b) => b[1] - a[1]);
  const dominantScript = sortedGroups[0]?.[0] || 'Zyyy';
  const significantScripts = sortedGroups.filter(([, cnt]) => cnt >= 3 && cnt / totalLetters >= 0.12);
  const isMixedScript = significantScripts.length > 1;

  return {
    counts,
    ratios,
    totalLetters,
    dominantScript,
    activeScripts: sortedGroups.map(([s]) => s),
    isMixedScript,
    // Compatibility properties
    bengaliCount: counts.Beng || 0,
    latinCount: counts.Latn || 0,
    bengaliRatio: ratios.Beng || 0,
    latinRatio: ratios.Latn || 0,
    isMixed: isMixedScript
  };
}
