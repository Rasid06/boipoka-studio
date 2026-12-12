/**
 * BoiPoka Studio v13 — Smart Recent Lookups & Selection Hygiene Engine
 * Features:
 * 1. Smart Word-Boundary Snapping (repairs half-dragged phrase edges like "First editio" -> "First edition")
 * 2. 350ms Selection Debounce & Minimum Length (< 2 chars / punctuation-only filter)
 * 3. >= 80% Fuzzy Deduplication against the last 5 entries (updates & bumps instead of duplicating)
 * 4. Strict 20-entry rolling cap
 */

export const SELECTION_DEBOUNCE_MS = 350;
export const MAX_LOOKUP_HISTORY = 20;
export const FUZZY_DEDUP_WINDOW = 5;
export const FUZZY_SIMILARITY_THRESHOLD = 0.8;

const WORD_CHAR_RE = /[\p{L}\p{N}'’-]/u;
const MEANINGFUL_CHAR_RE = /[\p{L}\p{N}]/gu;
const SINGLE_CHAR_IDEOGRAPH_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * Rejects < 2 meaningful characters (except single CJK ideographs) and punctuation-only strings.
 */
export function isValidLookupCandidate(rawText) {
  const clean = String(rawText || '').trim();
  if (!clean) return false;
  const meaningful = clean.match(MEANINGFUL_CHAR_RE) || [];
  if (meaningful.length === 0) return false;
  if (meaningful.length === 1) {
    return SINGLE_CHAR_IDEOGRAPH_RE.test(meaningful[0]);
  }
  return clean.length >= 2;
}

/**
 * Snap partial leading or trailing word fragments to full word boundaries using surrounding context.
 * Example: snapToWordBoundaries("First editio", "First edition of the novel") => "First edition"
 * Leaves complete words and unmatched selections 100% intact.
 */
export function snapToWordBoundaries(selectedText, fullContextText = '') {
  const rawSel = String(selectedText || '').trim();
  const ctx = String(fullContextText || '');
  if (!rawSel || !ctx || ctx.length <= rawSel.length) return rawSel;

  let matchIdx = ctx.indexOf(rawSel);
  if (matchIdx === -1) {
    const lowerIdx = ctx.toLowerCase().indexOf(rawSel.toLowerCase());
    if (lowerIdx === -1) return rawSel;
    matchIdx = lowerIdx;
  }

  let start = matchIdx;
  let end = matchIdx + rawSel.length;

  // Expand left if selection started inside a word
  if (start > 0 && WORD_CHAR_RE.test(ctx[start]) && WORD_CHAR_RE.test(ctx[start - 1])) {
    let guard = 0;
    while (start > 0 && WORD_CHAR_RE.test(ctx[start - 1]) && guard < 36) {
      start -= 1;
      guard += 1;
    }
  }

  // Expand right if selection ended inside a word
  if (end < ctx.length && WORD_CHAR_RE.test(ctx[end - 1]) && WORD_CHAR_RE.test(ctx[end])) {
    let guard = 0;
    while (end < ctx.length && WORD_CHAR_RE.test(ctx[end]) && guard < 36) {
      end += 1;
      guard += 1;
    }
  }

  const snapped = ctx.slice(start, end).replace(/^['’-]+|['’-]+$/g, '').trim();
  return snapped || rawSel;
}

export function normalizeForSimilarity(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Character bigram Sørensen–Dice similarity (0.0 to 1.0), with character-overlap fallback for <=2 char tokens.
 */
export function computeTextSimilarity(textA, textB) {
  const a = normalizeForSimilarity(textA);
  const b = normalizeForSimilarity(textB);
  if (!a || !b) return 0;
  if (a === b) return 1;

  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0;
  }

  const bigramsA = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) || 0;
    if (count > 0) {
      bigramsA.set(bg, count - 1);
      intersection += 1;
    }
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

/**
 * Returns true if two lookup strings are exact matches, >= 80% similar, or high-overlap incremental substrings.
 */
export function isFuzzyDuplicateLookup(candidateText, existingText, threshold = FUZZY_SIMILARITY_THRESHOLD) {
  const a = normalizeForSimilarity(candidateText);
  const b = normalizeForSimilarity(existingText);
  if (!a || !b) return false;
  if (a === b) return true;

  const sim = computeTextSimilarity(a, b);
  if (sim >= threshold) return true;

  // Incremental drag substring check (e.g. "First editio" vs "First edition")
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (longer.includes(shorter) && shorter.length / longer.length >= threshold) {
    return true;
  }

  return false;
}

/**
 * Upsert a lookup result into Recent Lookups with word-boundary snapping,
 * <2 char / punctuation filtering, >=80% fuzzy deduplication against the last 5 items,
 * and a strict 20-entry rolling window.
 */
export function upsertLookupHistory(historyList = [], entry = null, options = {}) {
  const {
    maxEntries = MAX_LOOKUP_HISTORY,
    recentWindow = FUZZY_DEDUP_WINDOW,
    similarityThreshold = FUZZY_SIMILARITY_THRESHOLD,
    enabled = true
  } = options;

  const existing = Array.isArray(historyList) ? [...historyList] : [];
  if (!enabled || !entry || typeof entry !== 'object') {
    return existing.slice(0, maxEntries);
  }

  const rawEnglish = String(entry.english || entry.sourceText || '').trim();
  if (!isValidLookupCandidate(rawEnglish)) {
    return existing.slice(0, maxEntries);
  }

  const snappedEnglish = snapToWordBoundaries(rawEnglish, entry.contextSentence || '');
  const normalizedEntry = {
    ...entry,
    english: snappedEnglish,
    sourceText: snappedEnglish
  };

  const sameLangPair = (item) =>
    (item.sourceLanguage || 'en') === (normalizedEntry.sourceLanguage || 'en') &&
    (item.targetLanguage || 'bn') === (normalizedEntry.targetLanguage || 'bn');

  // 1. Check fuzzy match (>= 80% similarity) within the top `recentWindow` (5) entries
  let matchedIdx = -1;
  const checkCount = Math.min(recentWindow, existing.length);
  for (let i = 0; i < checkCount; i++) {
    const item = existing[i];
    if (!item) continue;
    if (
      (normalizedEntry.id && item.id === normalizedEntry.id) ||
      (sameLangPair(item) && isFuzzyDuplicateLookup(normalizedEntry.english, item.english, similarityThreshold))
    ) {
      matchedIdx = i;
      break;
    }
  }

  // 2. Fallback exact match check across remaining entries (6..20)
  if (matchedIdx === -1) {
    const normCand = normalizeForSimilarity(normalizedEntry.english);
    for (let i = checkCount; i < existing.length; i++) {
      const item = existing[i];
      if (!item) continue;
      if (
        (normalizedEntry.id && item.id === normalizedEntry.id) ||
        (sameLangPair(item) && normalizeForSimilarity(item.english) === normCand)
      ) {
        matchedIdx = i;
        break;
      }
    }
  }

  if (matchedIdx !== -1) {
    const prev = existing[matchedIdx];
    // Prefer the more complete phrase if the new selection expanded a partial drag
    const keepNewText = normalizedEntry.english.length >= String(prev.english || '').length;
    const merged = {
      ...prev,
      ...normalizedEntry,
      english: keepNewText ? normalizedEntry.english : prev.english,
      sourceText: keepNewText ? normalizedEntry.english : prev.sourceText || prev.english,
      bangla: normalizedEntry.bangla || prev.bangla,
      translatedText: normalizedEntry.translatedText || normalizedEntry.bangla || prev.translatedText
    };
    const rest = existing.filter((_, idx) => idx !== matchedIdx);
    return [merged, ...rest].slice(0, maxEntries);
  }

  return [normalizedEntry, ...existing].slice(0, maxEntries);
}

/**
 * Debounced selection lookup helper (defaults to 350ms).
 */
export function createDebouncedLookupTrigger(callback, delayMs = SELECTION_DEBOUNCE_MS) {
  let timer = null;
  const trigger = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      callback(...args);
    }, delayMs);
  };
  trigger.cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return trigger;
}
