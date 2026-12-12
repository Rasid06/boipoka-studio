/**
 * BoiPoka Studio v13 — Tab 8: কুইজ (Interactive AI Quiz & Exam Prep)
 * Focus Modes: Comprehension | Exam (IELTS/BCS/Academic) | Vocabulary
 * Generates MCQs + Short Q&A from current page/section with instant interactive grading,
 * live score banner, Bangla explanations, Reset Quiz, and expandable Short Q&A model answers.
 */

import { aiProvider } from '../api/aiProvider.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { epubReader } from '../epub/epubReader.js';
import { sanitizeExtractedText, textExtractor } from '../pdf/textExtractor.js';
import { lookupOfflineDictionary } from '../translation/translationService.js';
import { escapeHtml } from '../utils/helpers.js';

/**
 * Pure deterministic quiz grading engine (exported for automated unit & E2E verification).
 * @param {object} quizData - { mcqs: [{ question, options, correctIndex, explanation }] }
 * @param {Record<number, number>} selectedAnswers - map of mcqIdx -> chosenOptionIdx
 */
export function gradeQuizSubmission(quizData, selectedAnswers = {}) {
  const mcqs = Array.isArray(quizData?.mcqs) ? quizData.mcqs : [];
  const totalQuestions = mcqs.length;
  let answeredCount = 0;
  let score = 0;

  const results = mcqs.map((q, idx) => {
    const rawPick = selectedAnswers[idx];
    const hasAnswered = Number.isInteger(rawPick) && rawPick >= 0;
    const correctIndex = Number.isInteger(q.correctIndex) ? q.correctIndex : 0;
    const isCorrect = hasAnswered && rawPick === correctIndex;
    if (hasAnswered) answeredCount += 1;
    if (isCorrect) score += 1;
    return {
      index: idx,
      answered: hasAnswered,
      selectedIndex: hasAnswered ? rawPick : null,
      correctIndex,
      isCorrect,
      explanation: q.explanation || ''
    };
  });

  const percentage = totalQuestions > 0 ? Math.round((score / totalQuestions) * 100) : 0;
  return {
    totalQuestions,
    answeredCount,
    score,
    percentage,
    isComplete: totalQuestions > 0 && answeredCount === totalQuestions,
    results
  };
}

/**
 * Grounded local fallback quiz builder when Gemini backend key is unconfigured/offline.
 */
export function buildGroundedFallbackQuiz(pageText, pageNum = 1, focusMode = 'comprehension') {
  const clean = sanitizeExtractedText(pageText || '');
  const sentences = clean
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25);

  const words = Array.from(
    new Set((clean.match(/\b[A-Za-z]{5,}\b/g) || []).map((w) => w.toLowerCase()))
  );

  const mcqs = [];

  // Build up to 3 text-grounded fill-in / comprehension MCQs
  for (let i = 0; i < Math.min(3, sentences.length); i++) {
    const sent = sentences[i];
    const candidateWords = (sent.match(/\b[A-Za-z]{5,}\b/g) || []);
    const targetWord = candidateWords[Math.floor(candidateWords.length / 2)] || words[i] || 'memory';
    const distractors = words
      .filter((w) => w !== targetWord.toLowerCase())
      .slice(i * 3, i * 3 + 3);
    while (distractors.length < 3) {
      const fallbacks = ['fragile', 'sanctuary', 'horizon', 'chronicle', 'resilience'];
      const pick = fallbacks.find((f) => f !== targetWord.toLowerCase() && !distractors.includes(f)) || `option-${distractors.length + 1}`;
      distractors.push(pick);
    }

    const correctIndex = i % 4;
    const options = [...distractors];
    options.splice(correctIndex, 0, targetWord);
    const blanked = sent.replace(new RegExp(`\\b${targetWord}\\b`), '______');
    const dictHit = lookupOfflineDictionary(targetWord.toLowerCase(), 'en', 'bn');

    mcqs.push({
      question:
        focusMode === 'vocabulary' && dictHit?.translated
          ? `Which word from Page ${pageNum} best conveys "${dictHit.translated}" in context?`
          : `Complete the sentence from Page ${pageNum}: "${blanked}"`,
      options: options.slice(0, 4),
      correctIndex,
      explanation: dictHit?.translated
        ? `পৃষ্ঠা ${pageNum}-এর মূল বাক্যে "${targetWord}" (${dictHit.translated}) ব্যবহৃত হয়েছে।`
        : `পৃষ্ঠা ${pageNum}-এর মূল অনুচ্ছেদ অনুযায়ী সঠিক উত্তর হলো "${targetWord}"।`
    });
  }

  if (mcqs.length === 0) {
    mcqs.push({
      question: `What is the primary focus of Page ${pageNum}?`,
      options: [
        clean.slice(0, 60) || `Core passage on Page ${pageNum}`,
        'Unrelated technical appendix',
        'Index of bibliography citations',
        'Blank publisher colophon'
      ],
      correctIndex: 0,
      explanation: `পৃষ্ঠা ${pageNum}-এর পাঠ্য অংশের সাথে প্রথম বিকল্পটি সরাসরি মিলে যায়।`
    });
  }

  const shortQa = [
    {
      question: `পৃষ্ঠা ${pageNum}-এর মূল বক্তব্য বা কেন্দ্রীয় ভাব সংক্ষেপে লিখুন।`,
      modelAnswer: sentences[0]
        ? `পৃষ্ঠা ${pageNum}-এর কেন্দ্রীয় অংশ: "${sentences[0]}"`
        : clean.slice(0, 200)
    }
  ];
  if (sentences[1]) {
    shortQa.push({
      question: `এই পৃষ্ঠার দ্বিতীয় গুরুত্বপূর্ণ পর্যবেক্ষণ বা ঘটনা কী?`,
      modelAnswer: `"${sentences[1]}"`
    });
  }

  return { pageNum, focusMode, mcqs, shortQa };
}

export class QuizUI {
  constructor() {
    this.focusMode = 'comprehension'; // 'comprehension' | 'exam' | 'vocabulary'
    this.quizData = null;
    this.selectedAnswers = {};
    this.expandedShortAnswers = new Set();
    this.busy = false;
  }

  init() {
    this.els = {
      focusBar: document.getElementById('quizFocusBar'),
      generateBtn: document.getElementById('generateQuizBtn'),
      resetBtn: document.getElementById('resetQuizBtn'),
      scoreBanner: document.getElementById('quizScoreBanner'),
      arena: document.getElementById('quizArenaContainer')
    };

    this._bindEvents();
  }

  _bindEvents() {
    this.els.focusBar?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quiz-focus]');
      if (!btn) return;
      this.focusMode = btn.dataset.quizFocus || 'comprehension';
      this.els.focusBar.querySelectorAll('[data-quiz-focus]').forEach((b) => {
        const active = b.dataset.quizFocus === this.focusMode;
        b.className = active
          ? 'flex-1 py-1.5 px-2 rounded-lg text-[11px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/35 transition'
          : 'flex-1 py-1.5 px-2 rounded-lg text-[11px] font-medium text-zinc-400 hover:text-zinc-200 border border-transparent transition';
      });
    });

    this.els.generateBtn?.addEventListener('click', () => {
      if (!this.busy) this.generateQuiz();
    });

    this.els.resetBtn?.addEventListener('click', () => {
      this.resetQuizAnswers();
    });

    this.els.arena?.addEventListener('click', (e) => {
      const optBtn = e.target.closest('[data-mcq-option]');
      if (optBtn) {
        const qIdx = parseInt(optBtn.dataset.mcqIdx, 10);
        const oIdx = parseInt(optBtn.dataset.mcqOption, 10);
        if (Number.isInteger(qIdx) && Number.isInteger(oIdx)) {
          this.selectAnswer(qIdx, oIdx);
        }
        return;
      }
      const toggleSa = e.target.closest('[data-toggle-short-qa]');
      if (toggleSa) {
        const sIdx = parseInt(toggleSa.dataset.toggleShortQa, 10);
        if (this.expandedShortAnswers.has(sIdx)) this.expandedShortAnswers.delete(sIdx);
        else this.expandedShortAnswers.add(sIdx);
        this.renderQuiz();
      }
    });
  }

  selectAnswer(mcqIdx, optionIdx) {
    if (!this.quizData) return;
    if (Number.isInteger(this.selectedAnswers[mcqIdx])) return; // Lock once graded until Reset Quiz
    this.selectedAnswers[mcqIdx] = optionIdx;
    this.renderQuiz();
  }

  resetQuizAnswers() {
    if (!this.quizData) return;
    this.selectedAnswers = {};
    this.expandedShortAnswers.clear();
    this.renderQuiz();
    eventBus.emit('toast', 'Quiz reset — ready to practice again');
  }

  async generateQuiz() {
    const state = stateManager.getState();
    if (!state.pdfDoc && state.activeFormat !== 'EPUB') {
      eventBus.emit('toast', 'Open a PDF or EPUB book first to generate a quiz');
      return;
    }

    this.busy = true;
    const pageNum = state.currentPage || 1;
    this.selectedAnswers = {};
    this.expandedShortAnswers.clear();
    this.els.scoreBanner?.classList.add('hidden');
    this.els.resetBtn?.classList.add('hidden');

    if (this.els.arena) {
      this.els.arena.innerHTML = `
        <div class="py-10 px-4 rounded-2xl bg-white/[0.025] border border-white/10 flex flex-col items-center justify-center text-center gap-2.5">
          <div class="w-6 h-6 border-2 border-[#10B981] border-t-transparent rounded-full animate-spin"></div>
          <p class="font-bn text-xs text-emerald-300">পৃষ্ঠা ${pageNum} থেকে ইন্টারঅ্যাক্টিভ কুইজ তৈরি হচ্ছে...</p>
        </div>
      `;
    }

    try {
      let pageText = '';
      if (state.activeFormat === 'EPUB') {
        pageText = epubReader.getChapterText(pageNum);
      } else {
        const ex = await textExtractor.extractPage(state.pdfDoc, state.documentId || state.pdfName, pageNum);
        pageText = ex?.text || '';
      }
      pageText = sanitizeExtractedText(pageText);

      if (!pageText || pageText.length < 25) {
        if (this.els.arena) {
          this.els.arena.innerHTML = `<div class="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">Page ${pageNum} does not have enough text yet. Run OCR first if this is a scanned page.</div>`;
        }
        return;
      }

      const focusPrompts = {
        comprehension: 'Focus on deep reading comprehension, narrative inference, and main ideas.',
        exam: 'Focus on IELTS / BCS / Academic exam-style analytical MCQs and structured short questions.',
        vocabulary: 'Focus on literary vocabulary in context, nuance, synonyms, and Bangla word mastery.'
      };

      try {
        const res = await aiProvider.generateStructured({
          systemInstruction: `You are BoiPoka Studio v13 Exam & Quiz Coach. ${focusPrompts[this.focusMode] || focusPrompts.comprehension} Generate 4 4-option MCQs (correctIndex 0-3, with clear Bangla explanations) and 2 Short Q&A pairs with Bangla model answers grounded strictly on the given text.`,
          userPrompt: `Book: "${state.pdfName}", Page ${pageNum}\n\nText:\n${pageText.slice(0, 3200)}`,
          responseSchema: {
            type: 'OBJECT',
            properties: {
              mcqs: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    question: { type: 'STRING' },
                    options: { type: 'ARRAY', items: { type: 'STRING' } },
                    correctIndex: { type: 'INTEGER' },
                    explanation: { type: 'STRING' }
                  },
                  required: ['question', 'options', 'correctIndex', 'explanation']
                }
              },
              shortQa: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    question: { type: 'STRING' },
                    modelAnswer: { type: 'STRING' }
                  },
                  required: ['question', 'modelAnswer']
                }
              }
            },
            required: ['mcqs', 'shortQa']
          }
        });

        const rawMcqs = Array.isArray(res?.data?.mcqs) ? res.data.mcqs.filter((m) => Array.isArray(m.options) && m.options.length >= 2) : [];
        if (rawMcqs.length === 0) throw new Error('Empty MCQ response');
        this.quizData = {
          pageNum,
          focusMode: this.focusMode,
          mcqs: rawMcqs.map((m) => ({
            ...m,
            correctIndex: Math.max(0, Math.min(m.options.length - 1, Number(m.correctIndex) || 0))
          })),
          shortQa: Array.isArray(res.data.shortQa) ? res.data.shortQa : []
        };
      } catch {
        this.quizData = buildGroundedFallbackQuiz(pageText, pageNum, this.focusMode);
      }

      this.renderQuiz();
    } finally {
      this.busy = false;
    }
  }

  renderQuiz() {
    if (!this.els.arena || !this.quizData) return;
    const report = gradeQuizSubmission(this.quizData, this.selectedAnswers);

    if (this.els.scoreBanner) {
      this.els.scoreBanner.classList.remove('hidden');
      this.els.scoreBanner.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-white">Score: <strong class="text-emerald-300 font-mono">${report.score}/${report.totalQuestions}</strong> (${report.percentage}%)</span>
          <span class="text-[10px] font-mono text-zinc-400">${report.answeredCount}/${report.totalQuestions} answered • Page ${this.quizData.pageNum}</span>
        </div>
      `;
    }
    this.els.resetBtn?.classList.toggle('hidden', report.answeredCount === 0);

    const mcqHtml = this.quizData.mcqs
      .map((q, qIdx) => {
        const r = report.results[qIdx];
        const optsHtml = q.options
          .map((opt, oIdx) => {
            let cls = 'bg-[#0B0F14] hover:bg-white/[0.06] border-white/10 text-zinc-200';
            if (r.answered) {
              if (oIdx === r.correctIndex) {
                cls = 'bg-emerald-500/20 border-emerald-400/60 text-emerald-100 font-semibold';
              } else if (oIdx === r.selectedIndex && !r.isCorrect) {
                cls = 'bg-rose-500/20 border-rose-400/60 text-rose-200';
              } else {
                cls = 'bg-[#0B0F14]/60 border-white/[0.06] text-zinc-500';
              }
            }
            const prefix = String.fromCharCode(65 + oIdx);
            return `
              <button type="button" data-mcq-idx="${qIdx}" data-mcq-option="${oIdx}" class="w-full text-left px-3 py-2 rounded-xl border text-xs transition flex items-start gap-2 ${cls}">
                <span class="font-mono text-[11px] opacity-75 shrink-0">${prefix}.</span>
                <span class="font-bn leading-relaxed">${escapeHtml(opt)}</span>
              </button>
            `;
          })
          .join('');

        const explainHtml = r.answered
          ? `<div class="mt-2 p-2.5 rounded-xl ${r.isCorrect ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200' : 'bg-amber-500/10 border-amber-500/30 text-amber-200'} border text-xs font-bn leading-relaxed">
               <strong>${r.isCorrect ? '✓ সঠিক!' : '✕ ব্যাখ্যা:'}</strong> ${escapeHtml(r.explanation)}
             </div>`
          : '';

        return `
          <div class="p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5 select-text">
            <p class="font-bn text-xs font-semibold text-white leading-relaxed"><span class="text-emerald-400 font-mono mr-1">Q${qIdx + 1}.</span>${escapeHtml(q.question)}</p>
            <div class="space-y-1.5 select-none">${optsHtml}</div>
            ${explainHtml}
          </div>
        `;
      })
      .join('');

    const shortHtml = (this.quizData.shortQa || [])
      .map((sq, sIdx) => {
        const open = this.expandedShortAnswers.has(sIdx);
        return `
          <div class="p-3.5 rounded-2xl bg-white/[0.025] border border-white/10 space-y-2 select-text">
            <p class="font-bn text-xs font-semibold text-sky-200 leading-relaxed">📝 ${escapeHtml(sq.question)}</p>
            <button type="button" data-toggle-short-qa="${sIdx}" class="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-[11px] font-semibold transition select-none">
              ${open ? 'Hide Model Answer' : 'Show Model Answer'}
            </button>
            <div class="${open ? '' : 'hidden '}p-2.5 rounded-xl bg-[#0B0F14] border border-sky-500/25 font-bn-book text-xs text-zinc-200 leading-relaxed">
              ${escapeHtml(sq.modelAnswer)}
            </div>
          </div>
        `;
      })
      .join('');

    this.els.arena.innerHTML = `
      <div class="space-y-3">
        ${mcqHtml}
        ${shortHtml ? `<div class="pt-2 space-y-2"><div class="text-[10px] font-semibold uppercase tracking-wider text-sky-400">Short Q&amp;A Practice</div>${shortHtml}</div>` : ''}
      </div>
    `;
  }
}

export const quizUI = new QuizUI();
