/**
 * BoiPoka Studio v13 — Enriched Library Dashboard Controller
 * Modules:
 * 1. Editorial Sync Status & Library <-> Reader Switcher
 * 2. Unified Smart Search & Instant Quick Translator (Wordbook -> Offline Dict -> Gemini AI)
 * 3. 6-Shortcut Quick Action Dock (Import, Book Scanner, Voice Studio, Flashcards Due, Wordbook, Install PWA)
 * 4. Elevated "Continue Reading" Hero Card with real Page 1 cover thumbnail
 * 5. Balanced 3 Feature Cards (32x32 tinted icons strictly above titles)
 * 6. Deterministic "আজকের শব্দ / Word of the Day" & Real Reading Pulse
 * 7. Custom Bookshelves, Filter Pills, Favorite Star, Shelf Modal & Safe Delete
 */

import { LANGUAGE_CODES } from '../config/constants.js';
import { canonicalizeLanguageTag } from '../config/languageRegistry.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { BUILTIN_LIBRARY_FILTERS, bookStore } from '../library/bookStore.js';
import { readingStats } from '../library/readingStats.js';
import { getWordOfTheDay } from '../library/wordOfDay.js';
import { generateSampleLiteraryPdf, pdfManager } from '../pdf/pdfManager.js';
import { sanitizeExtractedText } from '../pdf/textExtractor.js';
import { buildTranslationContext } from '../translation/contextBuilder.js';
import {
  fetchFreeCloudTranslation,
  lookupOfflineDictionary,
  translationService
} from '../translation/translationService.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { escapeHtml, isSingleWordSelection, normalizeWordToken } from '../utils/helpers.js';

export class LibraryUI {
  init(callbacks = {}) {
    this.callbacks = callbacks;
    this.activeFilter = 'all';
    this.searchQuery = '';
    this.deferredInstallPrompt = null;
    this.lastQuickResult = null;
    this.shelfModalDocId = null;
    this.relinkDocMeta = null;

    this.els = {
      backToLibraryBtn: document.getElementById('backToLibraryBtn'),
      emptyStateContainer: document.getElementById('emptyStateContainer'),
      pdfPagesContainer: document.getElementById('pdfPagesContainer'),
      epubReaderContainer: document.getElementById('epubReaderContainer'),
      pdfSubToolbar: document.getElementById('pdfSubToolbar'),
      syncStatusText: document.getElementById('syncStatusText'),

      libQuickForm: document.getElementById('libQuickForm'),
      libQuickInput: document.getElementById('libQuickInput'),
      libQuickTranslateBtn: document.getElementById('libQuickTranslateBtn'),
      libQuickResultCard: document.getElementById('libQuickResultCard'),
      libQuickSourceBadge: document.getElementById('libQuickSourceBadge'),
      libQuickQueryLabel: document.getElementById('libQuickQueryLabel'),
      libQuickBanglaText: document.getElementById('libQuickBanglaText'),
      libQuickListenBtn: document.getElementById('libQuickListenBtn'),
      libQuickSaveBtn: document.getElementById('libQuickSaveBtn'),
      libQuickCloseBtn: document.getElementById('libQuickCloseBtn'),

      dockScannerBtn: document.getElementById('dockScannerBtn'),
      dockVoiceStudioBtn: document.getElementById('dockVoiceStudioBtn'),
      dockFlashcardsBtn: document.getElementById('dockFlashcardsBtn'),
      dockWordbookBtn: document.getElementById('dockWordbookBtn'),
      dockInstallAppBtn: document.getElementById('dockInstallAppBtn'),
      dockDueCountBadge: document.getElementById('dockDueCountBadge'),
      dockWordCountBadge: document.getElementById('dockWordCountBadge'),

      continueReadingContainer: document.getElementById('continueReadingContainer'),
      wordOfDayContainer: document.getElementById('wordOfDayContainer'),
      libraryFilterBar: document.getElementById('libraryFilterBar'),
      libraryBooksGrid: document.getElementById('libraryBooksGrid'),
      addCustomShelfBtn: document.getElementById('addCustomShelfBtn'),
      relinkBookFileInput: document.getElementById('relinkBookFileInput'),

      shelfAssignModal: document.getElementById('shelfAssignModal'),
      shelfAssignBookTitle: document.getElementById('shelfAssignBookTitle'),
      shelfAssignOptions: document.getElementById('shelfAssignOptions'),
      shelfNewNameInput: document.getElementById('shelfNewNameInput'),
      shelfAssignSaveBtn: document.getElementById('shelfAssignSaveBtn'),
      closeShelfModalBtn: document.getElementById('closeShelfModalBtn')
    };

    this._bindEvents();
    this.renderAll();
  }

  _bindEvents() {
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        this.deferredInstallPrompt = e;
        if (this.els.dockInstallAppBtn) {
          this.els.dockInstallAppBtn.dataset.installReady = 'true';
        }
      });
    }

    this.els.backToLibraryBtn?.addEventListener('click', () => {
      this.showLibraryView();
    });

    this.els.libQuickInput?.addEventListener('input', (e) => {
      this.searchQuery = e.target.value || '';
      this.renderBooksGrid();
    });

    this.els.libQuickForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = (this.els.libQuickInput?.value || '').trim();
      if (q) this.runQuickTranslate(q);
    });

    this.els.libQuickCloseBtn?.addEventListener('click', () => {
      this.els.libQuickResultCard?.classList.add('hidden');
    });

    this.els.libQuickListenBtn?.addEventListener('click', () => {
      if (this.lastQuickResult?.bangla) {
        audioPlayer.speak(
          this.lastQuickResult.bangla,
          this.lastQuickResult.targetLanguage || LANGUAGE_CODES.BN,
          { id: 'lib-quick-translate' }
        );
      }
    });

    this.els.libQuickSaveBtn?.addEventListener('click', () => {
      if (this.lastQuickResult) {
        this.callbacks.onSaveWord?.(this.lastQuickResult);
      }
    });

    // 6-Shortcut Quick Action Dock
    this.els.dockScannerBtn?.addEventListener('click', () => {
      eventBus.emit('ui:openScanner');
    });

    this.els.dockVoiceStudioBtn?.addEventListener('click', () => {
      this.callbacks.onOpenVoiceStudio?.();
    });

    this.els.dockFlashcardsBtn?.addEventListener('click', () => {
      this.callbacks.onOpenSidebarTab?.('flashcards');
    });

    this.els.dockWordbookBtn?.addEventListener('click', () => {
      this.callbacks.onOpenSidebarTab?.('saved');
    });

    this.els.dockInstallAppBtn?.addEventListener('click', async () => {
      if (this.deferredInstallPrompt) {
        try {
          this.deferredInstallPrompt.prompt();
          await this.deferredInstallPrompt.userChoice;
          this.deferredInstallPrompt = null;
          eventBus.emit('toast', 'BoiPoka Studio v13 install prompt opened');
          return;
        } catch {
          // Fall through to helpful instructions
        }
      }
      const isStandalone =
        typeof window !== 'undefined' &&
        (window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone);
      if (isStandalone) {
        eventBus.emit('toast', 'BoiPoka Studio v13 is already installed on your device');
      } else {
        eventBus.emit('toast', 'Pin App: Use browser menu → "Install BoiPoka v13" or press Ctrl+D to pin');
      }
    });

    // Filter bar & New Shelf
    this.els.libraryFilterBar?.addEventListener('click', (e) => {
      const pill = e.target.closest('[data-lib-filter]');
      if (pill) {
        this.activeFilter = pill.dataset.libFilter || 'all';
        this.renderFilterBar();
        this.renderBooksGrid();
        return;
      }
      if (e.target.closest('#addCustomShelfBtn')) {
        this.openShelfModal(null);
      }
    });

    // Delegated Continue Reading & Bookshelf Grid actions
    const handleBookCardClick = async (e) => {
      const btn = e.target.closest('[data-book-action]');
      if (!btn) return;
      e.stopPropagation();
      const action = btn.dataset.bookAction;
      const docId = btn.dataset.docId;
      if (!docId) return;

      if (action === 'open' || action === 'resume') {
        await this.openBookFromLibrary(docId);
      } else if (action === 'favorite') {
        const fav = await bookStore.toggleFavorite(docId);
        eventBus.emit('toast', fav ? 'Added to Favorites ★' : 'Removed from Favorites');
      } else if (action === 'shelf') {
        this.openShelfModal(docId);
      } else if (action === 'delete') {
        await bookStore.safeDeleteBook(docId);
        eventBus.emit('toast', 'Removed book from shelf (Wordbook entries preserved safely)');
      }
    };
    this.els.continueReadingContainer?.addEventListener('click', handleBookCardClick);
    this.els.libraryBooksGrid?.addEventListener('click', handleBookCardClick);

    // Word of the Day actions
    this.els.wordOfDayContainer?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-wod-action]');
      if (!btn) return;
      const wod = getWordOfTheDay(stateManager.getState().savedWords);
      if (btn.dataset.wodAction === 'speak-bn') {
        audioPlayer.speak(wod.word.bangla, wod.word.targetLanguage || 'bn', { id: 'wod-bn' });
      } else if (btn.dataset.wodAction === 'save') {
        this.callbacks.onSaveWord?.(wod.word);
      }
    });

    // Re-link local file fallback when a >35 MB book binary was not cached in IndexedDB
    this.els.relinkBookFileInput?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      this.callbacks.onOpenFile?.(file);
    });

    // Shelf Assignment Modal
    this.els.closeShelfModalBtn?.addEventListener('click', () => {
      this.els.shelfAssignModal?.classList.add('hidden');
    });
    this.els.shelfAssignOptions?.addEventListener('click', async (e) => {
      const opt = e.target.closest('[data-shelf-choice]');
      if (!opt) return;
      const shelfVal = opt.dataset.shelfChoice || '';
      if (this.shelfModalDocId) {
        await bookStore.assignShelf(this.shelfModalDocId, shelfVal);
        eventBus.emit('toast', shelfVal ? `Assigned to shelf "${shelfVal}"` : 'Cleared shelf tag');
      }
      this.els.shelfAssignModal?.classList.add('hidden');
    });
    this.els.shelfAssignSaveBtn?.addEventListener('click', async () => {
      const newName = (this.els.shelfNewNameInput?.value || '').trim();
      if (!newName) return;
      await bookStore.addCustomShelf(newName);
      if (this.shelfModalDocId) {
        await bookStore.assignShelf(this.shelfModalDocId, newName);
        eventBus.emit('toast', `Created & assigned shelf "${newName}"`);
      } else {
        eventBus.emit('toast', `Created custom shelf "${newName}"`);
      }
      if (this.els.shelfNewNameInput) this.els.shelfNewNameInput.value = '';
      this.els.shelfAssignModal?.classList.add('hidden');
      this.renderFilterBar();
      this.renderBooksGrid();
    });

    // Reactive updates
    eventBus.on('library:updated', () => this.renderAll());
    eventBus.on('saved:updated', () => {
      this.updateBadges();
      this.renderWordOfDay();
    });
    eventBus.on('flashcards:updated', () => this.updateBadges());
    eventBus.on('stats:updated', () => this.renderWordOfDay());
    eventBus.on('pdf:loaded', () => {
      stateManager.getState().ui.showingLibrary = false;
      this._setBackToLibraryVisible(true);
    });
    eventBus.on('epub:loaded', () => {
      stateManager.getState().ui.showingLibrary = false;
      this._setBackToLibraryVisible(true);
    });
  }

  _setBackToLibraryVisible(visible) {
    if (!this.els.backToLibraryBtn) return;
    this.els.backToLibraryBtn.classList.toggle('hidden', !visible);
    this.els.backToLibraryBtn.classList.toggle('lg:inline-flex', visible);
  }

  showLibraryView() {
    const state = stateManager.getState();
    state.ui.showingLibrary = true;
    this.els.emptyStateContainer?.classList.remove('hidden');
    this.els.pdfPagesContainer?.classList.add('hidden');
    this.els.epubReaderContainer?.classList.add('hidden');
    this.els.pdfSubToolbar?.classList.add('hidden');
    this.els.pdfSubToolbar?.classList.remove('flex');
    const qBar = document.getElementById('readerQuickToolsBar');
    qBar?.classList.add('hidden');
    qBar?.classList.remove('flex');
    const splitPane = document.getElementById('bilingualSplitPane');
    splitPane?.classList.add('hidden');
    splitPane?.classList.remove('flex');
    document.getElementById('studioFabBtn')?.classList.add('hidden');
    this._setBackToLibraryVisible(false);
    this.renderAll();
  }

  showActiveReaderView() {
    const state = stateManager.getState();
    state.ui.showingLibrary = false;
    this.els.emptyStateContainer?.classList.add('hidden');
    if (state.activeFormat === 'EPUB') {
      this.els.epubReaderContainer?.classList.remove('hidden');
      this.els.pdfPagesContainer?.classList.add('hidden');
    } else {
      this.els.pdfPagesContainer?.classList.remove('hidden');
      this.els.epubReaderContainer?.classList.add('hidden');
    }
    if (!state.ui.zenMode) {
      this.els.pdfSubToolbar?.classList.remove('hidden');
      this.els.pdfSubToolbar?.classList.add('flex');
      const qBar = document.getElementById('readerQuickToolsBar');
      qBar?.classList.remove('hidden');
      qBar?.classList.add('flex');
    }
    if (state.ui.splitViewOpen) {
      const splitPane = document.getElementById('bilingualSplitPane');
      splitPane?.classList.remove('hidden');
      splitPane?.classList.add('flex');
    }
    this._setBackToLibraryVisible(true);
  }

  async openBookFromLibrary(documentId) {
    const state = stateManager.getState();
    if (state.documentId === documentId && (state.pdfDoc || state.epubBook)) {
      this.showActiveReaderView();
      return;
    }

    const book = bookStore.books.find((b) => b.documentId === documentId);
    if (!book) return;

    if (book.isSample) {
      const buf = generateSampleLiteraryPdf();
      await pdfManager.loadFromArrayBuffer(buf, 'BoiPoka_Literary_Sample_Book.pdf');
      this.showActiveReaderView();
      return;
    }

    const cachedBuffer = await bookStore.getBookBinary(documentId);
    if (cachedBuffer) {
      if (book.format === 'EPUB' && this.callbacks.onOpenEpubBuffer) {
        await this.callbacks.onOpenEpubBuffer(cachedBuffer, book.fileName, documentId);
      } else {
        await pdfManager.loadFromArrayBuffer(cachedBuffer, book.fileName);
      }
      this.showActiveReaderView();
      return;
    }

    this.relinkDocMeta = book;
    eventBus.emit('toast', `Select "${book.fileName}" from disk to resume at Page ${book.currentPage}`);
    this.els.relinkBookFileInput?.click();
  }

  openShelfModal(docId = null) {
    this.shelfModalDocId = docId;
    const book = docId ? bookStore.books.find((b) => b.documentId === docId) : null;
    if (this.els.shelfAssignBookTitle) {
      this.els.shelfAssignBookTitle.textContent = book
        ? `Shelf for "${book.title}"`
        : 'Create a Custom Bookshelf';
    }
    if (this.els.shelfAssignOptions) {
      const shelves = bookStore.customShelves;
      this.els.shelfAssignOptions.innerHTML = book
        ? [
            `<button type="button" data-shelf-choice="" class="px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-xs text-zinc-300">No Shelf</button>`,
            ...shelves.map(
              (s) =>
                `<button type="button" data-shelf-choice="${escapeHtml(s)}" class="px-2.5 py-1.5 rounded-lg border ${book.shelf === s ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200' : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-zinc-200'} text-xs font-medium">${escapeHtml(s)}</button>`
            )
          ].join('')
        : shelves.length > 0
          ? `<div class="text-[11px] text-zinc-400">Existing shelves: ${shelves.map(escapeHtml).join(', ')}</div>`
          : '';
    }
    this.els.shelfAssignModal?.classList.remove('hidden');
    this.els.shelfNewNameInput?.focus();
  }

  async runQuickTranslate(rawQuery) {
    const cleaned = sanitizeExtractedText(String(rawQuery || '').trim());
    if (!cleaned || !this.els.libQuickResultCard) return;

    const state = stateManager.getState();
    const targetLang = canonicalizeLanguageTag(state.targetLanguage || 'bn');
    const isWord = isSingleWordSelection(cleaned);
    const lookupKey = isWord ? normalizeWordToken(cleaned) : cleaned;

    this.els.libQuickResultCard.classList.remove('hidden');
    if (this.els.libQuickQueryLabel) this.els.libQuickQueryLabel.textContent = lookupKey;
    if (this.els.libQuickSourceBadge) this.els.libQuickSourceBadge.textContent = 'Checking local stores...';
    if (this.els.libQuickBanglaText) this.els.libQuickBanglaText.textContent = 'অনুবাদ হচ্ছে...';

    // 1. Saved Wordbook priority
    const wbHit = (state.savedWords || []).find(
      (w) => String(w.english || '').trim().toLowerCase() === lookupKey.toLowerCase() && w.bangla
    );
    if (wbHit) {
      this._renderQuickResult({
        english: wbHit.english,
        bangla: wbHit.bangla,
        pos: wbHit.pos || 'word',
        sourceLabel: '★ Saved Wordbook',
        sourceLanguage: wbHit.sourceLanguage || 'en',
        targetLanguage: wbHit.targetLanguage || targetLang
      });
      return;
    }

    // 2. Local Offline Dictionary priority
    const dictHit = isWord ? lookupOfflineDictionary(lookupKey, state.sourceLanguage || 'auto', targetLang) : null;
    if (dictHit?.translated) {
      this._renderQuickResult({
        english: lookupKey,
        bangla: dictHit.translated,
        pos: dictHit.pos || 'word',
        def: dictHit.def || '',
        sourceLabel: '⚡ Offline Dictionary',
        sourceLanguage: 'en',
        targetLanguage: targetLang
      });
      return;
    }

    // 3. Gemini AI fallback (with free-cloud fallback if unconfigured/offline)
    if (this.els.libQuickSourceBadge) this.els.libQuickSourceBadge.textContent = '📖 Gemini AI...';
    try {
      const ctx = buildTranslationContext({
        selectedText: lookupKey,
        pageText: '',
        explicitContextSentence: '',
        sourceLanguage: state.sourceLanguage === 'auto' ? 'en' : state.sourceLanguage,
        targetLanguage: targetLang,
        glossaryMatches: [],
        documentTitle: 'Quick Translator'
      });

      let translated = '';
      let pos = isWord ? 'word' : 'passage';
      let nuance = '';
      if (isWord) {
        const res = await translationService.translateWordWithAi({
          word: lookupKey,
          sourceLanguage: state.sourceLanguage === 'auto' ? 'en' : state.sourceLanguage,
          targetLanguage: targetLang,
          profile: state.translationProfile,
          literaryStyle: state.literaryStyle,
          contextInfo: ctx
        });
        translated = res.translatedText;
        pos = res.pos || 'word';
        nuance = res.nuance || '';
      } else {
        const res = await translationService.translatePassageWithAi({
          text: lookupKey,
          sourceLanguage: state.sourceLanguage || 'auto',
          targetLanguage: targetLang,
          profile: state.translationProfile,
          literaryStyle: state.literaryStyle,
          contextInfo: ctx
        });
        translated = res.translatedText;
        nuance = res.nuance || '';
      }

      if (translated) {
        this._renderQuickResult({
          english: lookupKey,
          bangla: translated,
          pos,
          nuance,
          sourceLabel: '📖 Gemini AI',
          sourceLanguage: state.sourceLanguage === 'auto' ? 'en' : state.sourceLanguage,
          targetLanguage: targetLang
        });
        return;
      }
    } catch {
      // Fallback to free cloud below
    }

    const cloud = await fetchFreeCloudTranslation(lookupKey, state.sourceLanguage || 'auto', targetLang);
    this._renderQuickResult({
      english: lookupKey,
      bangla: cloud || 'Translation unavailable offline — save words to your Wordbook for instant offline lookup.',
      pos: isWord ? 'word' : 'passage',
      sourceLabel: cloud ? '⚡ Instant Cloud' : 'Offline Notice',
      sourceLanguage: 'en',
      targetLanguage: targetLang
    });
  }

  _renderQuickResult(item) {
    this.lastQuickResult = item;
    this.els.libQuickResultCard?.classList.remove('hidden');
    if (this.els.libQuickQueryLabel) this.els.libQuickQueryLabel.textContent = item.english;
    if (this.els.libQuickSourceBadge) this.els.libQuickSourceBadge.textContent = item.sourceLabel;
    if (this.els.libQuickBanglaText) this.els.libQuickBanglaText.textContent = item.bangla;
  }

  getDueFlashcardCount() {
    if (typeof this.callbacks.onGetDueFlashcardsCount === 'function') {
      return this.callbacks.onGetDueFlashcardsCount();
    }
    const state = stateManager.getState();
    const now = Date.now();
    const saved = state.savedWords || [];
    if (saved.length === 0) return 6;
    return saved.filter((w) => !w.sm2?.dueAt || Number(w.sm2.dueAt) <= now).length;
  }

  updateBadges() {
    const state = stateManager.getState();
    const wordCount = (state.savedWords || []).length;
    const dueCount = this.getDueFlashcardCount();
    const bookCount = bookStore.books.length;

    if (this.els.dockWordCountBadge) this.els.dockWordCountBadge.textContent = String(wordCount);
    if (this.els.dockDueCountBadge) this.els.dockDueCountBadge.textContent = String(dueCount);
    if (this.els.syncStatusText) {
      this.els.syncStatusText.textContent = bookCount > 0 || wordCount > 0 ? `Local • ${bookCount}B/${wordCount}W` : 'Local';
    }
  }

  renderContinueReading() {
    const el = this.els.continueReadingContainer;
    if (!el) return;
    const latest = bookStore.getContinueReadingBook();
    this.els.wordOfDayContainer?.classList.toggle('lg:col-span-2', !latest);
    if (!latest) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }

    el.classList.remove('hidden');
    const initials = escapeHtml(
      latest.title
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0] || '')
        .join('')
        .toUpperCase() || 'BP'
    );
    const coverHtml = latest.coverDataUrl
      ? `<img src="${escapeHtml(latest.coverDataUrl)}" alt="${escapeHtml(latest.title)} cover" class="w-16 h-22 sm:w-20 sm:h-28 object-cover rounded-lg border border-white/15 shadow-md shrink-0 bg-zinc-900" />`
      : `<div class="w-16 h-22 sm:w-20 sm:h-28 rounded-lg bg-gradient-to-br from-emerald-500/25 via-teal-900/40 to-[#0B0F14] border border-emerald-400/30 flex flex-col items-center justify-center shrink-0 shadow-md">
           <span class="text-base sm:text-lg font-bold text-emerald-300 tracking-tight">${initials}</span>
           <span class="text-[9px] font-mono text-zinc-400 mt-0.5">${escapeHtml(latest.format)}</span>
         </div>`;

    el.innerHTML = `
      <div class="p-4 rounded-2xl bg-gradient-to-br from-emerald-950/35 via-[#11161D] to-[#0B0F14] border border-white/10 bp-accent-glow transition text-left flex items-center gap-3.5 sm:gap-4">
        ${coverHtml}
        <div class="flex-1 min-w-0 space-y-2">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300 uppercase tracking-wide">Continue Reading</span>
              <span class="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/10 text-[10px] font-mono text-zinc-200">${escapeHtml(latest.format)}</span>
              ${latest.shelf ? `<span class="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/25 text-[10px] text-sky-300">${escapeHtml(latest.shelf)}</span>` : ''}
            </div>
            <button type="button" data-book-action="favorite" data-doc-id="${escapeHtml(latest.documentId)}" title="Toggle Favorite" class="text-sm ${latest.isFavorite ? 'text-amber-400' : 'text-zinc-500 hover:text-amber-300'} transition px-1.5 py-0.5 rounded hover:bg-white/[0.05]">★</button>
          </div>

          <div>
            <h3 class="text-sm sm:text-base font-bold text-white truncate" title="${escapeHtml(latest.fileName)}">${escapeHtml(latest.title)}</h3>
            <p class="text-[11px] text-zinc-400 mt-0.5">Page <strong class="text-zinc-200">${latest.currentPage}</strong> of <strong class="text-zinc-200">${latest.totalPages}</strong> • ${latest.progressPct}% completed</p>
          </div>

          <div class="flex items-center gap-3 pt-0.5">
            <div class="flex-1 h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
              <div class="h-full bg-[#10B981] rounded-full transition-all" style="width: ${latest.progressPct}%"></div>
            </div>
            <button type="button" data-book-action="resume" data-doc-id="${escapeHtml(latest.documentId)}" class="px-3.5 py-1.5 rounded-xl bg-[#10B981] hover:bg-emerald-400 text-zinc-950 text-xs font-semibold shadow-md transition whitespace-nowrap">
              Resume →
            </button>
          </div>
        </div>
      </div>
    `;
  }

  renderWordOfDay() {
    const el = this.els.wordOfDayContainer;
    if (!el) return;
    const state = stateManager.getState();
    const wod = getWordOfTheDay(state.savedWords);
    const stats = readingStats.getSummary();

    el.innerHTML = `
      <div class="p-4 rounded-2xl bg-white/[0.025] border border-white/10 bp-accent-glow transition text-left flex flex-col justify-between gap-3">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1.5">
            <span class="font-bn text-xs font-semibold text-emerald-300">আজকের শব্দ • Word of the Day</span>
            <span class="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/10 text-[10px] text-zinc-400">${wod.fromUserWordbook ? 'Your Wordbook' : 'Literary Pick'}</span>
          </div>
          <div class="flex items-center gap-1.5 text-[10px] font-mono text-zinc-300 flex-wrap">
            <span class="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/25 text-amber-300" title="Consecutive active reading days">🔥 ${stats.streakDays}d streak</span>
            <span class="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-zinc-300">${stats.totalMinutes}m • ${stats.totalPagesRead}p read</span>
          </div>
        </div>

        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-base font-bold text-white">${escapeHtml(wod.word.english)}</span>
              <span class="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">${escapeHtml(wod.word.pos)}</span>
            </div>
            <p class="font-bn-book text-sm font-semibold text-emerald-300 mt-1">${escapeHtml(wod.word.bangla)}</p>
            ${wod.word.def ? `<p class="text-[11px] text-zinc-400 mt-0.5 line-clamp-2">${escapeHtml(wod.word.def)}</p>` : ''}
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" data-wod-action="speak-bn" title="Listen Bangla Pronunciation" class="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-medium transition">🔊</button>
            ${!wod.fromUserWordbook ? `<button type="button" data-wod-action="save" title="Save to Wordbook" class="px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-zinc-200 text-xs font-medium transition">+ Save</button>` : ''}
          </div>
        </div>
      </div>
    `;
  }

  renderFilterBar() {
    const el = this.els.libraryFilterBar;
    if (!el) return;
    const customPills = bookStore.customShelves.map((s) => ({
      id: `shelf:${s}`,
      label: `📁 ${s}`
    }));
    const allFilters = [...BUILTIN_LIBRARY_FILTERS, ...customPills];

    el.innerHTML = [
      ...allFilters.map((f) => {
        const active = this.activeFilter === f.id;
        return `<button type="button" data-lib-filter="${escapeHtml(f.id)}" class="px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition border ${
          active
            ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200 font-semibold'
            : 'bg-white/[0.03] border-white/10 text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06]'
        } font-bn">${escapeHtml(f.label)}</button>`;
      }),
      `<button type="button" id="addCustomShelfBtn" class="px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap bg-white/[0.04] hover:bg-white/[0.09] border border-dashed border-white/20 text-emerald-300 transition">+ Shelf</button>`
    ].join('');
  }

  renderBooksGrid() {
    const el = this.els.libraryBooksGrid;
    if (!el) return;
    const books = bookStore.getBooks({ filter: this.activeFilter, query: this.searchQuery });

    if (books.length === 0) {
      el.innerHTML =
        bookStore.books.length === 0
          ? `<div class="col-span-full py-5 px-4 rounded-xl bg-white/[0.02] border border-white/10 text-xs text-zinc-400 text-center">Your bookshelf is ready — import a <strong class="text-zinc-200">.pdf</strong> or <strong class="text-zinc-200">.epub</strong> above, or load the Sample Literary Book.</div>`
          : `<div class="col-span-full py-5 px-4 rounded-xl bg-white/[0.02] border border-white/10 text-xs text-zinc-400 text-center">No books match this shelf or search filter.</div>`;
      return;
    }

    el.innerHTML = books
      .map((b) => {
        const monogram = escapeHtml(
          b.title
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0] || '')
            .join('')
            .toUpperCase() || 'BP'
        );
        const thumb = b.coverDataUrl
          ? `<img src="${escapeHtml(b.coverDataUrl)}" alt="${escapeHtml(b.title)}" class="w-11 h-15 object-cover rounded-md border border-white/10 shrink-0 bg-zinc-900" />`
          : `<div class="w-11 h-15 rounded-md bg-white/[0.05] border border-white/10 flex items-center justify-center text-xs font-bold text-emerald-300 shrink-0">${monogram}</div>`;

        return `
          <div class="p-3 rounded-xl bg-white/[0.025] border border-white/10 bp-accent-glow transition text-left flex items-start gap-3">
            ${thumb}
            <div class="flex-1 min-w-0 space-y-1.5">
              <div class="flex items-start justify-between gap-1.5">
                <button type="button" data-book-action="open" data-doc-id="${escapeHtml(b.documentId)}" class="text-xs font-semibold text-zinc-100 hover:text-emerald-300 truncate text-left block max-w-full" title="${escapeHtml(b.fileName)}">
                  ${escapeHtml(b.title)}
                </button>
                <button type="button" data-book-action="favorite" data-doc-id="${escapeHtml(b.documentId)}" title="Favorite" class="text-xs ${b.isFavorite ? 'text-amber-400' : 'text-zinc-500 hover:text-amber-300'} shrink-0">${b.isFavorite ? '★' : '☆'}</button>
              </div>
              <div class="flex items-center gap-1.5 flex-wrap text-[10px]">
                <span class="px-1.5 py-0.5 rounded bg-white/[0.06] font-mono text-zinc-300">${escapeHtml(b.format)}</span>
                <span class="text-zinc-400">p.${b.currentPage}/${b.totalPages} (${b.progressPct}%)</span>
                ${b.shelf ? `<span class="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 truncate max-w-[90px]">${escapeHtml(b.shelf)}</span>` : ''}
              </div>
              <div class="flex items-center justify-between gap-2 pt-0.5">
                <button type="button" data-book-action="open" data-doc-id="${escapeHtml(b.documentId)}" class="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300">Open →</button>
                <div class="flex items-center gap-1">
                  <button type="button" data-book-action="shelf" data-doc-id="${escapeHtml(b.documentId)}" title="Assign Shelf" class="px-1.5 py-0.5 rounded bg-white/[0.04] hover:bg-white/[0.09] text-[10px] text-zinc-300">Shelf</button>
                  <button type="button" data-book-action="delete" data-doc-id="${escapeHtml(b.documentId)}" title="Safe Delete (keeps Wordbook)" class="px-1.5 py-0.5 rounded bg-white/[0.04] hover:bg-rose-500/20 text-[10px] text-zinc-400 hover:text-rose-300">×</button>
                </div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  renderAll() {
    this.updateBadges();
    this.renderContinueReading();
    this.renderWordOfDay();
    this.renderFilterBar();
    this.renderBooksGrid();
  }
}

export const libraryUI = new LibraryUI();
