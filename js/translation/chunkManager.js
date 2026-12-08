/**
 * BoiPoka Studio v13 — Multilingual Context-Aware Text Chunking
 * Handles Latin (.!?), Bangla (।), Arabic (؟), CJK (。！？), newlines, and spaceless CJK runs.
 */

export function splitIntoSentences(text) {
  const cleaned = String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (!cleaned) return [];
  return cleaned
    .split(/(?<=[।.!?؟。！？])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitLongSegmentWithoutOverflow(seg, maxChars) {
  const out = [];
  const hasSpaces = /\s/.test(seg);
  if (hasSpaces) {
    const words = seg.split(/\s+/);
    let buf = '';
    for (const w of words) {
      if (w.length > maxChars) {
        if (buf) {
          out.push(buf.trim());
          buf = '';
        }
        for (let i = 0; i < w.length; i += maxChars) {
          out.push(w.slice(i, i + maxChars));
        }
        continue;
      }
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

  // Spaceless script (e.g. long CJK run without ASCII spaces): split by clause punctuation first, then chars
  const clauses = seg.split(/(?<=[，、；,;：:])/).filter(Boolean);
  let buf = '';
  for (const clause of clauses) {
    if (clause.length > maxChars) {
      if (buf) {
        out.push(buf);
        buf = '';
      }
      for (let i = 0; i < clause.length; i += maxChars) {
        out.push(clause.slice(i, i + maxChars));
      }
    } else if (buf.length + clause.length > maxChars) {
      if (buf) out.push(buf);
      buf = clause;
    } else {
      buf += clause;
    }
  }
  if (buf) out.push(buf);
  return out;
}

/**
 * Split a passage into bounded chunks while preserving sentence boundaries across all scripts.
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
    return splitLongSegmentWithoutOverflow(cleaned, maxChars);
  }

  const chunks = [];
  let current = '';
  for (const s of sentences) {
    if (s.length > maxChars) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      const subChunks = splitLongSegmentWithoutOverflow(s, maxChars);
      chunks.push(...subChunks);
      continue;
    }
    const joiner = current && !/[。！？!?।؟.]$/.test(current) ? ' ' : ' ';
    if (`${current}${joiner}${s}`.trim().length > maxChars && current) {
      chunks.push(current.trim());
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current) chunks.push(current.trim());
  return chunks;
}
