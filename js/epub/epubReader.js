/**
 * BoiPoka Studio v13 — Reflowable EPUB Reader Engine
 * Parses .epub archives offline via epubjs + JSZip, extracts metadata/cover/TOC/spine chapters,
 * renders distraction-free reflowable chapters, and supports word/phrase selection + Paragraph Tap-to-Translate.
 */

import ePub from 'epubjs';
import JSZip from 'jszip';
import { canonicalizeLanguageTag } from '../config/languageRegistry.js';
import { AppError, ERROR_CATEGORIES, errorHandler } from '../core/errorHandler.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { detectTextLanguage, summarizeDocumentLanguages } from '../language/languageDetector.js';
import { MAX_CACHED_BOOK_BINARY_BYTES, bookStore } from '../library/bookStore.js';
import { readingStats } from '../library/readingStats.js';
import { ocrManager } from '../ocr/ocrManager.js';
import { computePdfSha256, getPdfUploadLimits } from '../pdf/pdfManager.js';
import { pdfRenderer } from '../pdf/pdfRenderer.js';
import { sanitizeExtractedText, textExtractor } from '../pdf/textExtractor.js';
import { database } from '../storage/database.js';
import { buildTranslationContext } from '../translation/contextBuilder.js';
import { translationManager } from '../translation/translationManager.js';
import { fetchFreeCloudTranslation, translationService } from '../translation/translationService.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { escapeHtml } from '../utils/helpers.js';

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04

export function isEpubFile(fileOrName) {
  if (!fileOrName) return false;
  if (typeof fileOrName === 'string') return /\.epub$/i.test(fileOrName.trim());
  const name = String(fileOrName.name || '');
  const mime = String(fileOrName.type || '').toLowerCase();
  return /\.epub$/i.test(name) || mime === 'application/epub+zip';
}

export function hasZipMagicHeader(bytesOrBuffer) {
  const bytes = bytesOrBuffer instanceof Uint8Array ? bytesOrBuffer : new Uint8Array(bytesOrBuffer || 0);
  if (bytes.byteLength < 4) return false;
  return (
    bytes[0] === ZIP_MAGIC[0] &&
    bytes[1] === ZIP_MAGIC[1] &&
    bytes[2] === ZIP_MAGIC[2] &&
    bytes[3] === ZIP_MAGIC[3]
  );
}

function resolveRelativeZipPath(baseDir, relHref) {
  const cleanHref = String(relHref || '').split('#')[0].split('?')[0].trim();
  if (!cleanHref) return '';
  if (!baseDir) return cleanHref.replace(/^\/+/, '');
  const stack = baseDir.split('/').filter(Boolean);
  for (const seg of cleanHref.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') stack.pop();
    else stack.push(seg);
  }
  return stack.join('/');
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code) || 32));
}

export function parseXhtmlToBlocks(xhtmlString, fallbackTitle = '') {
  const raw = String(xhtmlString || '');
  const blocks = [];
  let detectedHeading = '';

  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      let doc = parser.parseFromString(raw, 'application/xhtml+xml');
      if (doc.querySelector('parsererror')) {
        doc = parser.parseFromString(raw, 'text/html');
      }
      doc.querySelectorAll('script, style, nav, svg, noscript').forEach((n) => n.remove());
      const body = doc.body || doc.documentElement;
      const nodes = body ? Array.from(body.querySelectorAll('h1, h2, h3, h4, p, blockquote, li')) : [];

      if (nodes.length > 0) {
        for (const node of nodes) {
          // Skip nested block duplicates (e.g. <p> inside <blockquote> or <li>)
          const parentTag = node.parentElement?.tagName?.toLowerCase() || '';
          if (node.tagName.toLowerCase() === 'p' && (parentTag === 'blockquote' || parentTag === 'li')) {
            continue;
          }
          const text = sanitizeExtractedText(node.textContent || '');
          if (!text) continue;
          const tag = node.tagName.toLowerCase();
          if (!detectedHeading && /^h[1-4]$/.test(tag)) {
            detectedHeading = text;
          }
          blocks.push({ tag, text });
        }
      } else if (body) {
        const whole = sanitizeExtractedText(body.textContent || '');
        if (whole) {
          whole
            .split(/\n{2,}/)
            .map((p) => p.trim())
            .filter(Boolean)
            .forEach((p) => blocks.push({ tag: 'p', text: p }));
        }
      }
    } catch {
      // Fallback below
    }
  }

  if (blocks.length === 0) {
    const stripped = raw
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '');
    const tagRe = /<(h[1-4]|p|blockquote|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let match;
    while ((match = tagRe.exec(stripped)) !== null) {
      const tag = match[1].toLowerCase();
      const inner = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' '));
      const text = sanitizeExtractedText(inner);
      if (!text) continue;
      if (!detectedHeading && /^h[1-4]$/.test(tag)) detectedHeading = text;
      blocks.push({ tag, text });
    }
    if (blocks.length === 0) {
      const plain = sanitizeExtractedText(decodeHtmlEntities(stripped.replace(/<[^>]+>/g, '\n')));
      if (plain) {
        plain
          .split(/\n+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((s) => blocks.push({ tag: 'p', text: s }));
      }
    }
  }

  return {
    title: detectedHeading || fallbackTitle || 'Section',
    blocks,
    plainText: blocks.map((b) => b.text).join('\n\n')
  };
}

/**
 * Create a self-contained literary sample EPUB3 ArrayBuffer in memory (zero network needed).
 */
export async function generateSampleEpubBuffer() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/epub+zip"/>
  </rootfiles>
</container>`
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">urn:uuid:boipoka-v13-sample-epub</dc:identifier>
    <dc:title>Echoes of the Meghna</dc:title>
    <dc:creator>Mohammad Rasid</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`
  );
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Navigation</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <ol>
      <li><a href="ch1.xhtml">Chapter 1: Lanterns on the Estuary</a></li>
      <li><a href="ch2.xhtml">Chapter 2: Letters Written in Rain</a></li>
    </ol>
  </nav>
</body>
</html>`
  );
  zip.file(
    'OEBPS/ch1.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter 1</title></head>
<body>
  <h1>Chapter 1: Lanterns on the Estuary</h1>
  <p>Across the wide estuary of the Meghna, twilight arrived with a luminous hush that turned every wooden boat into a drifting silhouette.</p>
  <p>Nadia stood by the brass railing with an old leather notebook, listening to the rhythmic oars and contemplating how resilient rivers carry centuries of unspoken memory.</p>
</body>
</html>`
  );
  zip.file(
    'OEBPS/ch2.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter 2</title></head>
<body>
  <h1>Chapter 2: Letters Written in Rain</h1>
  <p>When the first monsoon squall swept across the corrugated rooftops, the scent of wet earth awakened a profound nostalgia throughout the quiet river town.</p>
  <p>Every annotated margin in her grandfather's book felt like a bridge between generations, proving that literature remains an enduring sanctuary against fleeting time.</p>
</body>
</html>`
  );
  return zip.generateAsync({ type: 'arraybuffer' });
}

class EpubReader {
  constructor() {
    this.containerEl = null;
    this.viewportEl = null;
    this.chapters = [];
    this.toc = [];
    this.metadata = null;
    this.paragraphTranslations = new Map(); // key `${chapterNum}:${blockIdx}` -> bangla text
    this._boundEvents = false;
  }

  bindElements({ containerEl, viewportEl }) {
    this.containerEl = containerEl;
    this.viewportEl = viewportEl;
    if (!this._boundEvents && this.containerEl) {
      this._boundEvents = true;
      this._attachContainerInteractions();
    }
  }

  cleanup() {
    this.chapters = [];
    this.toc = [];
    this.metadata = null;
    this.paragraphTranslations.clear();
    if (this.containerEl) {
      this.containerEl.innerHTML = '';
    }
  }

  getToc() {
    return this.toc;
  }

  getChapter(chapterNum) {
    const idx = Math.max(0, Math.min(this.chapters.length - 1, (Number(chapterNum) || 1) - 1));
    return this.chapters[idx] || null;
  }

  getChapterText(chapterNum) {
    return this.getChapter(chapterNum)?.plainText || '';
  }

  async loadFromFile(file) {
    try {
      if (!file) return;
      const limits = getPdfUploadLimits();
      if (!file.size) {
        throw new AppError({
          category: ERROR_CATEGORIES.PDF_INVALID,
          code: 'EPUB_EMPTY',
          message: 'EPUB file is empty (0 bytes).',
          userMessage: 'This EPUB file is empty (0 bytes) and cannot be opened.',
          retryable: false
        });
      }
      if (file.size > limits.hardMaxBytes) {
        throw new AppError({
          category: ERROR_CATEGORIES.PDF_INVALID,
          code: 'EPUB_TOO_LARGE',
          message: `EPUB exceeds ${limits.hardMaxMb} MB limit.`,
          userMessage: `EPUB exceeds the ${limits.hardMaxMb} MB upload limit for this device.`,
          retryable: false
        });
      }
      const buffer = await file.arrayBuffer();
      await this.loadFromArrayBuffer(buffer, file.name);
    } catch (err) {
      const appErr = err instanceof AppError
        ? err
        : new AppError({
            category: ERROR_CATEGORIES.PDF_INVALID,
            code: 'EPUB_OPEN_FAILED',
            message: err?.message || 'Failed to open EPUB.',
            userMessage: 'Could not parse this EPUB archive. Please verify it is a valid DRM-free .epub file.',
            retryable: false
          });
      errorHandler.handle(appErr, { toast: true });
    }
  }

  async loadFromArrayBuffer(buffer, fileName = 'Book.epub') {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || 0);
    if (!hasZipMagicHeader(bytes)) {
      const err = new AppError({
        category: ERROR_CATEGORIES.PDF_INVALID,
        code: 'EPUB_INVALID_HEADER',
        message: 'Invalid EPUB/ZIP signature.',
        userMessage: 'This file is not a valid EPUB archive (missing ZIP signature).',
        retryable: false
      });
      errorHandler.handle(err, { toast: true });
      throw err;
    }

    const documentId = await computePdfSha256(bytes);

    audioPlayer.stop();
    ocrManager.cancel(true);
    pdfRenderer.cancelAllTasks();
    pdfRenderer.clearOverlays();
    this.cleanup();
    textExtractor.clear();
    stateManager.resetDocumentState();

    const zip = await JSZip.loadAsync(bytes);

    // Parse OPF package & metadata via epubjs + resilient XML fallback
    let epubInstance = null;
    let epubMeta = {};
    let epubNavToc = [];
    let epubSpineHrefs = [];

    try {
      const copyBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      epubInstance = ePub(copyBuf);
      await epubInstance.opened;
      epubMeta = (await epubInstance.loaded.metadata.catch(() => ({}))) || {};
      const nav = await epubInstance.loaded.navigation.catch(() => null);
      if (Array.isArray(nav?.toc)) {
        epubNavToc = nav.toc;
      }
      if (Array.isArray(epubInstance.spine?.spineItems)) {
        epubSpineHrefs = epubInstance.spine.spineItems.map((it) => ({
          href: it.href || it.canonical || '',
          idref: it.idref || ''
        }));
      }
    } catch {
      // Fallback to direct OPF inspection below if epubjs encounters non-standard OPF attributes
    }

    const containerXml = await zip.file('META-INF/container.xml')?.async('string');
    const opfPathMatch = containerXml?.match(/full-path=["']([^"']+)["']/i);
    const opfPath = opfPathMatch ? opfPathMatch[1] : 'OEBPS/content.opf';
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
    const opfXml = (await zip.file(opfPath)?.async('string')) || '';

    const titleFromOpf = decodeHtmlEntities(opfXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1] || '').trim();
    const authorFromOpf = decodeHtmlEntities(opfXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i)?.[1] || '').trim();

    const bookTitle = String(epubMeta.title || titleFromOpf || fileName.replace(/\.epub$/i, '')).trim();
    const bookAuthor = String(epubMeta.creator || authorFromOpf || '').trim();

    // Build manifest map id -> { href, mediaType, properties }
    const manifestMap = new Map();
    const itemTagRe = /<item\b([^>]+?)\/?>/gi;
    let m;
    while ((m = itemTagRe.exec(opfXml)) !== null) {
      const attrs = m[1];
      const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1] || '';
      const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1] || '';
      const mediaType = attrs.match(/\bmedia-type=["']([^"']+)["']/i)?.[1] || '';
      const properties = attrs.match(/\bproperties=["']([^"']+)["']/i)?.[1] || '';
      if (id && href) {
        manifestMap.set(id, { id, href, mediaType, properties });
      }
    }

    // Resolve cover thumbnail dataURL if present in manifest
    let coverDataUrl = null;
    try {
      const metaCoverId = opfXml.match(/<meta\b[^>]*name=["']cover["'][^>]*content=["']([^"']+)["']/i)?.[1];
      let coverItem = null;
      for (const item of manifestMap.values()) {
        if (
          /\bcover-image\b/i.test(item.properties) ||
          (metaCoverId && item.id === metaCoverId) ||
          (/image\//i.test(item.mediaType) && /cover/i.test(item.href))
        ) {
          coverItem = item;
          break;
        }
      }
      if (coverItem && /^image\/(jpeg|png|webp|gif)$/i.test(coverItem.mediaType)) {
        const coverZipPath = resolveRelativeZipPath(opfDir, coverItem.href);
        const coverFile = zip.file(coverZipPath) || zip.file(decodeURIComponent(coverZipPath));
        if (coverFile) {
          const b64 = await coverFile.async('base64');
          if (b64 && b64.length < 320_000) {
            coverDataUrl = `data:${coverItem.mediaType};base64,${b64}`;
          }
        }
      }
    } catch {
      // Optional cover thumbnail
    }

    // Resolve ordered spine XHTML files
    const spineEntries = [];
    if (epubSpineHrefs.length > 0) {
      for (const s of epubSpineHrefs) {
        const zipPath = s.href.startsWith(opfDir) && opfDir ? s.href : resolveRelativeZipPath(opfDir, s.href);
        spineEntries.push({ zipPath, href: s.href });
      }
    } else {
      const itemRefRe = /<itemref\b[^>]*idref=["']([^"']+)["'][^>]*\/?>/gi;
      let sm;
      while ((sm = itemRefRe.exec(opfXml)) !== null) {
        const item = manifestMap.get(sm[1]);
        if (item && /xhtml|html/i.test(item.mediaType)) {
          spineEntries.push({
            zipPath: resolveRelativeZipPath(opfDir, item.href),
            href: item.href
          });
        }
      }
    }

    // Map TOC labels by clean href
    const tocTitleByHref = new Map();
    const flattenNav = (items = [], depth = 0) => {
      const out = [];
      for (const it of items) {
        const cleanHref = String(it.href || '').split('#')[0].replace(/^\.\//, '');
        const label = sanitizeExtractedText(it.label || '');
        if (cleanHref && label && !tocTitleByHref.has(cleanHref)) {
          tocTitleByHref.set(cleanHref, label);
          const resolved = resolveRelativeZipPath(opfDir, cleanHref);
          tocTitleByHref.set(resolved, label);
        }
        out.push({ title: label || 'Section', href: cleanHref, depth });
        if (Array.isArray(it.subitems) && it.subitems.length > 0) {
          out.push(...flattenNav(it.subitems, depth + 1));
        }
      }
      return out;
    };
    const rawTocList = flattenNav(epubNavToc);

    // Extract readable chapters
    const chapters = [];
    const hrefToPageNum = new Map();

    for (let i = 0; i < spineEntries.length; i++) {
      const entry = spineEntries[i];
      const zf =
        zip.file(entry.zipPath) ||
        zip.file(decodeURIComponent(entry.zipPath)) ||
        zip.file(entry.href.replace(/^\/+/, ''));
      if (!zf) continue;
      const xhtml = await zf.async('string');
      const fallbackLabel =
        tocTitleByHref.get(entry.zipPath) ||
        tocTitleByHref.get(entry.href.split('#')[0]) ||
        `Chapter ${chapters.length + 1}`;
      const parsed = parseXhtmlToBlocks(xhtml, fallbackLabel);
      if (parsed.blocks.length === 0) continue;

      const pageNum = chapters.length + 1;
      chapters.push({
        pageNum,
        href: entry.href,
        zipPath: entry.zipPath,
        title: parsed.title,
        blocks: parsed.blocks,
        plainText: parsed.plainText
      });
      hrefToPageNum.set(entry.zipPath, pageNum);
      hrefToPageNum.set(entry.href.split('#')[0], pageNum);
    }

    if (chapters.length === 0) {
      throw new AppError({
        category: ERROR_CATEGORIES.PDF_INVALID,
        code: 'EPUB_NO_READABLE_CHAPTERS',
        message: 'No readable XHTML chapters found in EPUB.',
        userMessage: 'No readable chapters were found in this EPUB (it may be DRM-encrypted or image-only).',
        retryable: false
      });
    }

    // Build TOC mapped to chapter page numbers
    if (rawTocList.length > 0) {
      this.toc = rawTocList.map((item, idx) => {
        const resolved = resolveRelativeZipPath(opfDir, item.href);
        const pageNum =
          hrefToPageNum.get(item.href) ||
          hrefToPageNum.get(resolved) ||
          Math.min(chapters.length, idx + 1);
        return {
          title: item.title,
          pageNum,
          depth: item.depth
        };
      });
    } else {
      this.toc = chapters.map((ch) => ({
        title: ch.title,
        pageNum: ch.pageNum,
        depth: 0
      }));
    }

    this.chapters = chapters;
    this.metadata = { title: bookTitle, author: bookAuthor };

    // Populate textExtractor cache & language detection across chapters
    const sampleDetections = [];
    const perPage = {};
    for (const ch of chapters) {
      const detection = detectTextLanguage(ch.plainText.slice(0, 2400), { level: 'page' });
      perPage[ch.pageNum] = detection;
      if (sampleDetections.length < 5) {
        sampleDetections.push({ pageNum: ch.pageNum, detection });
      }
      textExtractor.pageTextCache.set(ch.pageNum, {
        pageNum: ch.pageNum,
        text: ch.plainText,
        isUsable: true,
        needsOcr: false,
        source: 'native',
        detection
      });
    }

    const summary = summarizeDocumentLanguages(sampleDetections);
    const state = stateManager.getState();
    state.activeFormat = 'EPUB';
    state.epubBook = epubInstance || { isEpub: true, documentId };
    state.pdfDoc = null;
    state.bookOutline = this.toc;
    state.pdfName = fileName;
    state.documentId = documentId;
    state.totalPages = chapters.length;
    state.ui.showingLibrary = false;
    state.detectedDocLanguage = {
      ...summary,
      perPage
    };

    const progressRec = await database.getReadingProgressRecord(documentId);
    state.currentPage = Math.max(1, Math.min(chapters.length, progressRec.pageNum || 1));
    if (progressRec.scale) {
      state.scale = Math.max(0.75, Math.min(2.2, progressRec.scale));
    }

    const existingMeta = await database.getPdfMetadata(documentId);
    await database.savePdfMetadata(documentId, {
      ...(existingMeta || {}),
      documentId,
      hashType: 'sha256',
      format: 'EPUB',
      fileName,
      title: existingMeta?.title || bookTitle,
      author: existingMeta?.author || bookAuthor,
      byteLength: bytes.byteLength,
      totalPages: chapters.length,
      coverDataUrl: coverDataUrl || existingMeta?.coverDataUrl || null,
      lastOpenedAt: Date.now()
    });

    if (bytes.byteLength <= MAX_CACHED_BOOK_BINARY_BYTES) {
      bookStore.saveBookBinary(documentId, bytes, { fileName, format: 'EPUB' }).catch(() => {});
    }

    const [glossary, bookmarks, highlights, notes] = await Promise.all([
      database.getGlossaryEntries(documentId),
      database.getBookmarks(documentId),
      database.getHighlights(documentId),
      database.getNotes(documentId)
    ]);
    state.glossaryEntries = glossary;
    state.bookmarks = bookmarks;
    state.highlights = highlights;
    state.notes = notes;

    this.renderChapter(state.currentPage);
    readingStats.startReadingSession(documentId);
    readingStats.recordPageVisit(documentId, state.currentPage, chapters.length);
    bookStore.hydrate().catch(() => {});

    eventBus.emit('epub:loaded', {
      fileName,
      title: bookTitle,
      author: bookAuthor,
      documentId,
      totalPages: chapters.length,
      currentPage: state.currentPage,
      scale: state.scale
    });
    eventBus.emit('language:updated', state.detectedDocLanguage);
    eventBus.emit('glossary:updated', glossary);
    eventBus.emit('page:changed', { pageNum: state.currentPage, totalPages: chapters.length });
    eventBus.emit('toast', `Opened EPUB "${bookTitle}" (${chapters.length} chapters)`);
  }

  renderChapter(chapterNum, { scrollTop = true } = {}) {
    if (!this.containerEl) return;
    const state = stateManager.getState();
    const ch = this.getChapter(chapterNum);
    if (!ch) return;

    const fontPx = Math.max(14, Math.min(28, Math.round(17 * ((state.scale || 1.25) / 1.25))));
    const alignClass = state.readingAlign === 'justify' ? 'text-justify' : 'text-left';

    const tocOptions = this.chapters
      .map(
        (c) =>
          `<option value="${c.pageNum}" ${c.pageNum === ch.pageNum ? 'selected' : ''}>${c.pageNum}. ${escapeHtml(c.title)}</option>`
      )
      .join('');

    const blocksHtml = ch.blocks
      .map((blk, idx) => {
        const key = `${ch.pageNum}:${idx}`;
        const savedBn = this.paragraphTranslations.get(key) || '';
        if (/^h[1-4]$/.test(blk.tag)) {
          const sizeCls =
            blk.tag === 'h1'
              ? 'text-xl sm:text-2xl font-bold mt-3 mb-4'
              : 'text-lg sm:text-xl font-semibold mt-4 mb-2.5';
          return `<${blk.tag} class="${sizeCls} epub-heading tracking-tight">${escapeHtml(blk.text)}</${blk.tag}>`;
        }

        const quoteStyle =
          blk.tag === 'blockquote'
            ? 'pl-4 border-l-2 border-emerald-500/50 italic opacity-90'
            : blk.tag === 'li'
              ? 'pl-4 relative before:content-["•"] before:absolute before:left-0 before:text-emerald-400'
              : '';

        return `
          <div class="epub-para-group group relative rounded-xl px-2.5 py-1.5 -mx-2.5 hover:bg-white/[0.03] transition" data-epub-block-idx="${idx}">
            <div class="flex items-start justify-between gap-2">
              <p class="epub-para font-reading leading-[1.85] ${alignClass} ${quoteStyle} flex-1 select-text" style="font-size: ${fontPx}px;">${escapeHtml(blk.text)}</p>
              <button type="button" data-epub-translate-idx="${idx}" title="Tap to translate this paragraph into Bangla" class="epub-para-translate-btn opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 shrink-0 mt-1 px-2 py-0.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[10px] font-bn font-semibold transition select-none">
                অনুবাদ
              </button>
            </div>
            <div data-epub-bn-box="${idx}" class="${savedBn ? '' : 'hidden '}mt-2 p-3 rounded-xl bg-emerald-500/[0.08] border border-emerald-500/25 space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">Bangla Paragraph Translation</span>
                <div class="flex items-center gap-1.5 select-none">
                  <button type="button" data-epub-listen-idx="${idx}" class="px-2 py-0.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[10px] font-semibold">🔊 Listen</button>
                  <button type="button" data-epub-close-bn="${idx}" class="px-1.5 py-0.5 rounded hover:bg-white/[0.08] text-zinc-400 text-xs">×</button>
                </div>
              </div>
              <p data-epub-bn-text="${idx}" class="font-bn-book text-[15px] sm:text-base text-emerald-100 leading-[1.85] select-text">${escapeHtml(savedBn)}</p>
            </div>
          </div>
        `;
      })
      .join('');

    this.containerEl.innerHTML = `
      <article class="epub-chapter-card bp-surface-panel bg-[#11161D] border border-white/10 rounded-2xl p-5 sm:p-9 shadow-2xl space-y-5 text-zinc-100">
        <header class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-4 border-b border-white/10 select-none">
          <div class="flex items-center gap-2 min-w-0">
            <span class="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono font-semibold text-emerald-300 shrink-0">EPUB • Ch ${ch.pageNum}/${this.chapters.length}</span>
            <span class="text-xs text-zinc-400 truncate">${escapeHtml(this.metadata?.title || state.pdfName)}</span>
          </div>
          <select id="epubChapterSelect" aria-label="Jump to EPUB chapter" class="bg-[#0B0F14] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 max-w-full sm:max-w-[260px] focus:outline-none focus:border-emerald-500">
            ${tocOptions}
          </select>
        </header>

        <div class="epub-chapter-body space-y-3">
          ${blocksHtml}
        </div>

        <footer class="pt-5 border-t border-white/10 flex items-center justify-between gap-3 select-none">
          <button type="button" data-epub-nav="prev" ${ch.pageNum <= 1 ? 'disabled' : ''} class="px-3.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] disabled:opacity-35 border border-white/10 text-xs font-semibold text-zinc-200 transition">
            ← Previous Chapter
          </button>
          <span class="text-[11px] font-mono text-zinc-400">${ch.pageNum} / ${this.chapters.length}</span>
          <button type="button" data-epub-nav="next" ${ch.pageNum >= this.chapters.length ? 'disabled' : ''} class="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-35 border border-emerald-500/35 text-xs font-semibold text-emerald-200 transition">
            Next Chapter →
          </button>
        </footer>
      </article>
    `;

    if (scrollTop && this.viewportEl) {
      this.viewportEl.scrollTop = 0;
    }
  }

  async translateParagraphInline(blockIdx) {
    const state = stateManager.getState();
    const ch = this.getChapter(state.currentPage);
    const blk = ch?.blocks?.[blockIdx];
    if (!ch || !blk?.text || !this.containerEl) return;

    const box = this.containerEl.querySelector(`[data-epub-bn-box="${blockIdx}"]`);
    const textEl = this.containerEl.querySelector(`[data-epub-bn-text="${blockIdx}"]`);
    if (!box || !textEl) return;

    const key = `${ch.pageNum}:${blockIdx}`;
    box.classList.remove('hidden');

    if (this.paragraphTranslations.has(key)) {
      textEl.textContent = this.paragraphTranslations.get(key);
      return;
    }

    textEl.textContent = 'অনুবাদ হচ্ছে...';
    const targetLang = canonicalizeLanguageTag(state.targetLanguage || 'bn');
    let translated = '';

    try {
      const ctx = buildTranslationContext({
        selectedText: blk.text,
        pageText: ch.plainText,
        explicitContextSentence: blk.text,
        sourceLanguage: state.sourceLanguage === 'auto' ? 'en' : state.sourceLanguage,
        targetLanguage: targetLang,
        glossaryMatches: state.glossaryEntries || [],
        documentTitle: this.metadata?.title || state.pdfName
      });
      const res = await translationService.translatePassageWithAi({
        text: blk.text,
        sourceLanguage: state.sourceLanguage || 'auto',
        targetLanguage: targetLang,
        profile: state.translationProfile,
        literaryStyle: state.literaryStyle,
        contextInfo: ctx
      });
      translated = res?.translatedText || '';
    } catch {
      // Fallback to instant cloud translation
    }

    if (!translated) {
      translated =
        (await fetchFreeCloudTranslation(blk.text, state.sourceLanguage || 'auto', targetLang)) ||
        'অনুবাদ এই মুহূর্তে অফলাইনে উপলব্ধ নয়।';
    }

    this.paragraphTranslations.set(key, translated);
    textEl.textContent = translated;
  }

  _attachContainerInteractions() {
    this.containerEl.addEventListener('change', (e) => {
      if (e.target?.id === 'epubChapterSelect') {
        const target = parseInt(e.target.value, 10) || 1;
        eventBus.emit('epub:requestChapter', target);
      }
    });

    this.containerEl.addEventListener('click', (e) => {
      const translateBtn = e.target.closest('[data-epub-translate-idx]');
      if (translateBtn) {
        e.stopPropagation();
        const idx = parseInt(translateBtn.dataset.epubTranslateIdx, 10);
        if (Number.isInteger(idx)) this.translateParagraphInline(idx);
        return;
      }

      const listenBtn = e.target.closest('[data-epub-listen-idx]');
      if (listenBtn) {
        e.stopPropagation();
        const idx = parseInt(listenBtn.dataset.epubListenIdx, 10);
        const state = stateManager.getState();
        const text = this.paragraphTranslations.get(`${state.currentPage}:${idx}`);
        if (text) {
          audioPlayer.speak(text, state.targetLanguage || 'bn', { id: `epub-para-${idx}` });
        }
        return;
      }

      const closeBtn = e.target.closest('[data-epub-close-bn]');
      if (closeBtn) {
        e.stopPropagation();
        const idx = parseInt(closeBtn.dataset.epubCloseBn, 10);
        this.containerEl.querySelector(`[data-epub-bn-box="${idx}"]`)?.classList.add('hidden');
        return;
      }

      const navBtn = e.target.closest('[data-epub-nav]');
      if (navBtn) {
        const state = stateManager.getState();
        const delta = navBtn.dataset.epubNav === 'next' ? 1 : -1;
        eventBus.emit('epub:requestChapter', state.currentPage + delta);
      }
    });

    // Support phrase drag selection & 1-tap word lookup inside EPUB paragraphs
    this.containerEl.addEventListener('mouseup', (e) => {
      if (e.target.closest('button, select')) return;
      const state = stateManager.getState();
      if (state.activeFormat !== 'EPUB') return;

      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) {
        const selected = sanitizeExtractedText(sel.toString());
        if (selected.length >= 2) {
          const paraEl = e.target.closest('.epub-para');
          const contextSentence = sanitizeExtractedText(paraEl?.textContent || selected).slice(0, 380);
          const rect = sel.rangeCount > 0 ? sel.getRangeAt(0).getBoundingClientRect() : null;
          translationManager.lookup(selected, { contextSentence, rect });
          return;
        }
      }

      // 1-Tap word lookup in EPUB when Tap mode is ON
      if (state.tapWordMode && e.target.closest('.epub-para')) {
        const hit = this._extractWordAtClientPoint(e.clientX, e.clientY);
        if (hit) {
          translationManager.lookup(hit.word, { contextSentence: hit.contextSentence, rect: hit.rect });
        }
      }
    });
  }

  _extractWordAtClientPoint(clientX, clientY) {
    let node = null;
    let offset = 0;
    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(clientX, clientY);
      node = pos?.offsetNode;
      offset = pos?.offset ?? 0;
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(clientX, clientY);
      node = r?.startContainer;
      offset = r?.startOffset ?? 0;
    }
    if (!node || node.nodeType !== 3) return null;
    const text = node.textContent || '';
    const isWordCh = (ch) => /[\p{L}\p{N}'’-]/u.test(ch);
    let idx = offset;
    if (!isWordCh(text[idx] || '') && idx > 0 && isWordCh(text[idx - 1] || '')) idx -= 1;
    if (!isWordCh(text[idx] || '')) return null;
    let start = idx;
    let end = idx + 1;
    while (start > 0 && isWordCh(text[start - 1])) start--;
    while (end < text.length && isWordCh(text[end])) end++;
    const word = text.slice(start, end).replace(/^['’-]+|['’-]+$/g, '');
    if (word.length < 2) return null;

    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    const rect = range.getBoundingClientRect();
    const paraText = sanitizeExtractedText(node.parentElement?.closest('.epub-para')?.textContent || text);
    return { word, contextSentence: paraText.slice(0, 360), rect };
  }
}

export const epubReader = new EpubReader();
