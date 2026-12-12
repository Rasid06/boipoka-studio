/**
 * BoiPoka Studio v13 — Tab 5: Bilingual Export Studio (Markdown & Printable HTML Study Pack)
 * Exports cached page translations, multi-color highlights, personal notes, bookmarks & vocabulary.
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { IDB_STORES, indexedDBManager } from '../storage/indexedDBManager.js';
import { copyTextToClipboard, escapeHtml } from '../utils/helpers.js';

export class ExportUI {
  init() {
    this.els = {
      panel: document.getElementById('tabPanelExport'),
      incTranslations: document.getElementById('expIncTranslations'),
      incHighlights: document.getElementById('expIncHighlights'),
      incBookmarks: document.getElementById('expIncBookmarks'),
      incVocab: document.getElementById('expIncVocab'),
      statsSummary: document.getElementById('exportSummaryStats'),
      downloadMdBtn: document.getElementById('exportDownloadMdBtn'),
      downloadHtmlBtn: document.getElementById('exportDownloadHtmlBtn'),
      copyMdBtn: document.getElementById('exportCopyMdBtn')
    };

    this._bindEvents();
    this.refreshStats();
  }

  _bindEvents() {
    this.els.downloadMdBtn?.addEventListener('click', () => this.exportMarkdown());
    this.els.downloadHtmlBtn?.addEventListener('click', () => this.exportPrintableHtml());
    this.els.copyMdBtn?.addEventListener('click', async () => {
      const md = await this.buildMarkdownDocument();
      copyTextToClipboard(md);
      eventBus.emit('toast', 'Copied Bilingual Study Pack as Markdown');
    });

    const refresh = () => this.refreshStats();
    eventBus.on('pdf:loaded', refresh);
    eventBus.on('epub:loaded', refresh);
    eventBus.on('saved:updated', refresh);
    eventBus.on('bookmarks:updated', refresh);
    eventBus.on('highlights:updated', refresh);
    eventBus.on('pageAi:result', refresh);
  }

  async _collectCachedPageTranslations(documentId) {
    const results = [];
    const state = stateManager.getState();
    try {
      const allCached = await indexedDBManager.getAll(IDB_STORES.PAGE_AI_RESULTS);
      const seenPages = new Set();
      for (const row of allCached) {
        const key = String(row.key || '');
        if (documentId && !key.includes(documentId)) continue;
        if (!key.includes(':translate:')) continue;
        const val = row.value?.data || row.value;
        const paragraphs = Array.isArray(val?.paragraphs) ? val.paragraphs.filter(Boolean) : [];
        if (paragraphs.length === 0) continue;
        const pageMatch = key.match(/:p(\d+):/) || key.match(/\|(\d+)\|/);
        const pageNum = pageMatch ? parseInt(pageMatch[1], 10) : results.length + 1;
        if (seenPages.has(pageNum)) continue;
        seenPages.add(pageNum);
        results.push({
          pageNum,
          title: val.title || `Page ${pageNum}`,
          text: paragraphs.join('\n\n')
        });
      }
    } catch {
      // Fallback to active Page AI translation below
    }

    if (
      results.length === 0 &&
      state.lastPageAiPlainText &&
      state.lastPageAiRenderedPage
    ) {
      results.push({
        pageNum: state.lastPageAiRenderedPage,
        title: `Page ${state.lastPageAiRenderedPage}`,
        text: state.lastPageAiPlainText
      });
    }

    return results.sort((a, b) => a.pageNum - b.pageNum);
  }

  refreshStats() {
    if (!this.els.statsSummary) return;
    const state = stateManager.getState();
    const hlCount = (state.highlights || []).length;
    const noteCount = (state.notes || []).length;
    const bmCount = (state.bookmarks || []).length;
    const wbCount = (state.savedWords || []).length;
    this.els.statsSummary.textContent = `${hlCount} highlights • ${noteCount} notes • ${bmCount} bookmarks • ${wbCount} saved words ready`;
  }

  async _gatherPayload() {
    const state = stateManager.getState();
    const bookTitle = state.pdfName || 'BoiPoka Literary Study Pack';
    const incTr = this.els.incTranslations ? this.els.incTranslations.checked : true;
    const incHl = this.els.incHighlights ? this.els.incHighlights.checked : true;
    const incBm = this.els.incBookmarks ? this.els.incBookmarks.checked : true;
    const incVb = this.els.incVocab ? this.els.incVocab.checked : true;

    const translations = incTr ? await this._collectCachedPageTranslations(state.documentId) : [];
    const highlights = incHl ? [...(state.highlights || [])].sort((a, b) => (a.pageNum || 1) - (b.pageNum || 1)) : [];
    const notes = incHl ? [...(state.notes || [])].filter((n) => !n.quote) : [];
    const bookmarks = incBm ? [...(state.bookmarks || [])].sort((a, b) => (a.pageNum || 1) - (b.pageNum || 1)) : [];
    const vocab = incVb ? [...(state.savedWords || [])] : [];

    return { bookTitle, translations, highlights, notes, bookmarks, vocab };
  }

  async buildMarkdownDocument() {
    const data = await this._gatherPayload();
    const lines = [
      `# ${data.bookTitle} — Bilingual Study Pack`,
      `> Exported from **BoiPoka Studio v13 (13.0.0)** on ${new Date().toLocaleDateString()}`,
      ''
    ];

    if (data.translations.length > 0) {
      lines.push('## 1. Bilingual Page Translations (বাংলা অনুবাদ)');
      lines.push('');
      for (const tr of data.translations) {
        lines.push(`### Page ${tr.pageNum} — ${tr.title}`);
        lines.push(tr.text);
        lines.push('');
      }
    }

    if (data.highlights.length > 0 || data.notes.length > 0) {
      lines.push('## 2. Highlights & Personal Study Notes');
      lines.push('');
      for (const h of data.highlights) {
        lines.push(`- **[Page ${h.pageNum} • ${(h.color || 'emerald').toUpperCase()}]** "${h.text}"`);
        if (h.bangla) lines.push(`  - *বাংলা:* ${h.bangla}`);
        if (h.note) lines.push(`  - *Note:* ${h.note}`);
      }
      for (const n of data.notes) {
        lines.push(`- **[Page ${n.pageNum} • Note]** ${n.content}`);
      }
      lines.push('');
    }

    if (data.bookmarks.length > 0) {
      lines.push('## 3. Bookmarks');
      lines.push('');
      for (const b of data.bookmarks) {
        lines.push(`- **Page ${b.pageNum}**: ${b.label || ''}`);
      }
      lines.push('');
    }

    if (data.vocab.length > 0) {
      lines.push('## 4. Saved Wordbook Vocabulary');
      lines.push('');
      lines.push('| Term | Meaning (বাংলা) | Part of Speech | Context / Definition |');
      lines.push('|---|---|---|---|');
      for (const w of data.vocab) {
        const term = String(w.english || '').replace(/\|/g, '\\|');
        const bn = String(w.bangla || '').replace(/\|/g, '\\|');
        const pos = String(w.pos || 'word').replace(/\|/g, '\\|');
        const ctx = String(w.def || w.contextSentence || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
        lines.push(`| ${term} | ${bn} | ${pos} | ${ctx} |`);
      }
      lines.push('');
    }

    return lines.join('\n');
  }

  async buildPrintableHtmlDocument() {
    const data = await this._gatherPayload();
    return `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(data.bookTitle)} — BoiPoka Studio v13 Study Pack</title>
  <style>
    body { font-family: 'Inter', 'Noto Sans Bengali', system-ui, sans-serif; max-width: 840px; margin: 36px auto; padding: 0 24px; color: #0f172a; line-height: 1.75; }
    header { border-bottom: 2px solid #10b981; padding-bottom: 16px; margin-bottom: 28px; }
    h1 { margin: 0 0 6px 0; font-size: 24px; }
    h2 { margin-top: 32px; color: #047857; font-size: 18px; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
    .meta { font-size: 12px; color: #64748b; }
    .card { background: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #10b981; border-radius: 10px; padding: 14px 18px; margin-bottom: 14px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #ecfdf5; color: #065f46; }
    @media print { body { margin: 12px; } .no-print { display: none; } }
  </style>
</head>
<body>
  <header>
    <div class="no-print" style="float:right"><button onclick="window.print()" style="padding:6px 14px;border-radius:8px;border:1px solid #10b981;background:#10b981;color:#fff;font-weight:600;cursor:pointer;">Print / Save PDF</button></div>
    <h1>${escapeHtml(data.bookTitle)}</h1>
    <div class="meta">Bilingual Study Pack • Generated by BoiPoka Studio v13 (13.0.0) • ${escapeHtml(new Date().toLocaleString())}</div>
  </header>

  ${
    data.translations.length > 0
      ? `<h2>1. বাংলা পৃষ্ঠা অনুবাদ (Page Translations)</h2>` +
        data.translations
          .map(
            (tr) =>
              `<div class="card"><strong>Page ${tr.pageNum} — ${escapeHtml(tr.title)}</strong><p>${escapeHtml(tr.text).replace(/\n\n/g, '</p><p>')}</p></div>`
          )
          .join('')
      : ''
  }

  ${
    data.highlights.length > 0 || data.notes.length > 0
      ? `<h2>2. Highlights &amp; Personal Notes</h2>` +
        data.highlights
          .map(
            (h) =>
              `<div class="card"><strong>Page ${h.pageNum} (${escapeHtml(h.color || 'emerald')})</strong><blockquote>"${escapeHtml(h.text)}"</blockquote>${h.bangla ? `<p><strong>বাংলা:</strong> ${escapeHtml(h.bangla)}</p>` : ''}${h.note ? `<p><em>Note:</em> ${escapeHtml(h.note)}</p>` : ''}</div>`
          )
          .join('') +
        data.notes
          .map((n) => `<div class="card"><strong>Page ${n.pageNum} Note</strong><p>${escapeHtml(n.content)}</p></div>`)
          .join('')
      : ''
  }

  ${
    data.bookmarks.length > 0
      ? `<h2>3. Bookmarks</h2><ul>` +
        data.bookmarks.map((b) => `<li><strong>Page ${b.pageNum}:</strong> ${escapeHtml(b.label || '')}</li>`).join('') +
        `</ul>`
      : ''
  }

  ${
    data.vocab.length > 0
      ? `<h2>4. Saved Wordbook (${data.vocab.length})</h2><table><thead><tr><th>Word / Phrase</th><th>বাংলা অর্থ</th><th>POS</th><th>Definition / Context</th></tr></thead><tbody>` +
        data.vocab
          .map(
            (w) =>
              `<tr><td><strong>${escapeHtml(w.english)}</strong></td><td>${escapeHtml(w.bangla)}</td><td>${escapeHtml(w.pos || '')}</td><td>${escapeHtml(w.def || w.contextSentence || '')}</td></tr>`
          )
          .join('') +
        `</tbody></table>`
      : ''
  }
</body>
</html>`;
  }

  _downloadFile(content, ext, mimeType) {
    const state = stateManager.getState();
    const base = (state.pdfName || 'boipoka-study-pack').replace(/\.(pdf|epub)$/i, '').replace(/[^a-z0-9_-]+/gi, '_');
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}_v13_study_pack.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async exportMarkdown() {
    const md = await this.buildMarkdownDocument();
    this._downloadFile(md, 'md', 'text/markdown;charset=utf-8');
    eventBus.emit('toast', 'Downloaded Bilingual Markdown (.md) Study Pack');
  }

  async exportPrintableHtml() {
    const html = await this.buildPrintableHtmlDocument();
    this._downloadFile(html, 'html', 'text/html;charset=utf-8');
    eventBus.emit('toast', 'Downloaded Printable Study Pack (.html)');
  }
}

export const exportUI = new ExportUI();
