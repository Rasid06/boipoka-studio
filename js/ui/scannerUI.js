/**
 * BoiPoka Studio v13 — Printed Book & Study Note Camera / Photo Scanner (বই স্ক্যানার)
 * Supports Live Camera (getUserMedia + environment capture input), Image Upload, & Clipboard Paste.
 * Resizes/compresses client-side (<= 1280px JPEG 0.82) -> Gemini Vision (/api/ai/vision)
 * with offline Tesseract OCR + dictionary fallback when backend GEMINI_API_KEY is unconfigured.
 */

import { aiProvider } from '../api/aiProvider.js';
import { LANGUAGE_CODES } from '../config/constants.js';
import { canonicalizeLanguageTag } from '../config/languageRegistry.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { getLanguageDisplayName } from '../language/languageConfig.js';
import { detectTextLanguage } from '../language/languageDetector.js';
import { sanitizeExtractedText } from '../pdf/textExtractor.js';
import { fetchFreeCloudTranslation, lookupOfflineDictionary } from '../translation/translationService.js';
import { audioPlayer } from '../utils/audioPlayer.js';
import { copyTextToClipboard, escapeHtml } from '../utils/helpers.js';

export async function compressImageBlobToJpeg(fileOrBlob, maxDim = 1280, quality = 0.82) {
  const objectUrl = URL.createObjectURL(fileOrBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode selected image.'));
      el.src = objectUrl;
    });

    let width = img.naturalWidth || img.width || 800;
    let height = img.naturalHeight || img.height || 600;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/i, '');
    return { dataUrl, base64, mimeType: 'image/jpeg', width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export class ScannerUI {
  constructor() {
    this.isOpen = false;
    this.mediaStream = null;
    this.lastResult = null;
    this.busy = false;
    this.callbacks = {};
  }

  init(callbacks = {}) {
    this.callbacks = callbacks;
    this.els = {
      modal: document.getElementById('bookScannerModal'),
      closeBtn: document.getElementById('closeScannerModalBtn'),
      startLiveCamBtn: document.getElementById('scannerLiveCamBtn'),
      cameraFileInput: document.getElementById('scannerCameraFileInput'),
      uploadFileInput: document.getElementById('scannerUploadFileInput'),
      liveCameraBox: document.getElementById('scannerLiveCameraBox'),
      videoPreview: document.getElementById('scannerVideoPreview'),
      captureFrameBtn: document.getElementById('scannerCaptureFrameBtn'),
      stopCamBtn: document.getElementById('scannerStopCamBtn'),
      previewBox: document.getElementById('scannerImagePreviewBox'),
      previewImg: document.getElementById('scannerPreviewImg'),
      loadingBox: document.getElementById('scannerLoadingBox'),
      resultBox: document.getElementById('scannerResultBox'),
      detectedLangBadge: document.getElementById('scannerDetectedLangBadge'),
      extractedTextEl: document.getElementById('scannerExtractedText'),
      translationTextEl: document.getElementById('scannerTranslationText'),
      notesWrapper: document.getElementById('scannerNotesWrapper'),
      notesTextEl: document.getElementById('scannerNotesText'),
      vocabWrapper: document.getElementById('scannerVocabWrapper'),
      vocabListEl: document.getElementById('scannerVocabList'),
      listenBnBtn: document.getElementById('scannerListenBnBtn'),
      copyTranslationBtn: document.getElementById('scannerCopyTranslationBtn'),
      scanAnotherBtn: document.getElementById('scannerScanAnotherBtn'),
      menuScannerBtn: document.getElementById('menuScannerBtn')
    };

    this._bindEvents();
  }

  _bindEvents() {
    eventBus.on('ui:openScanner', () => this.open());
    this.els.menuScannerBtn?.addEventListener('click', () => this.open());
    this.els.closeBtn?.addEventListener('click', () => this.close());

    const onFilePicked = async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) await this.processImageBlob(file);
    };
    this.els.cameraFileInput?.addEventListener('change', onFilePicked);
    this.els.uploadFileInput?.addEventListener('change', onFilePicked);

    this.els.startLiveCamBtn?.addEventListener('click', () => this.startLiveCamera());
    this.els.stopCamBtn?.addEventListener('click', () => this.stopLiveCamera());
    this.els.captureFrameBtn?.addEventListener('click', () => this.captureVideoFrame());

    this.els.listenBnBtn?.addEventListener('click', () => {
      if (!this.lastResult?.translation) return;
      const state = stateManager.getState();
      audioPlayer.speak(this.lastResult.translation, state.targetLanguage || LANGUAGE_CODES.BN, {
        id: 'scanner-bn'
      });
    });

    this.els.copyTranslationBtn?.addEventListener('click', () => {
      if (!this.lastResult?.translation) return;
      copyTextToClipboard(this.lastResult.translation);
      eventBus.emit('toast', 'Copied scanned translation');
    });

    this.els.scanAnotherBtn?.addEventListener('click', () => this.resetScannerView());

    this.els.vocabListEl?.addEventListener('click', (e) => {
      const saveBtn = e.target.closest('[data-scanner-save-idx]');
      if (!saveBtn || !this.lastResult?.vocabulary) return;
      const idx = parseInt(saveBtn.dataset.scannerSaveIdx, 10);
      const item = this.lastResult.vocabulary[idx];
      if (!item) return;
      this.callbacks.onSaveWord?.({
        english: item.word,
        bangla: item.meaning,
        pos: item.pos || 'word',
        sourceLanguage: 'en',
        targetLanguage: stateManager.getState().targetLanguage || 'bn',
        contextSentence: 'Scanned via BoiPoka Printed Book Scanner'
      });
      saveBtn.textContent = '✓ Saved';
      saveBtn.classList.add('text-amber-300');
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('paste', (e) => {
        if (!this.isOpen || this.busy) return;
        const items = Array.from(e.clipboardData?.items || []);
        const imgItem = items.find((it) => it.type.startsWith('image/'));
        const blob = imgItem?.getAsFile?.();
        if (blob) {
          e.preventDefault();
          this.processImageBlob(blob);
        }
      });
    }
  }

  open() {
    this.isOpen = true;
    this.els.modal?.classList.remove('hidden');
  }

  close() {
    this.isOpen = false;
    this.stopLiveCamera();
    this.els.modal?.classList.add('hidden');
  }

  resetScannerView() {
    this.lastResult = null;
    this.stopLiveCamera();
    this.els.previewBox?.classList.add('hidden');
    this.els.loadingBox?.classList.add('hidden');
    this.els.resultBox?.classList.add('hidden');
  }

  async startLiveCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      // Fallback to native file input with environment capture
      this.els.cameraFileInput?.click();
      return;
    }
    try {
      this.stopLiveCamera();
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
        audio: false
      });
      if (this.els.videoPreview) {
        this.els.videoPreview.srcObject = this.mediaStream;
        await this.els.videoPreview.play().catch(() => {});
      }
      this.els.liveCameraBox?.classList.remove('hidden');
    } catch {
      eventBus.emit('toast', 'Camera permission unavailable — opening photo capture picker instead');
      this.els.cameraFileInput?.click();
    }
  }

  stopLiveCamera() {
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.els.videoPreview) {
      this.els.videoPreview.srcObject = null;
    }
    this.els.liveCameraBox?.classList.add('hidden');
  }

  async captureVideoFrame() {
    const video = this.els.videoPreview;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    const maxDim = 1280;
    let w = video.videoWidth;
    let h = video.videoHeight;
    if (w > maxDim || h > maxDim) {
      const r = Math.min(maxDim / w, maxDim / h);
      w = Math.round(w * r);
      h = Math.round(h * r);
    }
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(video, 0, 0, w, h);
    this.stopLiveCamera();
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    if (blob) await this.processImageBlob(blob);
  }

  async processImageBlob(blob) {
    if (this.busy) return;
    this.busy = true;
    this.stopLiveCamera();
    this.els.resultBox?.classList.add('hidden');
    this.els.loadingBox?.classList.remove('hidden');

    try {
      const compressed = await compressImageBlobToJpeg(blob, 1280, 0.82);
      if (this.els.previewImg && this.els.previewBox) {
        this.els.previewImg.src = compressed.dataUrl;
        this.els.previewBox.classList.remove('hidden');
      }

      const state = stateManager.getState();
      const targetLang = canonicalizeLanguageTag(state.targetLanguage || 'bn');
      const targetLangName = getLanguageDisplayName(targetLang, true);

      let scanData = null;
      try {
        const visionRes = await aiProvider.analyzeBookImage({
          imageBase64: compressed.base64,
          mimeType: compressed.mimeType,
          targetLanguage: targetLang,
          targetLanguageName: targetLangName
        });
        scanData = visionRes?.data || null;
      } catch {
        scanData = await this._runLocalOcrFallback(compressed.dataUrl, targetLang);
      }

      if (!scanData || (!scanData.extractedText && !scanData.translation)) {
        throw new Error('Could not extract readable text from this image. Try a clearer, well-lit photo.');
      }

      this.lastResult = {
        detectedLanguage: scanData.detectedLanguage || 'Auto-Detected',
        extractedText: sanitizeExtractedText(scanData.extractedText || ''),
        translation: String(scanData.translation || '').trim(),
        notes: String(scanData.notes || '').trim(),
        vocabulary: Array.isArray(scanData.vocabulary) ? scanData.vocabulary : []
      };
      this._renderResult(this.lastResult);
    } catch (err) {
      eventBus.emit('toast', {
        message: err?.userMessage || err?.message || 'Book scan failed. Please try a clearer image.',
        type: 'error'
      });
    } finally {
      this.busy = false;
      this.els.loadingBox?.classList.add('hidden');
    }
  }

  async _runLocalOcrFallback(dataUrl, targetLang) {
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker('eng', 1, {
      workerPath: '/vendor/tesseract/worker.min.js',
      corePath: '/vendor/tesseract'
    });
    try {
      const ret = await worker.recognize(dataUrl);
      const extractedText = sanitizeExtractedText(ret?.data?.text || '');
      if (!extractedText) return null;
      const det = detectTextLanguage(extractedText, { level: 'page' });
      const translation =
        (await fetchFreeCloudTranslation(extractedText.slice(0, 1400), det.language || 'auto', targetLang)) ||
        extractedText;
      const tokens = Array.from(new Set(extractedText.match(/\b[A-Za-z]{5,}\b/g) || []));
      const vocabulary = [];
      for (const tok of tokens) {
        const hit = lookupOfflineDictionary(tok.toLowerCase(), 'en', targetLang);
        if (hit?.translated) {
          vocabulary.push({ word: tok, pos: hit.pos || 'word', meaning: hit.translated });
        }
        if (vocabulary.length >= 5) break;
      }
      return {
        detectedLanguage: getLanguageDisplayName(det.language || 'en'),
        extractedText,
        translation,
        notes: 'স্থানীয় OCR ও অফলাইন ডিকশনারির মাধ্যমে স্ক্যান সম্পন্ন হয়েছে।',
        vocabulary
      };
    } finally {
      await worker.terminate().catch(() => {});
    }
  }

  _renderResult(res) {
    this.els.resultBox?.classList.remove('hidden');
    if (this.els.detectedLangBadge) {
      this.els.detectedLangBadge.textContent = `Detected: ${res.detectedLanguage}`;
    }
    if (this.els.extractedTextEl) {
      this.els.extractedTextEl.textContent = res.extractedText || '(No raw text extracted)';
    }
    if (this.els.translationTextEl) {
      this.els.translationTextEl.textContent = res.translation || '';
    }
    if (this.els.notesWrapper && this.els.notesTextEl) {
      this.els.notesTextEl.textContent = res.notes || '';
      this.els.notesWrapper.classList.toggle('hidden', !res.notes);
    }
    if (this.els.vocabWrapper && this.els.vocabListEl) {
      const list = res.vocabulary || [];
      this.els.vocabWrapper.classList.toggle('hidden', list.length === 0);
      this.els.vocabListEl.innerHTML = list
        .map(
          (v, idx) => `
            <div class="p-2.5 rounded-xl bg-[#0B0F14] border border-white/10 flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="text-xs font-bold text-white">${escapeHtml(v.word)}</span>
                  ${v.pos ? `<span class="text-[10px] text-zinc-400">(${escapeHtml(v.pos)})</span>` : ''}
                </div>
                <p class="font-bn text-xs text-emerald-300">${escapeHtml(v.meaning)}</p>
              </div>
              <button type="button" data-scanner-save-idx="${idx}" class="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-medium text-zinc-200 shrink-0 transition">+ Wordbook</button>
            </div>
          `
        )
        .join('');
    }
  }
}

export const scannerUI = new ScannerUI();
