/**
 * BoiPoka Studio v13 — Tab 7: গল্প ও চরিত্র (Spoiler-Free Story Recap & Character Map)
 * STRICT SPOILER GUARD: Only reads pages 1..currentPage (NEVER reads any page > currentPage).
 */

import { aiProvider } from '../api/aiProvider.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { epubReader } from '../epub/epubReader.js';
import { sanitizeExtractedText, textExtractor } from '../pdf/textExtractor.js';
import { fetchFreeCloudTranslation } from '../translation/translationService.js';
import { escapeHtml } from '../utils/helpers.js';

/**
 * Pure spoiler-free page sampler: guarantees zero access to any page > currentPage.
 */
export function getSpoilerFreeSamplePages(totalPages, currentPage, maxSamples = 6) {
  const safeMax = Math.max(1, Math.min(Number(totalPages) || 1, Number(currentPage) || 1));
  if (safeMax <= maxSamples) {
    return Array.from({ length: safeMax }, (_, i) => i + 1);
  }
  const picks = new Set([1, safeMax, Math.max(1, safeMax - 1)]);
  const remaining = maxSamples - picks.size;
  const step = Math.max(1, Math.floor(safeMax / (remaining + 1)));
  for (let p = 1 + step; p < safeMax && picks.size < maxSamples; p += step) {
    picks.add(Math.min(safeMax, p));
  }
  return Array.from(picks)
    .filter((p) => p >= 1 && p <= safeMax)
    .sort((a, b) => a - b);
}

export class RecapUI {
  constructor() {
    this.lastRecap = null;
    this.busy = false;
  }

  init() {
    this.els = {
      guardBadge: document.getElementById('recapGuardBadge'),
      generateBtn: document.getElementById('generateRecapBtn'),
      output: document.getElementById('recapOutputContainer')
    };

    this._bindEvents();
    this.syncGuardBadge();
  }

  _bindEvents() {
    this.els.generateBtn?.addEventListener('click', () => {
      if (!this.busy) this.generateRecap();
    });

    const onPageOrBook = () => this.syncGuardBadge();
    eventBus.on('page:changed', onPageOrBook);
    eventBus.on('pdf:loaded', () => {
      this.lastRecap = null;
      this.syncGuardBadge();
      this.renderEmpty();
    });
    eventBus.on('epub:loaded', () => {
      this.lastRecap = null;
      this.syncGuardBadge();
      this.renderEmpty();
    });
  }

  syncGuardBadge() {
    if (!this.els.guardBadge) return;
    const state = stateManager.getState();
    const cur = state.currentPage || 1;
    const unit = state.activeFormat === 'EPUB' ? 'Chapters' : 'Pages';
    this.els.guardBadge.textContent = `🔒 Spoiler-Free • ${unit} 1–${cur} only`;
  }

  renderEmpty() {
    if (!this.els.output) return;
    const state = stateManager.getState();
    const cur = state.currentPage || 1;
    this.els.output.innerHTML = `
      <div class="p-5 rounded-2xl bg-white/[0.02] border border-white/10 text-center space-y-2">
        <p class="font-bn text-xs font-semibold text-emerald-300">স্পয়লার-মুক্ত গল্পের সংক্ষিপ্তসার ও চরিত্র মানচিত্র</p>
        <p class="text-[11px] text-zinc-400 leading-relaxed">Strictly analyzes pages <strong class="text-zinc-200">1 to ${cur}</strong> — future chapters beyond Page ${cur} are never read.</p>
      </div>
    `;
  }

  async generateRecap() {
    const state = stateManager.getState();
    if (!state.pdfDoc && state.activeFormat !== 'EPUB') {
      eventBus.emit('toast', 'Open a PDF or EPUB book first');
      return;
    }

    this.busy = true;
    const maxPage = Math.max(1, Math.min(state.totalPages || 1, state.currentPage || 1));
    const samplePages = getSpoilerFreeSamplePages(state.totalPages, maxPage, 6);

    if (this.els.output) {
      this.els.output.innerHTML = `
        <div class="py-10 px-4 rounded-2xl bg-white/[0.025] border border-white/10 flex flex-col items-center justify-center text-center gap-2.5">
          <div class="w-6 h-6 border-2 border-[#10B981] border-t-transparent rounded-full animate-spin"></div>
          <p class="font-bn text-xs text-emerald-300">পৃষ্ঠা ১–${maxPage} থেকে গল্প ও চরিত্র বিশ্লেষণ করা হচ্ছে...</p>
        </div>
      `;
    }

    try {
      const excerpts = [];
      for (const p of samplePages) {
        if (p > maxPage) continue; // Hard spoiler barrier
        let txt = '';
        if (state.activeFormat === 'EPUB') {
          txt = epubReader.getChapterText(p);
        } else {
          const ex = await textExtractor.extractPage(state.pdfDoc, state.documentId || state.pdfName, p);
          txt = ex?.text || '';
        }
        txt = sanitizeExtractedText(txt);
        if (txt) {
          excerpts.push(`[Page ${p}]\n${txt.slice(0, 1500)}`);
        }
      }

      if (excerpts.length === 0) {
        if (this.els.output) {
          this.els.output.innerHTML = `<div class="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">No selectable text found on Pages 1–${maxPage}. Run OCR first on scanned PDFs.</div>`;
        }
        return;
      }

      const combined = excerpts.join('\n\n---\n\n');
      let recapData = null;

      try {
        const res = await aiProvider.generateStructured({
          systemInstruction:
            'You are a literary companion in BoiPoka Studio v13. Produce a SPOILER-FREE Story Recap, Key Takeaways, and Character/Concept Map in natural Bangla based ONLY on the provided pages (1 up to currentPage). Never speculate or spoil future events.',
          userPrompt: `Book: "${state.pdfName}" (Spoiler-Free Cutoff: Page ${maxPage})\n\nRead Pages:\n${combined}`,
          responseSchema: {
            type: 'OBJECT',
            properties: {
              recapTitle: { type: 'STRING' },
              recapSummary: { type: 'STRING' },
              keyTakeaways: { type: 'ARRAY', items: { type: 'STRING' } },
              characters: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    name: { type: 'STRING' },
                    role: { type: 'STRING' },
                    description: { type: 'STRING' }
                  },
                  required: ['name', 'role', 'description']
                }
              }
            },
            required: ['recapSummary', 'keyTakeaways', 'characters']
          }
        });
        recapData = res?.data || null;
      } catch {
        // Grounded extractive fallback when backend AI is offline
        const joinedText = excerpts.map((e) => e.replace(/^\[Page \d+\]\n/, '')).join(' ');
        const opening = joinedText.split(/(?<=[.!?।])\s+/).slice(0, 4).join(' ');
        const bnSummary = (await fetchFreeCloudTranslation(opening, 'auto', 'bn')) || opening;
        const nameMatches = Array.from(
          new Set((joinedText.match(/\b[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?\b/g) || []).filter((w) => !/^(The|This|That|From|When|There|Whenever|By|In|At|Page)$/.test(w)))
        ).slice(0, 4);

        recapData = {
          recapTitle: `পৃষ্ঠা ১–${maxPage} সংক্ষিপ্তসার`,
          recapSummary: bnSummary,
          keyTakeaways: [
            `পৃষ্ঠা ১ থেকে ${maxPage} পর্যন্ত পঠিত অংশের ভিত্তিতে প্রস্তুতকৃত স্পয়লার-মুক্ত সারাংশ।`
          ],
          characters: nameMatches.map((nm) => ({
            name: nm,
            role: `পৃষ্ঠা ১–${maxPage}-এ উল্লেখিত`,
            description: 'পাঠ্য অংশে উল্লিখিত চরিত্র বা গুরুত্বপূর্ণ নাম।'
          }))
        };
      }

      this.lastRecap = { maxPage, ...recapData };
      this._renderRecapResult(this.lastRecap);
    } finally {
      this.busy = false;
    }
  }

  _renderRecapResult(data) {
    if (!this.els.output || !data) return;
    const takeaways = (data.keyTakeaways || [])
      .map((t) => `<li class="font-bn text-xs text-zinc-200 leading-relaxed">${escapeHtml(t)}</li>`)
      .join('');
    const chars = (data.characters || [])
      .map(
        (c) => `
          <div class="p-3 rounded-xl bg-[#0B0F14] border border-white/10 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold text-emerald-300">${escapeHtml(c.name)}</span>
              <span class="px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/30 text-[10px] text-violet-200 font-bn">${escapeHtml(c.role || '')}</span>
            </div>
            <p class="font-bn text-xs text-zinc-300 leading-relaxed">${escapeHtml(c.description || '')}</p>
          </div>
        `
      )
      .join('');

    this.els.output.innerHTML = `
      <div class="space-y-3 select-text">
        <div class="p-3.5 rounded-2xl bg-white/[0.03] border border-emerald-500/25 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <h4 class="font-bn text-sm font-bold text-white">${escapeHtml(data.recapTitle || `পৃষ্ঠা ১–${data.maxPage} পর্যন্ত সংক্ষিপ্তসার`)}</h4>
            <span class="px-2 py-0.5 rounded-full bg-emerald-500/15 text-[10px] font-mono text-emerald-300">1..${data.maxPage}</span>
          </div>
          <p class="font-bn-book text-[14px] text-zinc-100 leading-[1.85]">${escapeHtml(data.recapSummary || '')}</p>
        </div>

        ${
          takeaways
            ? `<div class="p-3.5 rounded-2xl bg-white/[0.025] border border-white/10 space-y-2">
                 <div class="text-[11px] font-semibold text-sky-300 uppercase tracking-wider">Key Takeaways (মূল পয়েন্ট)</div>
                 <ul class="list-disc ps-4 space-y-1.5">${takeaways}</ul>
               </div>`
            : ''
        }

        ${
          chars
            ? `<div class="p-3.5 rounded-2xl bg-white/[0.025] border border-white/10 space-y-2">
                 <div class="text-[11px] font-semibold text-violet-300 uppercase tracking-wider">Character &amp; Concept Map</div>
                 <div class="space-y-2">${chars}</div>
               </div>`
            : ''
        }
      </div>
    `;
  }
}

export const recapUI = new RecapUI();
