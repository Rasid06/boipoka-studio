/**
 * BoiPoka Studio v13 — Lightweight OCR Image Preprocessor
 * Performs fast luminance grayscale, contrast enhancement, and optional Otsu binarization
 * only when the scanned image exhibits low contrast or uneven shading.
 */

export function analyzeCanvasContrast(imageData) {
  const data = imageData.data;
  const step = Math.max(4, Math.floor(data.length / 4 / 2000) * 4);
  let minL = 255;
  let maxL = 0;
  let sum = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += step) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < minL) minL = lum;
    if (lum > maxL) maxL = lum;
    sum += lum;
    count += 1;
  }

  const mean = count ? sum / count : 128;
  const range = maxL - minL;
  return {
    minL,
    maxL,
    mean,
    range,
    needsEnhancement: range < 150 || mean < 110 || mean > 235
  };
}

export function computeOtsuThreshold(grayBuffer) {
  const hist = new Int32Array(256);
  for (let i = 0; i < grayBuffer.length; i++) {
    hist[grayBuffer[i]] += 1;
  }
  const total = grayBuffer.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let maxVar = 0;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;

    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Preprocess an HTMLCanvasElement in-place when beneficial.
 * Skips expensive pixel passes on clean crisp pages or when disabled on low-end devices.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{ force?: boolean, binarize?: boolean, skipOnClean?: boolean }} [options]
 */
export function preprocessCanvasForOcr(canvas, options = {}) {
  const { force = false, binarize = false, skipOnClean = true } = options;
  if (!canvas || typeof document === 'undefined') return { preprocessed: false };

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width === 0 || canvas.height === 0) return { preprocessed: false };

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const stats = analyzeCanvasContrast(imageData);

  if (!force && skipOnClean && !stats.needsEnhancement) {
    return { preprocessed: false, reason: 'already-high-contrast', stats };
  }

  const data = imageData.data;
  const pixelCount = canvas.width * canvas.height;
  const gray = new Uint8ClampedArray(pixelCount);

  const minL = stats.minL;
  const scale = stats.range > 10 ? 255 / stats.range : 1;

  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const stretched = Math.max(0, Math.min(255, (lum - minL) * scale));
    gray[p] = stretched;
  }

  if (binarize) {
    const threshold = computeOtsuThreshold(gray);
    for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
      const val = gray[p] >= threshold ? 255 : 0;
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
    }
  } else {
    for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
      const val = gray[p];
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
    }
  }

  ctx.putImageData(imageData, 0, 0);
  return { preprocessed: true, binarize, stats };
}
