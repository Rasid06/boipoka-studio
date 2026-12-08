/**
 * BoiPoka Studio v13 — Bangla TTS Text Cleanup & Natural Sentence Chunker
 * Strips markdown/URL noise, normalizes Bengali pauses, and packs sentences
 * into natural 140–260 character chunks for low-latency neural playback.
 */

export function sanitizeBanglaTtsText(rawText) {
  let text = String(rawText || '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return '';

  // 1. Strip URLs, markdown links [label](url) -> label, and markdown formatting tokens
  text = text
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[*_`~#>]+/g, ' ')
    .replace(/[\[\]【】{}<>]+/g, ' ');

  // 2. Convert list bullets, arrows & separators into natural speech pauses
  text = text
    .replace(/^\s*[•▪▸▹◦‣⁃–—-]+\s*/gm, '')
    .replace(/\s*[•▪▸▹◦‣]\s*/g, '। ')
    .replace(/\s*(?:=>|->|→|←|\|)\s*/g, ', ')
    .replace(/\s*[–—]{1,2}\s*/g, ' — ')
    .replace(/\.{3,}|…+/g, '… ');

  // 3. Normalize Bengali/sentence punctuation spacing so the neural model breathes naturally
  text = text
    .replace(/([\u0980-\u09FF])\.(?=\s|$)/g, '$1।')
    .replace(/\s*([।?!,;:])\s*/g, '$1 ')
    .replace(/([।?!]){2,}/g, '$1')
    .replace(/\n{2,}/g, '।\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+\n/g, '\n')
    .replace(/\n\s+/g, '\n')
    .trim();

  // Remove empty punctuation-only lines
  text = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && /[\p{L}\p{N}]/u.test(l))
    .join('\n');

  return text;
}

function splitByWordLimit(str, maxLen) {
  const words = str.split(/\s+/).filter(Boolean);
  const out = [];
  let buf = '';
  for (const w of words) {
    if (!buf) {
      buf = w;
    } else if (`${buf} ${w}`.length <= maxLen) {
      buf = `${buf} ${w}`;
    } else {
      out.push(buf);
      buf = w;
    }
  }
  if (buf) out.push(buf);
  return out;
}

/**
 * Clean raw Bengali prose/dialogue and split strictly on Bengali sentence boundaries
 * (target 140–260 chars per chunk) or clause commas/semicolons for oversized sentences.
 * @param {string} rawText
 * @param {{ targetMin?: number, maxLen?: number }} [options]
 * @returns {string[]}
 */
export function prepareBanglaForTTS(rawText, options = {}) {
  const cleaned = sanitizeBanglaTtsText(rawText);
  if (!cleaned) return [];

  const targetMin = Math.max(80, Number(options.targetMin) || 140);
  const maxLen = Math.max(targetMin + 40, Math.min(550, Number(options.maxLen) || 260));

  // Split strictly on Bengali sentence boundaries (।, ?, !, newline)
  const rawSentences = cleaned
    .split(/(?<=[।?!\n])\s*|\n+/)
    .map((s) => s.trim())
    .filter((s) => s && /[\p{L}\p{N}]/u.test(s));

  const chunks = [];
  let buf = '';

  const flushBuf = () => {
    if (buf.trim()) {
      chunks.push(buf.trim());
      buf = '';
    }
  };

  for (const sentence of rawSentences) {
    if (sentence.length <= maxLen) {
      if (!buf) {
        buf = sentence;
      } else if (`${buf} ${sentence}`.length <= maxLen) {
        buf = `${buf} ${sentence}`;
      } else {
        flushBuf();
        buf = sentence;
      }
      if (buf.length >= targetMin && buf.length >= maxLen - 40) {
        flushBuf();
      }
      continue;
    }

    // Sentence alone exceeds maxLen: flush current buffer, then split on comma/semicolon/dash clauses
    flushBuf();
    const clauses = sentence
      .split(/(?<=[,;—])\s+/)
      .map((c) => c.trim())
      .filter(Boolean);

    let clauseBuf = '';
    for (const clause of clauses) {
      if (clause.length > maxLen) {
        if (clauseBuf) {
          chunks.push(clauseBuf);
          clauseBuf = '';
        }
        const wordParts = splitByWordLimit(clause, maxLen);
        chunks.push(...wordParts);
      } else if (!clauseBuf) {
        clauseBuf = clause;
      } else if (`${clauseBuf} ${clause}`.length <= maxLen) {
        clauseBuf = `${clauseBuf} ${clause}`;
      } else {
        chunks.push(clauseBuf);
        clauseBuf = clause;
      }
    }
    if (clauseBuf) chunks.push(clauseBuf);
  }

  flushBuf();
  return chunks;
}
