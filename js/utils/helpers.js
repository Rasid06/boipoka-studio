/**
 * BoiPoka Studio v13 — Pure Helper Functions
 */

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeModelId(id) {
  return String(id || '').trim().replace(/^models\//i, '');
}

/**
 * Deterministic fast FNV-1a 64-bit-like hex hash for cache keys & document IDs.
 * Works identically in browser and Node without async WebCrypto overhead.
 */
export function hashString(input) {
  const str = String(input || '');
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function normalizeWordToken(text) {
  return String(text || '')
    .trim()
    .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/^[^\p{L}\p{M}]+|[^\p{L}\p{M}]+$/gu, '');
}

export function isSingleWordSelection(text) {
  const rawTrimmed = String(text || '').trim();
  const cleaned = normalizeWordToken(rawTrimmed);
  if (!cleaned || !rawTrimmed || /\s/.test(rawTrimmed)) return false;
  if (/--|\u2013|\u2014/.test(rawTrimmed)) return false;
  // Matches a single word token in any Unicode script (excluding CJK multi-char phrases > 3 chars)
  if (/[\u4E00-\u9FFF\u3040-\u30FF]/.test(cleaned)) {
    return cleaned.length <= 3;
  }
  return /^[\p{L}\p{M}]+(?:['-][\p{L}\p{M}]+)*$/u.test(cleaned);
}

export function safeStorageGet(key) {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeStorageSet(key, val) {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(key, val);
    return true;
  } catch {
    return false;
  }
}

export function safeStorageRemove(key) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export function copyTextToClipboard(text) {
  if (!text || typeof document === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(() => {});
    return true;
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
