/**
 * BoiPoka Studio v7 — Runtime Configuration & Adaptive Device Profiling
 */

import { LANGUAGE_CODES, TRANSLATION_PROFILES } from './constants.js';

export const DEFAULT_USER_SETTINGS = {
  sourceLanguage: LANGUAGE_CODES.AUTO,
  sourceVariant: '',
  targetLanguage: LANGUAGE_CODES.BN,
  targetVariant: '',
  ocrLanguage: 'auto',
  translationProfile: TRANSLATION_PROFILES.LITERARY,
  translationMode: 'book-ai', // 'book-ai' | 'basic'
  literaryStyle: 'literary',  // 'literary' | 'accessible' | 'academic'
  thinkingSpeed: 'fast',      // 'fast' | 'balanced' | 'deep'
  enableAsyncQc: true,
  model: 'gemini-3.5-flash-lite',
  customModel: '',
  theme: 'light',
  bnFontSize: 16,
  bnVoicePref: 'auto',
  bnSpeed: 1.0,
  bnAutoPlay: false,
  backendBaseUrl: '/api'
};

/**
 * Detect basic device capabilities safely with browser fallbacks.
 * @returns {Object} Adaptive rendering and worker tuning profile
 */
export function detectDeviceCapabilities() {
  const hasWindow = typeof window !== 'undefined';
  const hasNav = typeof navigator !== 'undefined';

  const cores = Math.max(1, Number(hasNav ? navigator.hardwareConcurrency : 4) || 4);
  const memoryGb = Number(hasNav ? navigator.deviceMemory : 4) || 4;
  const reducedMotion = Boolean(
    hasWindow &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const isTouch = hasWindow && (('ontouchstart' in window) || (hasNav && navigator.maxTouchPoints > 0));
  const width = hasWindow ? window.innerWidth : 1280;
  const isMobile = width < 768 || Boolean(isTouch);
  const nativeDpr = Math.max(1, (hasWindow ? window.devicePixelRatio : 1) || 1);

  let tier = 'high';
  if (cores <= 2 || memoryGb <= 2) {
    tier = 'low';
  } else if (cores <= 4 || memoryGb <= 4 || isMobile) {
    tier = 'mid';
  }

  return {
    tier,
    cores,
    memoryGb,
    reducedMotion,
    isTouch: Boolean(isTouch),
    isMobile,
    screenWidth: width,
    maxConcurrentRenders: tier === 'low' ? 1 : 2,
    canvasWindowRadius: tier === 'low' ? 2 : tier === 'mid' ? 4 : 5,
    maxDpr: Math.min(nativeDpr, tier === 'low' ? 1.25 : tier === 'mid' ? 1.5 : 1.75),
    ocrScale: tier === 'low' ? 1.35 : tier === 'mid' ? 1.65 : 2.0,
    ocrBatchSize: tier === 'low' ? 1 : 2,
    rootMarginPx: tier === 'low' ? 260 : 450
  };
}

export function applyDeviceProfileClasses(profile) {
  if (typeof document === 'undefined') return;
  if (profile.tier === 'low') {
    document.documentElement.classList.add('low-end-device');
  }
  if (profile.reducedMotion) {
    document.documentElement.classList.add('reduced-motion');
  }
}
