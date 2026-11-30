/**
 * BoiPoka Studio v7 — PDF Document Lifecycle, Sample Book Generator & Auto Language Detection
 */

import { LANGUAGE_CODES } from '../config/constants.js';
import { classifyPdfError, errorHandler } from '../core/errorHandler.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { detectTextLanguage, summarizeDocumentLanguages } from '../language/languageDetector.js';
import { ocrManager } from '../ocr/ocrManager.js';
import { database } from '../storage/database.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { hashString } from '../utils/helpers.js';
import { perfMonitor } from '../utils/performance.js';
import { pageManager } from './pageManager.js';
import { pdfRenderer } from './pdfRenderer.js';
import { textExtractor } from './textExtractor.js';

export function initPdfWorker() {
  if (typeof pdfjsLib !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
}

export function generateSampleLiteraryPdf() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const marginX = 56;
  const maxWidth = 483;

  // PAGE 1
  doc.setFont('times', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('BOIPOKA LITERARY SAMPLE EDITION  •  DEDICATION', marginX, 62);

  doc.setFont('times', 'normal');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  const dedicationLines = doc.splitTextToSize(
    'This book is dedicated to Haris and Farah, both the noor of my eyes, and to the women of Afghanistan.',
    420
  );
  doc.text(dedicationLines, 297, 290, { align: 'center', lineHeightFactor: 1.65 });

  doc.setDrawColor(203, 213, 225);
  doc.line(210, 355, 384, 355);

  doc.setFont('times', 'italic');
  doc.setFontSize(12);
  doc.setTextColor(71, 85, 105);
  const noteLines = doc.splitTextToSize(
    'Try highlighting the dedication above to compare Book-Grade AI literary Bengali against Instant mode. Scroll to Pages 2 and 3 for full chapters of "The Monsoon Over Padma" and "The Art of Deep Reading".',
    410
  );
  doc.text(noteLines, 297, 390, { align: 'center', lineHeightFactor: 1.6 });

  doc.setFont('times', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(148, 163, 184);
  doc.text('Page 1 of 3', 297, 780, { align: 'center' });

  // PAGE 2
  doc.addPage();
  doc.setFont('times', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('BOIPOKA LITERARY SAMPLE EDITION  •  CHAPTER ONE', marginX, 62);

  doc.setFont('times', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(15, 23, 42);
  doc.text('The Monsoon Over Padma', marginX, 96);

  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, 110, marginX + maxWidth, 110);

  doc.setFont('times', 'normal');
  doc.setFontSize(13);
  doc.setTextColor(30, 41, 59);

  const page2Paragraphs = [
    'By late afternoon, the sky above the wide river turned a brooding slate grey, a silent harbinger of the relentless monsoon. From the wooden veranda of the old ferry house, Arif watched the water swell and swallow the ephemeral sandbars that had glistened in the morning sun.',
    'There was a poignant melancholy in the shifting wind, yet it carried a quiet nostalgia that tethered him to his grandfather\'s stories. Whenever adversity struck the delta, the villagers did not merely lament their fate; instead, they met every storm with stoic fortitude and an unwavering resilience.',
    'At dusk, a lantern flickered along the embankment. An elderly boatman, known throughout the ghat for his taciturn nature and sagacious counsel, tied his timber boat with meticulous care. "The river takes what is fragile," he murmured with candid equanimity, "but it never erases what is intrinsic to the soil."',
    'Arif opened his weathered notebook, determined to chronicle the intricate rhythm of delta life before modernity rendered these coastal traditions obsolete. In the luminous hush between thunderclaps, he felt a sudden epiphany: memory itself is a sanctuary against transient time.'
  ];

  let y = 142;
  page2Paragraphs.forEach((p) => {
    const lines = doc.splitTextToSize(p, maxWidth);
    doc.text(lines, marginX, y, { lineHeightFactor: 1.55 });
    y += lines.length * 13 * 1.55 + 16;
  });

  doc.setFont('times', 'italic');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('Page 2 of 3  •  Highlight words like "harbinger", "ephemeral", "equanimity" or click "Translate Page".', marginX, 780);

  // PAGE 3
  doc.addPage();
  doc.setFont('times', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('BOIPOKA LITERARY SAMPLE EDITION  •  CHAPTER TWO', marginX, 62);

  doc.setFont('times', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(15, 23, 42);
  doc.text('The Art of Deep Reading in a Restless Age', marginX, 96);

  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, 110, marginX + maxWidth, 110);

  doc.setFont('times', 'normal');
  doc.setFontSize(13);
  doc.setTextColor(30, 41, 59);

  const page3Paragraphs = [
    'In an era where digital notifications are ubiquitous, sustained solitude with a single book has become a quiet act of rebellion. Skimming headlines creates an illusion of erudite awareness, yet genuine insight requires slow, deliberate contemplation.',
    'When we scrutinize an eloquent argument or linger over the subtle nuance of a metaphor, our minds cultivate empathy and pragmatic clarity. Complex ideas rarely yield their true value to hurried eyes; they demand patient curiosity and a willingness to wrestle with ambiguity.',
    'True literacy is not measured by the sheer speed at which one turns pages, nor by a superficial display of rhetoric. Rather, it is a compelling dialogue across centuries—a catalyst that transforms passive information into coherent wisdom and lasting personal integrity.',
    'To read deeply is to build an internal labyrinth of living ideas, where serendipity connects forgotten passages with present challenges, illuminating the horizon ahead with lucid purpose.'
  ];

  y = 142;
  page3Paragraphs.forEach((p) => {
    const lines = doc.splitTextToSize(p, maxWidth);
    doc.text(lines, marginX, y, { lineHeightFactor: 1.55 });
    y += lines.length * 13 * 1.55 + 16;
  });

  doc.setFont('times', 'italic');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('Page 3 of 3  •  Try "Summary" in the reader bar for Quick or Detailed single-page takeaways.', marginX, 780);

  return doc.output('arraybuffer');
}

export class PdfManager {
  async loadFromArrayBuffer(arrayBuffer, fileName) {
    const state = stateManager.getState();
    const openStartTs = performance.now();

    try {
      audioPlayer.stop();
      ocrManager.cancel(true);
      pdfRenderer.cancelAllTasks();

      if (state.pdfDoc) {
        try {
          await state.pdfDoc.destroy();
        } catch {
          // Ignore
        }
        state.pdfDoc = null;
      }

      textExtractor.clear();
      state.pdfName = fileName || 'Document.pdf';
      state.documentId = hashString(`${state.pdfName}|${arrayBuffer.byteLength}`);
      state.ocr.completedPages = new Set();
      state.ocr.pageMetadata = {};
      state.lastPageAiRenderedPage = null;
      state.detectedDocLanguage = {
        language: LANGUAGE_CODES.UNKNOWN,
        confidence: 0,
        uncertain: true,
        isMixed: false,
        statusText: 'Detecting language...',
        perPage: {}
      };
      eventBus.emit('language:updated', state.detectedDocLanguage);

      if (typeof pdfjsLib === 'undefined') {
        throw new Error('PDF.js library failed to load.');
      }

      const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
      state.pdfDoc = await loadingTask.promise;
      state.totalPages = state.pdfDoc.numPages;

      const openMs = performance.now() - openStartTs;
      perfMonitor.recordPdfOpen(openMs);

      // Fit scale on narrower screens
      const firstPage = await state.pdfDoc.getPage(1);
      const unscaledViewport = firstPage.getViewport({ scale: 1 });
      const viewportWidth = pdfRenderer.viewportEl?.clientWidth || window.innerWidth;
      if (viewportWidth < 900) {
        const pad = viewportWidth < 640 ? 16 : 48;
        const fitScale = Math.max(260, viewportWidth - pad) / unscaledViewport.width;
        state.scale = Math.max(0.35, Math.min(2.2, Math.round(fitScale * 100) / 100));
      }

      const savedPage = await database.getReadingProgress(state.pdfName);
      state.currentPage = Math.max(1, Math.min(state.totalPages, savedPage));

      // Load document glossary & bookmarks
      const [glossary, bookmarks, highlights, notes] = await Promise.all([
        database.getGlossaryEntries(state.documentId),
        database.getBookmarks(state.documentId),
        database.getHighlights(state.documentId),
        database.getNotes(state.documentId)
      ]);
      state.glossaryEntries = glossary;
      state.bookmarks = bookmarks;
      state.highlights = highlights;
      state.notes = notes;

      await database.savePdfMetadata(state.documentId, {
        documentId: state.documentId,
        fileName: state.pdfName,
        totalPages: state.totalPages,
        byteLength: arrayBuffer.byteLength,
        lastOpenedAt: Date.now()
      });

      eventBus.emit('pdf:loaded', {
        fileName: state.pdfName,
        documentId: state.documentId,
        totalPages: state.totalPages,
        currentPage: state.currentPage,
        scale: state.scale,
        openMs: Math.round(openMs)
      });

      await pdfRenderer.buildSkeletons();
      pageManager.onPageChanged(state.currentPage);

      if (state.currentPage > 1) {
        setTimeout(() => pageManager.scrollToPage(state.currentPage, 'auto'), 120);
        eventBus.emit('toast', `Resumed ${state.pdfName} at Page ${state.currentPage}`);
      } else {
        eventBus.emit('toast', `Loaded "${state.pdfName}" (${state.totalPages} pages • ${Math.round(openMs)}ms)`);
      }

      // Run non-blocking automatic language detection on representative sample pages
      this.detectDocumentLanguage().catch(() => {});
    } catch (err) {
      perfMonitor.recordError();
      const appErr = errorHandler.record(classifyPdfError(err), 'pdf:load');
      eventBus.emit('pdf:error', appErr);
      eventBus.emit('toast', appErr.userMessage);
    }
  }

  /**
   * Sample up to 4 pages (current, 1, middle, last) to detect document & page languages
   * without blocking initial rendering or OCRing usable pages unnecessarily.
   */
  async detectDocumentLanguage() {
    const state = stateManager.getState();
    if (!state.pdfDoc) return null;

    const sampleSet = new Set([1, state.currentPage]);
    if (state.totalPages >= 3) sampleSet.add(Math.ceil(state.totalPages / 2));
    if (state.totalPages >= 2) sampleSet.add(Math.min(state.totalPages, 3));

    const detections = [];
    let scannedCount = 0;

    for (const pageNum of sampleSet) {
      const extracted = await textExtractor.extractPage(state.pdfDoc, state.pdfName, pageNum);
      if (extracted.isUsable && extracted.detection) {
        detections.push({ pageNum, detection: extracted.detection });
      } else {
        scannedCount += 1;
      }
    }

    if (detections.length === 0 && scannedCount > 0) {
      const status = {
        language: LANGUAGE_CODES.UNKNOWN,
        confidence: 0,
        uncertain: true,
        isMixed: false,
        needsOcr: true,
        statusText: 'Scanned PDF — run OCR to detect language',
        perPage: {}
      };
      state.detectedDocLanguage = status;
      eventBus.emit('language:updated', status);
      return status;
    }

    const summary = summarizeDocumentLanguages(detections);
    state.detectedDocLanguage = summary;
    eventBus.emit('language:updated', summary);
    return summary;
  }
}

export const pdfManager = new PdfManager();
