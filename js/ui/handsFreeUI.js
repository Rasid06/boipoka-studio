/**
 * BoiPoka Studio v13 — Read-Along Mini Player Strip & Full-Screen #000000 AMOLED Hands-Free Overlay
 * Extra-large >= 56px touch targets + 22px+ active Bangla sentence display for bedtime / eyes-free listening.
 */

import { audiobookController } from '../audio/audiobookController.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { settingsManager } from '../storage/settingsManager.js';

const SPEED_STEPS = [0.85, 0.94, 1.0, 1.15, 1.25];

export class HandsFreeUI {
  constructor() {
    this.overlayOpen = false;
  }

  init() {
    this.els = {
      quickAudiobookBtn: document.getElementById('quickStartAudiobookBtn'),

      // Read-Along Mini Player Strip
      miniStrip: document.getElementById('audiobookMiniStrip'),
      miniSentence: document.getElementById('abMiniSentenceText'),
      miniChunkBadge: document.getElementById('abMiniChunkBadge'),
      miniPrevBtn: document.getElementById('abMiniPrevBtn'),
      miniPlayPauseBtn: document.getElementById('abMiniPlayPauseBtn'),
      miniNextBtn: document.getElementById('abMiniNextBtn'),
      miniSleepBtn: document.getElementById('abMiniSleepBtn'),
      miniHandsFreeBtn: document.getElementById('openHandsFreeBtn'),
      miniStopBtn: document.getElementById('abMiniStopBtn'),

      // Full-Screen #000000 AMOLED Hands-Free Overlay
      overlay: document.getElementById('handsFreeOverlay'),
      hfBookTitle: document.getElementById('hfBookTitle'),
      hfPageBadge: document.getElementById('hfPageBadge'),
      hfActiveSentence: document.getElementById('hfActiveSentence'),
      hfProgressText: document.getElementById('hfProgressText'),
      hfPrevBtn: document.getElementById('hfPrevSentenceBtn'),
      hfPlayPauseBtn: document.getElementById('hfPlayPauseBtn'),
      hfNextBtn: document.getElementById('hfNextSentenceBtn'),
      hfSleepBtn: document.getElementById('hfSleepTimerBtn'),
      hfSpeedBtn: document.getElementById('hfSpeedBtn'),
      hfAutoNextBtn: document.getElementById('hfAutoNextBtn'),
      hfStopBtn: document.getElementById('hfStopAudiobookBtn'),
      hfCloseBtn: document.getElementById('closeHandsFreeBtn')
    };

    this._bindEvents();
    this.render(audiobookController.getSnapshot());
  }

  _bindEvents() {
    this.els.quickAudiobookBtn?.addEventListener('click', () => {
      const snap = audiobookController.getSnapshot();
      if (snap.isActive) {
        audiobookController.togglePlayPause();
      } else {
        audiobookController.startPage(stateManager.getState().currentPage || 1);
      }
    });

    // Mini Player Strip Controls
    this.els.miniPrevBtn?.addEventListener('click', () => audiobookController.skipPrevSentence());
    this.els.miniPlayPauseBtn?.addEventListener('click', () => audiobookController.togglePlayPause());
    this.els.miniNextBtn?.addEventListener('click', () => audiobookController.skipNextSentence());
    this.els.miniSleepBtn?.addEventListener('click', () => audiobookController.cycleSleepTimer());
    this.els.miniHandsFreeBtn?.addEventListener('click', () => this.openOverlay());
    this.els.miniStopBtn?.addEventListener('click', () => audiobookController.stop());

    // Full-Screen AMOLED Hands-Free Overlay Controls
    this.els.hfCloseBtn?.addEventListener('click', () => this.closeOverlay());
    this.els.hfPrevBtn?.addEventListener('click', () => audiobookController.skipPrevSentence());
    this.els.hfPlayPauseBtn?.addEventListener('click', () => audiobookController.togglePlayPause());
    this.els.hfNextBtn?.addEventListener('click', () => audiobookController.skipNextSentence());
    this.els.hfSleepBtn?.addEventListener('click', () => audiobookController.cycleSleepTimer());

    this.els.hfSpeedBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      const cur = Number(state.bnSpeed) || 0.94;
      const idx = SPEED_STEPS.findIndex((s) => Math.abs(s - cur) < 0.02);
      const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
      state.bnSpeed = next;
      settingsManager.save(state);
      this.render(audiobookController.getSnapshot());
      eventBus.emit('toast', `Audiobook speed: ${next}x`);
    });

    this.els.hfAutoNextBtn?.addEventListener('click', () => {
      const state = stateManager.getState();
      state.autoNextPageAudio = !state.autoNextPageAudio;
      settingsManager.save(state);
      this.render(audiobookController.getSnapshot());
      eventBus.emit('toast', state.autoNextPageAudio ? 'Auto-Next Page ON' : 'Auto-Next Page OFF');
    });

    this.els.hfStopBtn?.addEventListener('click', () => {
      audiobookController.stop();
      this.closeOverlay();
    });

    eventBus.on('audiobook:stateChanged', (snap) => this.render(snap));
    eventBus.on('audiobook:sentenceActive', () => this.render(audiobookController.getSnapshot()));
    eventBus.on('audiobook:sleepTimerUpdated', (snap) => this.render(snap));
  }

  openOverlay() {
    const state = stateManager.getState();
    this.overlayOpen = true;
    this.els.overlay?.classList.remove('hidden');
    this.els.overlay?.classList.add('flex');
    if (!audiobookController.isActive && (state.pdfDoc || state.activeFormat === 'EPUB')) {
      audiobookController.startPage(state.currentPage || 1);
    } else {
      this.render(audiobookController.getSnapshot());
    }
  }

  closeOverlay() {
    this.overlayOpen = false;
    this.els.overlay?.classList.add('hidden');
    this.els.overlay?.classList.remove('flex');
  }

  render(snap) {
    const state = stateManager.getState();
    const showMini = Boolean(snap?.isActive && !state.ui.showingLibrary && !state.ui.zenMode);
    this.els.miniStrip?.classList.toggle('hidden', !showMini);
    this.els.miniStrip?.classList.toggle('flex', showMini);

    const total = snap?.sentences?.length || 0;
    const curNum = total > 0 ? Math.min(total, (snap.sentenceIndex || 0) + 1) : 0;
    const sentenceDisplay = snap?.isLoading
      ? 'বাংলা অডিওবুক অনুবাদ স্ট্রিম হচ্ছে...'
      : snap?.activeSentence || 'প্রস্তুত...';

    if (this.els.miniSentence) this.els.miniSentence.textContent = sentenceDisplay;
    if (this.els.miniChunkBadge) this.els.miniChunkBadge.textContent = total > 0 ? `${curNum}/${total}` : '•••';
    if (this.els.miniPlayPauseBtn) {
      this.els.miniPlayPauseBtn.textContent = snap?.isPaused ? '▶ Play' : '⏸ Pause';
    }
    if (this.els.miniSleepBtn) {
      this.els.miniSleepBtn.textContent = snap?.sleepLabel || 'Sleep: Off';
    }

    // Update AMOLED Full-Screen Overlay
    if (this.els.hfBookTitle) {
      this.els.hfBookTitle.textContent = state.pdfName || 'BoiPoka Studio v13 Audiobook';
    }
    if (this.els.hfPageBadge) {
      this.els.hfPageBadge.textContent = `Page ${snap?.pageNum || state.currentPage || 1} of ${state.totalPages || 1}`;
    }
    if (this.els.hfActiveSentence) {
      this.els.hfActiveSentence.textContent = sentenceDisplay;
    }
    if (this.els.hfProgressText) {
      this.els.hfProgressText.textContent =
        total > 0 ? `Sentence ${curNum} of ${total}` : snap?.isLoading ? 'Streaming sentence 1...' : 'Stopped';
    }
    if (this.els.hfPlayPauseBtn) {
      this.els.hfPlayPauseBtn.textContent = !snap?.isActive
        ? '▶ Start'
        : snap.isPaused
          ? '▶ Resume'
          : '⏸ Pause';
    }
    if (this.els.hfSleepBtn) {
      this.els.hfSleepBtn.textContent = `🌙 ${snap?.sleepLabel || 'Sleep: Off'}`;
    }
    if (this.els.hfSpeedBtn) {
      this.els.hfSpeedBtn.textContent = `⚡ ${Number(state.bnSpeed || 0.94)}x`;
    }
    if (this.els.hfAutoNextBtn) {
      this.els.hfAutoNextBtn.textContent = state.autoNextPageAudio ? '⏭ Auto-Next: ON' : '⏭ Auto-Next: OFF';
      this.els.hfAutoNextBtn.classList.toggle('border-emerald-400/60', Boolean(state.autoNextPageAudio));
      this.els.hfAutoNextBtn.classList.toggle('text-emerald-300', Boolean(state.autoNextPageAudio));
    }
  }
}

export const handsFreeUI = new HandsFreeUI();
