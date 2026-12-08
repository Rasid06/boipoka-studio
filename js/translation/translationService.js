/**
 * BoiPoka Studio v13 — Multilingual Translation Service
 * Supports all 24 canonical BCP 47 language choices, variant preservation,
 * mixed-language segment preservation, capability checks, and Instant cloud/offline fallback.
 */

import { aiProvider } from '../api/aiProvider.js';
import {
  LANGUAGE_CODES,
  OFFLINE_B2E_DICT,
  OFFLINE_E2B_DICT,
  TRANSLATION_PROFILES
} from '../config/constants.js';
import { canonicalizeLanguageTag, getFontStackForLanguage, getTextDirection } from '../config/languageRegistry.js';
import { getLanguageDisplayName, isSameSourceAndTarget } from '../language/languageConfig.js';
import { detectTextLanguage, segmentMixedText } from '../language/languageDetector.js';
import { chunkTextBySentences } from './chunkManager.js';

export function buildProfileInstructions(profile, literaryStyle, targetLanguage, simplify = false) {
  const canonTarget = canonicalizeLanguageTag(targetLanguage);
  const targetName = getLanguageDisplayName(canonTarget, true);
  let base = '';

  if (profile === TRANSLATION_PROFILES.HIGH_ACCURACY || literaryStyle === 'academic') {
    base = `Use the High Accuracy profile: analyze full context carefully, preserve technical/academic terminology, names, numbers, dates, and references verbatim, and never invent or omit facts. Produce clear, accurate ${targetName} [${canonTarget}].`;
  } else if (profile === TRANSLATION_PROFILES.LITERARY || literaryStyle === 'literary') {
    base = `Use the Literary profile: render expressive, natural ${targetName} [${canonTarget}] prose as in a published book—capturing tone, idioms, metaphors, phrasal verbs, and emotional cadence rather than stiff word-for-word literalism.`;
  } else {
    base = `Use the Standard profile: produce clear, natural, readable ${targetName} [${canonTarget}] while preserving exact meaning, idioms, names, and numbers.`;
  }

  if (simplify) {
    base += ` Simplify vocabulary into especially clear, everyday ${targetName} for effortless reading.`;
  }
  return base;
}

function mapTagForGoogleGtx(tag) {
  const canon = canonicalizeLanguageTag(tag);
  if (canon === 'auto' || canon === 'und' || canon === 'mixed') return 'auto';
  if (canon === 'zh-Hans' || canon === 'zh') return 'zh-CN';
  if (canon === 'zh-Hant') return 'zh-TW';
  if (canon === 'sr-Latn' || canon === 'sr-Cyrl') return 'sr';
  return canon.split('-')[0];
}

export async function fetchFreeCloudTranslation(text, sourceLang = 'auto', targetLang = 'bn') {
  const cleaned = String(text || '').trim().slice(0, 480);
  if (!cleaned) return '';
  const sl = mapTagForGoogleGtx(sourceLang);
  const tl = mapTagForGoogleGtx(targetLang);

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(cleaned)}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.[0])) {
        const translated = data[0].map((part) => part?.[0] || '').join('').trim();
        if (translated) return translated;
      }
    }
  } catch {
    // Fallback below
  }

  if (sl !== 'auto') {
    try {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(cleaned)}&langpair=${encodeURIComponent(sl)}|${encodeURIComponent(tl)}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const translated = data?.responseData?.translatedText;
        if (translated) return translated.trim();
      }
    } catch {
      // Ignore
    }
  }
  return '';
}

export async function fetchEnglishDictionaryMeta(word) {
  if (!word || !/^[a-zA-Z'-]+$/.test(word)) return null;
  const ctrl = new AbortController();
  const timeoutId = setTimeout(() => ctrl.abort(), 2200);
  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`, {
      signal: ctrl.signal
    });
    clearTimeout(timeoutId);
    if (!res.ok) return null;
    const data = await res.json();
    const entry = Array.isArray(data) ? data[0] : null;
    if (!entry) return null;
    const phonetic = entry.phonetic || entry.phonetics?.find((p) => p.text)?.text || '';
    const firstMeaning = entry.meanings?.[0];
    const pos = firstMeaning?.partOfSpeech || '';
    const firstDef = firstMeaning?.definitions?.[0];
    return {
      phonetic,
      pos,
      def: firstDef?.definition || '',
      example: firstDef?.example || ''
    };
  } catch {
    clearTimeout(timeoutId);
    return null;
  }
}

export function lookupOfflineDictionary(word, sourceLanguage, targetLanguage) {
  const raw = String(word || '').trim();
  if (!raw) return null;
  const canonSrc = canonicalizeLanguageTag(sourceLanguage);
  const canonTgt = canonicalizeLanguageTag(targetLanguage);
  if ((canonSrc === 'en' || canonSrc === 'auto' || canonSrc === 'und') && canonTgt === 'bn') {
    const hit = OFFLINE_E2B_DICT[raw.toLowerCase()];
    return hit ? { translated: hit.bn, pos: hit.pos, def: hit.def } : null;
  }
  if ((canonSrc === 'bn' || canonSrc === 'auto' || canonSrc === 'und') && canonTgt === 'en') {
    const hit = OFFLINE_B2E_DICT[raw];
    return hit ? { translated: hit.en, pos: hit.pos, def: hit.def } : null;
  }
  return null;
}

function extractPartialJsonField(raw, fieldName = 'translatedText') {
  const m = String(raw || '').match(new RegExp(`"${fieldName}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`));
  if (!m) return '';
  return m[1]
    .replace(/\\n/g, '\n')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .trim();
}

export class TranslationService {
  _buildOcrLiteraryPromptGuidance(canonTgt, bookTitle = '') {
    const bookCtx = bookTitle ? `Current book/document: "${bookTitle}". ` : '';
    return `${bookCtx}CRITICAL OCR & LITERARY RULES:
1) Silently repair obvious PDF extraction or OCR typos using surrounding narrative context (e.g., proper nouns, broken diacritics, misread letters, "Bran" for "Iran" in a story set in Herat/Afghanistan, "fa9ade" for "façade", "2. o Jalil" for "To Jalil", split apostrophes) before translating into natural literary ${canonTgt}. Never output raw gibberish or OCR typos.
2) Use ONE consistent ${canonTgt} spelling for every character and place name across the entire passage (never mix variants like মারিয়াম/মরিয়ম or হেরাট/হেরাত).
3) Maintain consistent ${canonTgt} honorifics, tone, and verb endings per character across sentences (e.g., consistently respectful ছিলেন/বলতেন for respected elders, rather than drifting between ছিল and ছিলেন).
4) Render idioms and concrete nouns naturally in context (e.g., braids -> বেণি, not খোঁপা) and keep culturally meaningful loanwords (kolba, harami, dil, kinchini, shahnai, dohol) in natural Bangla prose where fitting, explaining them briefly in nuanceNote only when helpful.`;
  }

  async translateWordWithAi({
    word,
    sourceLanguage,
    targetLanguage,
    profile,
    literaryStyle,
    contextInfo,
    simplify = false,
    signal = null
  }) {
    const canonSrc = canonicalizeLanguageTag(sourceLanguage);
    const canonTgt = canonicalizeLanguageTag(targetLanguage);
    const srcName = getLanguageDisplayName(canonSrc, true);
    const tgtName = getLanguageDisplayName(canonTgt, true);
    const guidance = buildProfileInstructions(profile, literaryStyle, canonTgt, simplify);
    const ocrRules = this._buildOcrLiteraryPromptGuidance(canonTgt, contextInfo?.documentTitle);

    const { data, latencyMs, model, provider } = await aiProvider.generateStructured({
      systemInstruction: `You are an expert literary translator and bilingual dictionary editor for ${srcName} (${canonSrc}) -> ${tgtName} (${canonTgt}). ${guidance}\n${ocrRules}`,
      userPrompt: `Explain and translate the word "${word}" from ${srcName} [${canonSrc}] into natural ${tgtName} [${canonTgt}].
${contextInfo.formattedContext ? `Context:\n${contextInfo.formattedContext}\n` : ''}
Return valid JSON with:
- "contextualTranslation": Exact natural translation in ${tgtName} (${canonTgt}) fitting this context.
- "coreMeanings": 2 to 4 core dictionary meanings in ${tgtName} separated by commas.
- "partOfSpeech": Part of speech in English (e.g., noun, verb, adjective).
- "phonetic": Pronunciation guide or IPA.
- "nuanceNote": One concise note in ${tgtName} explaining tone, register, or usage in this context.`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          contextualTranslation: { type: 'STRING' },
          coreMeanings: { type: 'STRING' },
          partOfSpeech: { type: 'STRING' },
          phonetic: { type: 'STRING' },
          nuanceNote: { type: 'STRING' }
        },
        required: ['contextualTranslation']
      },
      signal
    });

    return {
      translatedText: (data?.contextualTranslation || data?.translatedText || data?.bangla || '').trim(),
      coreMeanings: (data?.coreMeanings || '').trim(),
      pos: (data?.partOfSpeech || '').trim(),
      phonetic: (data?.phonetic || '').trim(),
      nuance: (data?.nuanceNote || '').trim(),
      direction: getTextDirection(canonTgt),
      fontStack: getFontStackForLanguage(canonTgt),
      latencyMs,
      model,
      provider
    };
  }

  async translatePassageWithAi({
    text,
    sourceLanguage,
    targetLanguage,
    profile,
    literaryStyle,
    contextInfo,
    simplify = false,
    forceTranslateSameLang = false,
    onPartial = null,
    signal = null
  }) {
    const canonTgt = canonicalizeLanguageTag(targetLanguage);
    const tgtName = getLanguageDisplayName(canonTgt, true);
    const guidance = buildProfileInstructions(profile, literaryStyle, canonTgt, simplify);
    const ocrRules = this._buildOcrLiteraryPromptGuidance(canonTgt, contextInfo?.documentTitle);

    const segments =
      sourceLanguage === LANGUAGE_CODES.MIXED
        ? segmentMixedText(text)
        : [{ text, language: canonicalizeLanguageTag(sourceLanguage) }];

    const translatedSegments = [];
    let combinedNuance = '';
    let totalLatency = 0;
    let usedModel = aiProvider.getActiveModel();
    let usedProvider = 'gemini';

    for (const seg of segments) {
      const segLang =
        seg.language === LANGUAGE_CODES.AUTO || seg.language === LANGUAGE_CODES.UNKNOWN
          ? detectTextLanguage(seg.text).language
          : canonicalizeLanguageTag(seg.language);

      // Leave segments already in the target language untouched unless forced
      if (!forceTranslateSameLang && isSameSourceAndTarget(segLang, canonTgt)) {
        translatedSegments.push(seg.text);
        continue;
      }

      const chunks = chunkTextBySentences(seg.text, 440);
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const srcLabel = getLanguageDisplayName(segLang, true);
        const reqPayload = {
          systemInstruction: `You are an acclaimed literary translator translating from ${srcLabel} (${segLang}) into ${tgtName} (${canonTgt}). ${guidance}\n${ocrRules}`,
          userPrompt: `Translate the following ${srcLabel} excerpt into natural, accurate ${tgtName} [${canonTgt}]. Preserve formatting and meaning without inventing or summarizing content. Ensure consistent character spellings and honorifics across every sentence.
${i === 0 && contextInfo.formattedContext ? `Context & Glossary:\n${contextInfo.formattedContext}\n` : ''}
Excerpt:
"${chunk}"

Return valid JSON with:
- "translatedText": Natural translation strictly in ${tgtName} [${canonTgt}].
- "nuanceNote": Short 1-line note in ${tgtName} explaining only terms/expressions actually used in your translatedText (or empty string).`,
          responseSchema: {
            type: 'OBJECT',
            properties: {
              translatedText: { type: 'STRING' },
              nuanceNote: { type: 'STRING' }
            },
            required: ['translatedText']
          },
          signal
        };

        let res;
        if (typeof onPartial === 'function' && typeof aiProvider.generateStructuredStream === 'function') {
          let lastEmitTs = 0;
          res = await aiProvider.generateStructuredStream(reqPayload, (rawAcc) => {
            const now = Date.now();
            if (now - lastEmitTs < 80) return;
            const partialVal = extractPartialJsonField(rawAcc, 'translatedText');
            if (partialVal) {
              lastEmitTs = now;
              const prefix = translatedSegments.length ? `${translatedSegments.join(' ')} ` : '';
              onPartial(`${prefix}${partialVal}`);
            }
          });
        } else {
          res = await aiProvider.generateStructured(reqPayload);
        }

        const { data, latencyMs, model, provider } = res;
        totalLatency += latencyMs || 0;
        usedModel = model || usedModel;
        usedProvider = provider || usedProvider;
        translatedSegments.push((data?.translatedText || '').trim());
        if (!combinedNuance && data?.nuanceNote) {
          combinedNuance = data.nuanceNote.trim();
        }

        if (typeof onPartial === 'function' && chunks.length > 1 && i < chunks.length - 1) {
          onPartial(`${translatedSegments.join(' ')} … (${i + 1}/${chunks.length})`);
        }
      }
    }

    return {
      translatedText: translatedSegments.join(' ').trim(),
      nuance: combinedNuance,
      direction: getTextDirection(canonTgt),
      fontStack: getFontStackForLanguage(canonTgt),
      latencyMs: totalLatency,
      model: usedModel,
      provider: usedProvider
    };
  }
}

export const translationService = new TranslationService();
