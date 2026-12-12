/**
 * BoiPoka Studio v13 — Tab 6: বইকে জিজ্ঞাসা (Ask Your Book — Grounded AI Q&A)
 * Grounds answers strictly on extracted book pages, rendering clickable [Page N] citations
 * and contextual follow-up question chips.
 */

import { aiProvider } from '../api/aiProvider.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { epubReader } from '../epub/epubReader.js';
import { pageManager } from '../pdf/pageManager.js';
import { sanitizeExtractedText, textExtractor } from '../pdf/textExtractor.js';
import { fetchFreeCloudTranslation } from '../translation/translationService.js';
import { escapeHtml } from '../utils/helpers.js';

export class AskBookUI {
  constructor() {
    this.messages = [];
    this.busy = false;
  }

  init() {
    this.els = {
      form: document.getElementById('askBookForm'),
      input: document.getElementById('askBookInput'),
      submitBtn: document.getElementById('askBookSubmitBtn'),
      thread: document.getElementById('askBookThread'),
      suggestions: document.getElementById('askBookSuggestions'),
      clearBtn: document.getElementById('askBookClearBtn')
    };

    this._bindEvents();
    this.renderThread();
  }

  _bindEvents() {
    this.els.form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = (this.els.input?.value || '').trim();
      if (q && !this.busy) {
        if (this.els.input) this.els.input.value = '';
        this.askQuestion(q);
      }
    });

    this.els.suggestions?.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-ask-chip]');
      if (!chip || this.busy) return;
      this.askQuestion(chip.dataset.askChip);
    });

    this.els.thread?.addEventListener('click', (e) => {
      const jump = e.target.closest('[data-ask-jump-page]');
      if (jump) {
        const p = parseInt(jump.dataset.askJumpPage, 10) || 1;
        pageManager.scrollToPage(p);
        eventBus.emit('toast', `Jumped to Page ${p}`);
        return;
      }
      const follow = e.target.closest('[data-ask-followup]');
      if (follow && !this.busy) {
        this.askQuestion(follow.dataset.askFollowup);
      }
    });

    this.els.clearBtn?.addEventListener('click', () => {
      this.messages = [];
      this.renderThread();
    });

    const resetOnDoc = () => {
      this.messages = [];
      this.renderThread();
    };
    eventBus.on('pdf:loaded', resetOnDoc);
    eventBus.on('epub:loaded', resetOnDoc);
  }

  async _gatherGroundedPages(question) {
    const state = stateManager.getState();
    const total = state.totalPages || 0;
    if (!total || (!state.pdfDoc && state.activeFormat !== 'EPUB')) return [];

    const cur = state.currentPage || 1;
    const candidateNums = new Set([cur, Math.max(1, cur - 1), Math.min(total, cur + 1), 1]);
    // Also inspect any cached pages so keyword hits anywhere in the read session are found
    for (const cachedPage of textExtractor.pageTextCache.keys()) {
      if (cachedPage >= 1 && cachedPage <= total) candidateNums.add(cachedPage);
    }
    // Sample up to 12 pages if book is uncached
    for (let p = 1; p <= Math.min(total, 10); p++) candidateNums.add(p);

    const qTokens = (question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).slice(0, 10);
    const scored = [];

    for (const p of candidateNums) {
      let txt = '';
      if (state.activeFormat === 'EPUB') {
        txt = epubReader.getChapterText(p);
      } else {
        const ex = await textExtractor.extractPage(state.pdfDoc, state.documentId || state.pdfName, p);
        txt = ex?.text || '';
      }
      txt = sanitizeExtractedText(txt);
      if (!txt) continue;

      const lower = txt.toLowerCase();
      let score = p === cur ? 4 : Math.abs(p - cur) === 1 ? 2 : 0;
      for (const tok of qTokens) {
        if (lower.includes(tok)) score += 5;
      }
      scored.push({ pageNum: p, score, text: txt.slice(0, 1700) });
    }

    scored.sort((a, b) => b.score - a.score || a.pageNum - b.pageNum);
    return scored.slice(0, 5).sort((a, b) => a.pageNum - b.pageNum);
  }

  async askQuestion(question) {
    const state = stateManager.getState();
    if (!state.pdfDoc && state.activeFormat !== 'EPUB') {
      eventBus.emit('toast', 'Open a PDF or EPUB book first to ask grounded questions');
      return;
    }

    this.busy = true;
    this.messages.push({ role: 'user', text: question });
    this.messages.push({ role: 'assistant', loading: true });
    this.renderThread();

    try {
      const contexts = await this._gatherGroundedPages(question);
      if (contexts.length === 0) {
        this._replaceLoadingMessage({
          role: 'assistant',
          answer: 'এই পৃষ্ঠায় পাঠযোগ্য টেক্সট পাওয়া যায়নি। স্ক্যান করা PDF হলে অনুগ্রহ করে প্রথমে OCR চালান।',
          citedPages: [],
          followUps: []
        });
        return;
      }

      const contextBlock = contexts
        .map((c) => `[Page ${c.pageNum}]\n${c.text}`)
        .join('\n\n---\n\n');

      try {
        const res = await aiProvider.generateStructured({
          systemInstruction:
            'You are BoiPoka Studio v13 Book Research Assistant. Answer the reader\'s question STRICTLY grounded on the provided book page excerpts. Write a clear, insightful answer in natural Bangla (unless the user explicitly asks for English), cite specific page numbers in citedPages, and suggest 2 concise follow-up questions.',
          userPrompt: `Book: "${state.pdfName}" (Current Page: ${state.currentPage})\n\nExcerpts:\n${contextBlock}\n\nReader Question: ${question}`,
          responseSchema: {
            type: 'OBJECT',
            properties: {
              answer: { type: 'STRING' },
              citedPages: { type: 'ARRAY', items: { type: 'INTEGER' } },
              followUps: { type: 'ARRAY', items: { type: 'STRING' } }
            },
            required: ['answer']
          }
        });

        const data = res?.data || {};
        this._replaceLoadingMessage({
          role: 'assistant',
          answer: data.answer || 'প্রদত্ত পৃষ্ঠার তথ্যের ভিত্তিতে উত্তর তৈরি করা সম্ভব হয়নি।',
          citedPages: Array.isArray(data.citedPages) && data.citedPages.length
            ? data.citedPages.filter((p) => p >= 1 && p <= state.totalPages)
            : contexts.slice(0, 2).map((c) => c.pageNum),
          followUps: Array.isArray(data.followUps) ? data.followUps.slice(0, 3) : []
        });
      } catch {
        // Grounded extractive fallback when backend AI is offline/unconfigured
        const topPage = contexts[0];
        const sentences = topPage.text.split(/(?<=[.!?।])\s+/).slice(0, 3).join(' ');
        const bn =
          (await fetchFreeCloudTranslation(sentences, 'auto', 'bn')) ||
          sentences;
        this._replaceLoadingMessage({
          role: 'assistant',
          answer: `পৃষ্ঠা ${topPage.pageNum}-এর প্রাসঙ্গিক অংশ অনুযায়ী:\n${bn}`,
          citedPages: [topPage.pageNum],
          followUps: ['এই পৃষ্ঠার মূল ভাব কী?', 'পরবর্তী অংশে কী ঘটেছে?']
        });
      }
    } finally {
      this.busy = false;
      this.renderThread();
    }
  }

  _replaceLoadingMessage(msg) {
    const idx = this.messages.findIndex((m) => m.loading);
    if (idx !== -1) this.messages[idx] = msg;
    else this.messages.push(msg);
  }

  _formatAnswerWithPageLinks(text) {
    const safe = escapeHtml(text || '');
    return safe
      .replace(/\[(?:Page|পৃষ্ঠা|Ch|Chapter)\s*(\d+)\]/gi, (_, p) => {
        return `<button type="button" data-ask-jump-page="${p}" class="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/35 text-emerald-300 font-mono text-[10px] font-semibold">[Page ${p}]</button>`;
      })
      .replace(/\n/g, '<br/>');
  }

  renderThread() {
    if (!this.els.thread) return;
    if (this.messages.length === 0) {
      this.els.thread.innerHTML = `
        <div class="p-4 rounded-2xl bg-white/[0.02] border border-white/10 text-center space-y-2">
          <p class="font-bn text-xs font-semibold text-emerald-300">বইয়ের যেকোনো বিষয় সম্পর্কে প্রশ্ন করুন</p>
          <p class="text-[11px] text-zinc-400 leading-relaxed">Answers are grounded directly on your open book's pages with clickable <code class="text-emerald-300">[Page N]</code> citations.</p>
        </div>
      `;
      return;
    }

    this.els.thread.innerHTML = this.messages
      .map((m) => {
        if (m.role === 'user') {
          return `
            <div class="ml-6 p-3 rounded-2xl rounded-tr-sm bg-emerald-500/15 border border-emerald-500/30 text-xs text-zinc-100 select-text">
              ${escapeHtml(m.text)}
            </div>
          `;
        }
        if (m.loading) {
          return `
            <div class="mr-4 p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 flex items-center gap-2.5 text-xs text-emerald-300">
              <span class="w-4 h-4 border-2 border-[#10B981] border-t-transparent rounded-full animate-spin shrink-0"></span>
              <span class="font-bn">বইয়ের পৃষ্ঠা বিশ্লেষণ করা হচ্ছে...</span>
            </div>
          `;
        }
        const cites = (m.citedPages || [])
          .map(
            (p) =>
              `<button type="button" data-ask-jump-page="${p}" class="px-2 py-0.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[10px] font-mono font-semibold text-emerald-300 transition">Page ${p} →</button>`
          )
          .join('');
        const followUps = (m.followUps || [])
          .map(
            (fq) =>
              `<button type="button" data-ask-followup="${escapeHtml(fq)}" class="px-2.5 py-1 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-[11px] font-bn text-zinc-200 text-left transition">↳ ${escapeHtml(fq)}</button>`
          )
          .join('');

        return `
          <div class="mr-2 p-3.5 rounded-2xl rounded-tl-sm bg-white/[0.03] border border-white/10 space-y-2.5 select-text">
            <div class="font-bn-book text-[14px] text-zinc-100 leading-[1.85]">${this._formatAnswerWithPageLinks(m.answer)}</div>
            ${cites ? `<div class="flex items-center gap-1.5 flex-wrap pt-1 select-none"><span class="text-[10px] text-zinc-500">Sources:</span>${cites}</div>` : ''}
            ${followUps ? `<div class="flex flex-col gap-1.5 pt-2 border-t border-white/10 select-none">${followUps}</div>` : ''}
          </div>
        `;
      })
      .join('');
    this.els.thread.scrollTop = this.els.thread.scrollHeight;
  }
}

export const askBookUI = new AskBookUI();
