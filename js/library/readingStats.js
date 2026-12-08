/**
 * BoiPoka Studio v13 — Real Reading Activity, Daily Streak & Telemetry Tracker
 * Strictly records genuine user reading time, pages read, and completed books (zero fake numbers).
 */

import { eventBus } from '../core/eventBus.js';
import { IDB_STORES, indexedDBManager } from '../storage/indexedDBManager.js';
import { formatLocalDateKey } from './wordOfDay.js';

const STATS_RECORD_KEY = 'reading_stats_v13';

function createEmptyStats() {
  return {
    totalSeconds: 0,
    totalPagesRead: 0,
    completedBookIds: [],
    seenBookPages: {}, // { [docId]: number[] }
    daily: {} // { ['YYYY-MM-DD']: { seconds: number, pages: number, lookups: number } }
  };
}

export function computeReadingStreak(dailyMap = {}, todayInput = new Date()) {
  const todayKey = formatLocalDateKey(todayInput);
  const baseDate = (() => {
    const [y, m, d] = todayKey.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  })();

  const isActiveDay = (key) => {
    const entry = dailyMap?.[key];
    return Boolean(entry && (entry.seconds >= 15 || entry.pages >= 1 || entry.lookups >= 1));
  };

  let streak = 0;
  let cursor = new Date(baseDate.getTime());

  // If today has activity, count backward from today; otherwise allow yesterday to keep an active streak alive
  if (!isActiveDay(formatLocalDateKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!isActiveDay(formatLocalDateKey(cursor))) {
      return 0;
    }
  }

  for (let i = 0; i < 3660; i++) {
    const k = formatLocalDateKey(cursor);
    if (!isActiveDay(k)) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

class ReadingStatsManager {
  constructor() {
    this.data = createEmptyStats();
    this._hydrated = false;
    this._tickInterval = null;
    this._lastInteractionTs = 0;
    this._activeDocId = null;
    this._saveTimer = null;
  }

  async hydrate() {
    const stored = await indexedDBManager.get(IDB_STORES.READING_STATS, STATS_RECORD_KEY);
    if (stored && typeof stored === 'object') {
      this.data = {
        ...createEmptyStats(),
        ...stored,
        completedBookIds: Array.isArray(stored.completedBookIds) ? stored.completedBookIds : [],
        seenBookPages: stored.seenBookPages && typeof stored.seenBookPages === 'object' ? stored.seenBookPages : {},
        daily: stored.daily && typeof stored.daily === 'object' ? stored.daily : {}
      };
    }
    this._hydrated = true;
    eventBus.emit('stats:updated', this.getSummary());
    return this.getSummary();
  }

  _ensureDay(dateKey = formatLocalDateKey()) {
    if (!this.data.daily[dateKey]) {
      this.data.daily[dateKey] = { seconds: 0, pages: 0, lookups: 0 };
    }
    return this.data.daily[dateKey];
  }

  _scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      indexedDBManager.put(IDB_STORES.READING_STATS, STATS_RECORD_KEY, this.data).catch(() => {});
      eventBus.emit('stats:updated', this.getSummary());
    }, 350);
  }

  markInteraction() {
    this._lastInteractionTs = Date.now();
  }

  startReadingSession(documentId) {
    this._activeDocId = documentId || null;
    this.markInteraction();
    if (this._tickInterval || typeof window === 'undefined') return;

    this._tickInterval = setInterval(() => {
      if (!this._activeDocId) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      // Count active reading time when user interacted within the last 90 seconds
      if (Date.now() - this._lastInteractionTs > 90000) return;
      this.recordReadingSeconds(5);
    }, 5000);
  }

  stopReadingSession() {
    this._activeDocId = null;
  }

  recordReadingSeconds(sec = 5, dateInput = new Date()) {
    const add = Math.max(0, Number(sec) || 0);
    if (add <= 0) return;
    const day = this._ensureDay(formatLocalDateKey(dateInput));
    day.seconds += add;
    this.data.totalSeconds += add;
    this._scheduleSave();
  }

  recordPageVisit(documentId, pageNum, totalPages = 0, dateInput = new Date()) {
    this.markInteraction();
    if (!documentId || !Number.isFinite(Number(pageNum))) return;
    const p = Math.max(1, Math.floor(Number(pageNum)));
    if (!Array.isArray(this.data.seenBookPages[documentId])) {
      this.data.seenBookPages[documentId] = [];
    }
    const seen = this.data.seenBookPages[documentId];
    if (!seen.includes(p)) {
      seen.push(p);
      this.data.totalPagesRead += 1;
      const day = this._ensureDay(formatLocalDateKey(dateInput));
      day.pages += 1;
    }
    if (totalPages > 0 && p >= totalPages && !this.data.completedBookIds.includes(documentId)) {
      this.data.completedBookIds.push(documentId);
    }
    this._scheduleSave();
  }

  recordLookup(dateInput = new Date()) {
    this.markInteraction();
    const day = this._ensureDay(formatLocalDateKey(dateInput));
    day.lookups = (day.lookups || 0) + 1;
    this._scheduleSave();
  }

  getSummary(todayInput = new Date()) {
    const todayKey = formatLocalDateKey(todayInput);
    const todayEntry = this.data.daily[todayKey] || { seconds: 0, pages: 0, lookups: 0 };
    const streakDays = computeReadingStreak(this.data.daily, todayInput);

    // Last 7 days & last 30 days real aggregates
    const [y, m, d] = todayKey.split('-').map(Number);
    const anchor = new Date(y, m - 1, d, 12, 0, 0);
    const weeklySeries = [];
    let monthlySeconds = 0;
    let monthlyPages = 0;

    for (let i = 29; i >= 0; i--) {
      const dt = new Date(anchor.getTime());
      dt.setDate(dt.getDate() - i);
      const key = formatLocalDateKey(dt);
      const rec = this.data.daily[key] || { seconds: 0, pages: 0, lookups: 0 };
      monthlySeconds += rec.seconds || 0;
      monthlyPages += rec.pages || 0;
      if (i < 7) {
        weeklySeries.push({
          dateKey: key,
          label: dt.toLocaleDateString('en-US', { weekday: 'short' }),
          minutes: Math.round(((rec.seconds || 0) / 60) * 10) / 10,
          pages: rec.pages || 0
        });
      }
    }

    return {
      totalSeconds: this.data.totalSeconds || 0,
      totalMinutes: Math.floor((this.data.totalSeconds || 0) / 60),
      todayMinutes: Math.floor((todayEntry.seconds || 0) / 60),
      todayPages: todayEntry.pages || 0,
      totalPagesRead: this.data.totalPagesRead || 0,
      booksCompleted: Array.isArray(this.data.completedBookIds) ? this.data.completedBookIds.length : 0,
      completedBookIds: [...(this.data.completedBookIds || [])],
      streakDays,
      weeklySeries,
      monthlyMinutes: Math.floor(monthlySeconds / 60),
      monthlyPages
    };
  }
}

export const readingStats = new ReadingStatsManager();
