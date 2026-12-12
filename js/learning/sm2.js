/**
 * BoiPoka Studio v13 — SuperMemo-2 (SM-2) Spaced Repetition Scheduling Engine
 * Supports 4-grade review flow: Again (0), Hard (1), Good (2), Easy (3)
 * with live due-card calculation synced across Flashcards, Wordbook, and Library Dashboard.
 */

export const SM2_RATINGS = Object.freeze({
  AGAIN: 'again',
  HARD: 'hard',
  GOOD: 'good',
  EASY: 'easy'
});

const TEN_MINUTES_MS = 10 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const MIN_EASE_FACTOR = 1.3;
const DEFAULT_EASE_FACTOR = 2.5;

export function createInitialSm2State(now = Date.now()) {
  return {
    repetitions: 0,
    easeFactor: DEFAULT_EASE_FACTOR,
    intervalDays: 0,
    dueAt: now,
    lastReviewedAt: null,
    lastRating: null
  };
}

function normalizeRatingKey(rating) {
  if (rating === 0 || rating === 'again') return SM2_RATINGS.AGAIN;
  if (rating === 1 || rating === 'hard') return SM2_RATINGS.HARD;
  if (rating === 2 || rating === 'good') return SM2_RATINGS.GOOD;
  if (rating === 3 || rating === 'easy') return SM2_RATINGS.EASY;
  return SM2_RATINGS.GOOD;
}

/**
 * Schedule the next SM-2 review state for a flashcard.
 * @param {object|null} currentSm2 - Existing card.sm2 object (or null for new cards)
 * @param {'again'|'hard'|'good'|'easy'|0|1|2|3} rating - User recall rating
 * @param {number} [now=Date.now()] - Reference timestamp in ms
 */
export function scheduleSm2Review(currentSm2 = null, rating = 'good', now = Date.now()) {
  const prev = currentSm2 && typeof currentSm2 === 'object' ? currentSm2 : createInitialSm2State(now);
  const prevReps = Math.max(0, Number(prev.repetitions) || 0);
  const prevEf = Math.max(MIN_EASE_FACTOR, Number(prev.easeFactor) || DEFAULT_EASE_FACTOR);
  const prevInterval = Math.max(0, Number(prev.intervalDays) || 0);
  const key = normalizeRatingKey(rating);

  let repetitions = prevReps;
  let easeFactor = prevEf;
  let intervalDays = prevInterval;
  let dueAt = now;

  if (key === SM2_RATINGS.AGAIN) {
    repetitions = 0;
    intervalDays = 0;
    easeFactor = Math.max(MIN_EASE_FACTOR, Math.round((prevEf - 0.2) * 100) / 100);
    dueAt = now + TEN_MINUTES_MS;
  } else if (key === SM2_RATINGS.HARD) {
    repetitions = prevReps + 1;
    intervalDays = repetitions === 1 ? 1 : Math.max(1, Math.round(Math.max(1, prevInterval) * 1.2));
    easeFactor = Math.max(MIN_EASE_FACTOR, Math.round((prevEf - 0.15) * 100) / 100);
    dueAt = now + intervalDays * ONE_DAY_MS;
  } else if (key === SM2_RATINGS.GOOD) {
    repetitions = prevReps + 1;
    if (repetitions === 1) intervalDays = 1;
    else if (repetitions === 2) intervalDays = 6;
    else intervalDays = Math.max(1, Math.round(prevInterval * prevEf));
    // Standard SM-2 q=4 keeps EF stable
    easeFactor = Math.max(MIN_EASE_FACTOR, Math.round(prevEf * 100) / 100);
    dueAt = now + intervalDays * ONE_DAY_MS;
  } else {
    // EASY (q = 5)
    repetitions = prevReps + 1;
    if (repetitions === 1) intervalDays = 4;
    else if (repetitions === 2) intervalDays = Math.max(7, Math.round(6 * prevEf * 0.65));
    else intervalDays = Math.max(2, Math.round(prevInterval * prevEf * 1.3));
    easeFactor = Math.max(MIN_EASE_FACTOR, Math.round((prevEf + 0.15) * 100) / 100);
    dueAt = now + intervalDays * ONE_DAY_MS;
  }

  return {
    repetitions,
    easeFactor,
    intervalDays,
    dueAt,
    lastReviewedAt: now,
    lastRating: key
  };
}

export function isCardDue(card, now = Date.now()) {
  if (!card) return false;
  const dueAt = Number(card?.sm2?.dueAt);
  if (!Number.isFinite(dueAt) || dueAt <= 0) return true;
  return dueAt <= now;
}

export function countDueCards(cards = [], now = Date.now()) {
  if (!Array.isArray(cards) || cards.length === 0) return 0;
  return cards.filter((c) => isCardDue(c, now)).length;
}

export function previewNextIntervals(currentSm2 = null, now = Date.now()) {
  const fmt = (next) => (next.intervalDays === 0 ? '10m' : `${next.intervalDays}d`);
  return {
    again: fmt(scheduleSm2Review(currentSm2, 'again', now)),
    hard: fmt(scheduleSm2Review(currentSm2, 'hard', now)),
    good: fmt(scheduleSm2Review(currentSm2, 'good', now)),
    easy: fmt(scheduleSm2Review(currentSm2, 'easy', now))
  };
}
