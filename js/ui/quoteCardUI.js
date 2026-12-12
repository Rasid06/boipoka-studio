/**
 * BoiPoka Studio v13 — Bilingual Literary Quote Card Maker (কোট কার্ড)
 * High-resolution HTML5 Canvas renderer across 4 curated themes:
 * 1. Emerald Noir  2. Warm Parchment  3. Midnight Gold  4. Royal Slate
 * Supports 1-click Download PNG and Web Share API (with clipboard/download fallback).
 */

import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';

export const QUOTE_CARD_THEMES = Object.freeze({
  emerald_noir: {
    id: 'emerald_noir',
    label: 'Emerald Noir',
    bgStart: '#070B0F',
    bgEnd: '#0D221C',
    border: 'rgba(16, 185, 129, 0.42)',
    accent: '#10B981',
    quoteGlyph: 'rgba(16, 185, 129, 0.20)',
    sourceColor: '#F3F4F6',
    banglaColor: '#A7F3D0',
    metaColor: '#9CA3AF',
    dividerColor: 'rgba(16, 185, 129, 0.35)'
  },
  warm_parchment: {
    id: 'warm_parchment',
    label: 'Warm Parchment',
    bgStart: '#FAF5E8',
    bgEnd: '#EDE0C8',
    border: 'rgba(146, 64, 14, 0.32)',
    accent: '#B45309',
    quoteGlyph: 'rgba(180, 83, 9, 0.14)',
    sourceColor: '#1C1917',
    banglaColor: '#78350F',
    metaColor: '#57534E',
    dividerColor: 'rgba(180, 83, 9, 0.30)'
  },
  midnight_gold: {
    id: 'midnight_gold',
    label: 'Midnight Gold',
    bgStart: '#09090B',
    bgEnd: '#1B150A',
    border: 'rgba(245, 158, 11, 0.45)',
    accent: '#F59E0B',
    quoteGlyph: 'rgba(245, 158, 11, 0.18)',
    sourceColor: '#FAFAFA',
    banglaColor: '#FDE68A',
    metaColor: '#A1A1AA',
    dividerColor: 'rgba(245, 158, 11, 0.35)'
  },
  royal_slate: {
    id: 'royal_slate',
    label: 'Royal Slate',
    bgStart: '#0B1120',
    bgEnd: '#1E1B4B',
    border: 'rgba(56, 189, 248, 0.40)',
    accent: '#38BDF8',
    quoteGlyph: 'rgba(139, 92, 246, 0.20)',
    sourceColor: '#F1F5F9',
    banglaColor: '#BAE6FD',
    metaColor: '#94A3B8',
    dividerColor: 'rgba(56, 189, 248, 0.32)'
  }
});

function wrapCanvasParagraphs(ctx, text, maxWidth) {
  const lines = [];
  const paragraphs = String(text || '')
    .trim()
    .split(/\n+/)
    .filter(Boolean);

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    let currentLine = '';
    for (const word of words) {
      const test = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && currentLine) {
        lines.push(currentLine);
        currentLine = word;
      } else {
        currentLine = test;
      }
    }
    if (currentLine) lines.push(currentLine);
  }
  return lines;
}

/**
 * Pure deterministic Canvas quote card renderer (1080px wide, adaptive 1080..1440px tall).
 */
export function renderQuoteCardToCanvas(canvas, options = {}) {
  if (!canvas) return null;
  const theme = QUOTE_CARD_THEMES[options.themeId] || QUOTE_CARD_THEMES.emerald_noir;
  const sourceText = String(options.sourceText || '').trim().slice(0, 420);
  const banglaText = String(options.banglaText || '').trim().slice(0, 460);
  const bookTitle = String(options.bookTitle || 'BoiPoka Literary Edition').replace(/\.(pdf|epub)$/i, '');
  const pageNum = options.pageNum || 1;

  const width = 1080;
  const padX = 96;
  const innerWidth = width - padX * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const srcFont = 'italic 500 36px Georgia, "Times New Roman", serif';
  const bnFont = '600 40px "Noto Serif Bengali", "Hind Siliguri", "Nirmala UI", serif';

  ctx.font = srcFont;
  const srcLines = sourceText ? wrapCanvasParagraphs(ctx, `"${sourceText}"`, innerWidth) : [];
  ctx.font = bnFont;
  const bnLines = banglaText ? wrapCanvasParagraphs(ctx, banglaText, innerWidth) : [];

  const srcLineH = 54;
  const bnLineH = 64;
  const contentHeight =
    260 +
    srcLines.length * srcLineH +
    (srcLines.length && bnLines.length ? 68 : 0) +
    bnLines.length * bnLineH +
    190;
  const height = Math.max(1080, Math.min(1480, contentHeight));

  canvas.width = width;
  canvas.height = height;

  // 1. Background gradient
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, theme.bgStart);
  grad.addColorStop(1, theme.bgEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // 2. Editorial frame border
  const frameInset = 40;
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(frameInset, frameInset, width - frameInset * 2, height - frameInset * 2);

  // 3. Decorative oversized literary quote mark
  ctx.fillStyle = theme.quoteGlyph;
  ctx.font = 'bold 170px Georgia, serif';
  ctx.fillText('“', padX - 14, 195);

  // 4. Top accent bar
  ctx.fillStyle = theme.accent;
  ctx.fillRect(padX, 110, 74, 5);

  let cursorY = 235;

  // 5. Original Quote
  if (srcLines.length > 0) {
    ctx.fillStyle = theme.sourceColor;
    ctx.font = srcFont;
    for (const line of srcLines.slice(0, 10)) {
      ctx.fillText(line, padX, cursorY);
      cursorY += srcLineH;
    }
  }

  // 6. Subtle accent divider between Original & Bangla
  if (srcLines.length > 0 && bnLines.length > 0) {
    cursorY += 14;
    ctx.strokeStyle = theme.dividerColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padX, cursorY);
    ctx.lineTo(padX + 160, cursorY);
    ctx.stroke();
    cursorY += 56;
  }

  // 7. Bangla Literary Translation
  if (bnLines.length > 0) {
    ctx.fillStyle = theme.banglaColor;
    ctx.font = bnFont;
    for (const line of bnLines.slice(0, 10)) {
      ctx.fillText(line, padX, cursorY);
      cursorY += bnLineH;
    }
  }

  // 8. Footer: Book Title + Page Number + BoiPoka Studio Watermark
  const footerY = height - 96;
  ctx.strokeStyle = theme.dividerColor;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footerY - 38);
  ctx.lineTo(width - padX, footerY - 38);
  ctx.stroke();

  ctx.fillStyle = theme.sourceColor;
  ctx.font = '600 25px Inter, system-ui, sans-serif';
  const truncTitle = bookTitle.length > 42 ? `${bookTitle.slice(0, 42)}…` : bookTitle;
  ctx.fillText(`${truncTitle}  •  Page ${pageNum}`, padX, footerY);

  ctx.fillStyle = theme.accent;
  ctx.font = '700 22px Inter, system-ui, sans-serif';
  const brandText = 'BoiPoka Studio v13';
  const bw = ctx.measureText(brandText).width;
  ctx.fillText(brandText, width - padX - bw, footerY);

  return { width, height, themeId: theme.id };
}

export class QuoteCardUI {
  constructor() {
    this.activeThemeId = 'emerald_noir';
    this.isOpen = false;
  }

  init() {
    this.els = {
      modal: document.getElementById('quoteCardModal'),
      closeBtn: document.getElementById('closeQuoteCardBtn'),
      canvas: document.getElementById('quoteCardCanvas'),
      themeBar: document.getElementById('quoteCardThemeBar'),
      sourceInput: document.getElementById('quoteCardSourceInput'),
      banglaInput: document.getElementById('quoteCardBanglaInput'),
      bookInput: document.getElementById('quoteCardBookInput'),
      pageInput: document.getElementById('quoteCardPageInput'),
      downloadBtn: document.getElementById('quoteCardDownloadBtn'),
      shareBtn: document.getElementById('quoteCardShareBtn')
    };

    this._bindEvents();
  }

  _bindEvents() {
    eventBus.on('ui:openQuoteCard', (payload) => this.open(payload));
    this.els.closeBtn?.addEventListener('click', () => this.close());

    this.els.themeBar?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quote-theme]');
      if (!btn) return;
      this.activeThemeId = btn.dataset.quoteTheme || 'emerald_noir';
      this._syncThemeButtons();
      this.redraw();
    });

    const onInput = () => this.redraw();
    this.els.sourceInput?.addEventListener('input', onInput);
    this.els.banglaInput?.addEventListener('input', onInput);
    this.els.bookInput?.addEventListener('input', onInput);
    this.els.pageInput?.addEventListener('input', onInput);

    this.els.downloadBtn?.addEventListener('click', () => this.downloadPng());
    this.els.shareBtn?.addEventListener('click', () => this.shareCard());
  }

  open(payload = {}) {
    const state = stateManager.getState();
    this.isOpen = true;
    if (this.els.sourceInput) this.els.sourceInput.value = payload.sourceText || state.currentLookup?.english || '';
    if (this.els.banglaInput) this.els.banglaInput.value = payload.banglaText || state.currentLookup?.bangla || '';
    if (this.els.bookInput) this.els.bookInput.value = (payload.bookTitle || state.pdfName || 'BoiPoka Studio').replace(/\.(pdf|epub)$/i, '');
    if (this.els.pageInput) this.els.pageInput.value = String(payload.pageNum || state.currentPage || 1);

    this._syncThemeButtons();
    this.els.modal?.classList.remove('hidden');
    this.redraw();
  }

  close() {
    this.isOpen = false;
    this.els.modal?.classList.add('hidden');
  }

  _syncThemeButtons() {
    this.els.themeBar?.querySelectorAll('[data-quote-theme]').forEach((btn) => {
      const active = btn.dataset.quoteTheme === this.activeThemeId;
      btn.className = active
        ? 'px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 transition'
        : 'px-2.5 py-1.5 rounded-xl text-xs font-medium bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-zinc-300 transition';
    });
  }

  redraw() {
    if (!this.els.canvas) return;
    renderQuoteCardToCanvas(this.els.canvas, {
      themeId: this.activeThemeId,
      sourceText: this.els.sourceInput?.value || '',
      banglaText: this.els.banglaInput?.value || '',
      bookTitle: this.els.bookInput?.value || 'BoiPoka Studio',
      pageNum: parseInt(this.els.pageInput?.value || '1', 10) || 1
    });
  }

  async _canvasToBlob() {
    if (!this.els.canvas) return null;
    return new Promise((resolve) => this.els.canvas.toBlob(resolve, 'image/png'));
  }

  async downloadPng() {
    this.redraw();
    const blob = await this._canvasToBlob();
    if (!blob) return;
    const pageNum = parseInt(this.els.pageInput?.value || '1', 10) || 1;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `boipoka_quote_p${pageNum}_${this.activeThemeId}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    eventBus.emit('toast', 'Downloaded Bilingual Quote Card PNG');
  }

  async shareCard() {
    this.redraw();
    const blob = await this._canvasToBlob();
    if (!blob) return;
    const pageNum = parseInt(this.els.pageInput?.value || '1', 10) || 1;
    const file = new File([blob], `boipoka_quote_p${pageNum}.png`, { type: 'image/png' });
    const shareTitle = `${this.els.bookInput?.value || 'BoiPoka'} — Quote Card`;
    const shareText = `"${this.els.sourceInput?.value || ''}"\n${this.els.banglaInput?.value || ''}\n— BoiPoka Studio v13`;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ title: shareTitle, text: shareText, files: [file] });
        } else {
          await navigator.share({ title: shareTitle, text: shareText });
        }
        eventBus.emit('toast', 'Shared Bilingual Quote Card');
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }

    // Graceful clipboard image fallback -> PNG download fallback
    if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        eventBus.emit('toast', 'Copied Quote Card PNG to clipboard');
        return;
      } catch {
        // Fall through to PNG download
      }
    }

    await this.downloadPng();
  }
}

export const quoteCardUI = new QuoteCardUI();
