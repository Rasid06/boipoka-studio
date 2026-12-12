/**
 * BoiPoka Studio v13 — Low-Latency Streaming Audiobook Sentence Drainer
 * Incrementally drains complete sentences on Bangla & Latin sentence delimiters
 * (।, !, ?, ., \n) as plain-text SSE translation chunks stream in, enabling
 * Sentence 1 playback within ~1-2 seconds instead of waiting for full-page JSON.
 */

const COMMON_ABBREV_RE = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|No|Fig|Ch|Vol|p|pp)\.$/i;
const TRAILING_DIGIT_DOT_RE = /(?:^|\s)\d{1,2}\.$/;

export class StreamingSentenceDrainer {
  constructor(options = {}) {
    this.minSentenceChars = Math.max(2, Number(options.minSentenceChars) || 4);
    this.buffer = '';
    this.sentences = [];
  }

  reset() {
    this.buffer = '';
    this.sentences = [];
  }

  /**
   * Push a newly arrived text delta (not the full accumulated text) and return
   * an array of newly completed sentences ready for immediate TTS synthesis.
   */
  push(deltaText) {
    if (!deltaText) return [];
    this.buffer += String(deltaText).replace(/\r/g, '');
    const drained = [];

    let scanIdx = 0;
    while (scanIdx < this.buffer.length) {
      const ch = this.buffer[scanIdx];
      const isStrongDelim = ch === '।' || ch === '!' || ch === '?' || ch === '؟' || ch === '।';
      const isNewline = ch === '\n';
      const isDot = ch === '.';

      if (!isStrongDelim && !isNewline && !isDot) {
        scanIdx += 1;
        continue;
      }

      // Include any adjacent closing quotes or repeated punctuation (e.g. "?!" or '।"')
      let cutEnd = scanIdx + 1;
      while (cutEnd < this.buffer.length && /^[!"'”’)\]]$/.test(this.buffer[cutEnd])) {
        cutEnd += 1;
      }

      // For '.' require trailing whitespace/newline so decimals ("3.14") or mid-stream tokens don't split prematurely
      if (isDot) {
        if (cutEnd >= this.buffer.length) {
          // Wait for next chunk to confirm '.' is followed by space/newline or flush()
          break;
        }
        if (!/\s/.test(this.buffer[cutEnd])) {
          scanIdx += 1;
          continue;
        }
      }

      const candidate = this.buffer
        .slice(0, cutEnd)
        .replace(/\s+/g, ' ')
        .trim();

      if (isDot && (COMMON_ABBREV_RE.test(candidate) || TRAILING_DIGIT_DOT_RE.test(candidate))) {
        scanIdx = cutEnd;
        continue;
      }

      this.buffer = this.buffer.slice(cutEnd);
      scanIdx = 0;

      if (candidate.length >= this.minSentenceChars && /[\p{L}\p{N}]/u.test(candidate)) {
        this.sentences.push(candidate);
        drained.push(candidate);
      } else if (candidate) {
        // Re-prepend tiny fragment (like "1.") onto remaining buffer
        this.buffer = `${candidate} ${this.buffer.trimStart()}`;
        scanIdx = candidate.length;
      }
    }

    return drained;
  }

  /**
   * Flush any remaining buffered text when the SSE stream completes.
   */
  flush() {
    const tail = this.buffer.replace(/\s+/g, ' ').trim();
    this.buffer = '';
    if (tail && /[\p{L}\p{N}]/u.test(tail)) {
      this.sentences.push(tail);
      return [tail];
    }
    return [];
  }

  getAllSentences() {
    return [...this.sentences];
  }
}
