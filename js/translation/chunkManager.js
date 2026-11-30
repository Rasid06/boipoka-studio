/**
 * BoiPoka Studio v7 — Controlled Context-Aware Text Chunking
 */

export function splitIntoSentences(text) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  return cleaned.split(/(?<=[।.!?؟。！？])\s*/).filter(Boolean);
}

/**
 * Split a passage into bounded chunks while preserving sentence boundaries.
 * @param {string} text
 * @param {number} maxChars
 * @returns {string[]}
 */
export function chunkTextBySentences(text, maxChars = 480) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const sentences = splitIntoSentences(cleaned);
  if (sentences.length <= 1) {
    // Hard split on spaces if a single long sentence lacks punctuation
    const words = cleaned.split(/\s+/);
    const out = [];
    let buf = '';
    for (const w of words) {
      if (`${buf} ${w}`.trim().length > maxChars && buf) {
        out.push(buf.trim());
        buf = w;
      } else {
        buf = buf ? `${buf} ${w}` : w;
      }
    }
    if (buf) out.push(buf.trim());
    return out;
  }

  const chunks = [];
  let current = '';
  for (const s of sentences) {
    if (`${current} ${s}`.trim().length > maxChars && current) {
      chunks.push(current.trim());
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current) chunks.push(current.trim());
  return chunks;
}
