/**
 * BoiPoka Studio v8 — Multilingual Translation & Page AI Manager
 * Coordinates language-pair contracts, capability checks, target-change refresh,
 * same-language skipping, glossary context, caching, deduplication, and Async TQC.
 */

import { aiProvider } from '../api/aiProvider.js';
import { requestManager } from '../api/requestManager.js';
import { LANGUAGE_CODES, OFFLINE_B2E_DICT, OFFLINE_E2B_DICT } from '../config/constants.js';
import { canonicalizeLanguageTag, getFontStackForLanguage, getTextDirection } from '../config/languageRegistry.js';
import { AppError, ERROR_CATEGORIES, errorHandler } from '../core/errorHandler.js';
import { eventBus } from '../core/eventBus.js';
import { stateManager } from '../core/stateManager.js';
import { getLanguageDisplayName, isSameSourceAndTarget, resolveCanonicalSelectionTag } from '../language/languageConfig.js';
import { detectLanguageWithFallback } from '../language/languageDetector.js';
import { textExtractor } from '../pdf/textExtractor.js';
import { consistencyChecker } from '../quality/consistencyChecker.js';
import { glossaryManager } from '../quality/glossaryManager.js';
import { qualityController } from '../quality/qualityController.js';
import { isSingleWordSelection, normalizeWordToken } from '../utils/helpers.js';
import { perfMonitor } from '../utils/performance.js';
import { buildTranslationContext } from './contextBuilder.js';
import { buildPageAiCacheKey, buildTranslationCacheKey, translationCache } from './translationCache.js';
import {
  buildProfileInstructions,
  fetchEnglishDictionaryMeta,
  fetchFreeCloudTranslation,
  lookupOfflineDictionary,
  translationService
} from './translationService.js';

export class TranslationManager {
  constructor() {
    this._lookupSeq = 0;
    this._pageAiSeq = 0;
  }

  async resolveEffectiveSourceLanguage(text, pageNum = null) {
    const state = stateManager.getState();
    if (state.sourceLanguage !== LANGUAGE_CODES.AUTO) {
      const canon = resolveCanonicalSelectionTag(state.sourceLanguage, state.sourceVariant);
      return {
        language: canon,
        confidence: 1.0,
        uncertain: false,
        isMixed: false,
        statusText: `Manual: ${getLanguageDisplayName(canon)}`
      };
    }

    const aiFallback = state.backendStatus?.configured ? (t) => aiProvider.detectLanguage(t) : null;
    const det = await detectLanguageWithFallback(text, aiFallback, { level: 'selection' });

    if (det.uncertain && pageNum && state.detectedDocLanguage?.perPage?.[pageNum]) {
      const pageDet = state.detectedDocLanguage.perPage[pageNum];
      if (!pageDet.uncertain) {
        return {
          ...pageDet,
          inheritedFromPage: true,
          statusText: `${pageDet.statusText} (page context)`
        };
      }
    }
    return det;
  }

  /**
   * Called whenever user selects a new Target Language (Defect 3.7 fix):
   * Cancels stale requests and refreshes active visible lookup / Page AI result cleanly.
   */
  async onTargetLanguageChanged(newTargetTag) {
    requestManager.abortScope('lookup');
    requestManager.abortScope('qc');
    requestManager.abortScope('page-ai');
    this._lookupSeq += 1;
    this._pageAiSeq += 1;

    const state = stateManager.getState();
    const lastReq = state.lastLookupRequest;
    const activeLocked = state.currentLookup?.qcRecord?.locked || state.currentLookup?.qcRecord?.approved;

    // Do not overwrite user-approved or locked translation automatically; otherwise refresh active lookup
    if (lastReq?.rawText && !activeLocked) {
      await this.lookup(lastReq.rawText, {
        contextSentence: lastReq.contextSentence,
        rect: state.lastSelectionRect,
        simplify: lastReq.simplify,
        targetLanguage: newTargetTag
      });
    }

    // Refresh Page AI if a page result was currently displayed
    if (state.pdfDoc && state.lastPageAiRenderedPage && state.pageAiActiveAction) {
      await this.runPageAi(state.pageAiActiveAction, state.lastPageAiRenderedPage);
    }
  }

  async lookup(rawText, options = {}) {
    const state = stateManager.getState();
    const cleaned = String(rawText || '').trim().replace(/\s+/g, ' ');
    if (!cleaned) return null;

    const ctrl = requestManager.replaceController('lookup');
    requestManager.abortScope('qc');
    const reqSeq = ++this._lookupSeq;

    const isWord = isSingleWordSelection(cleaned);
    const lookupText = isWord ? normalizeWordToken(cleaned) : cleaned;
    const contextSentence = String(options.contextSentence || '').slice(0, 280);
    const forceMode = options.forceMode || state.translationMode;
    const simplify = Boolean(options.simplify);
    const forceSameLanguage = Boolean(options.forceSameLanguage);
    const skipCache = Boolean(options.skipCache);
    const rect = options.rect || null;
    const targetLanguage = resolveCanonicalSelectionTag(
      options.targetLanguage || state.targetLanguage || LANGUAGE_CODES.BN,
      state.targetVariant
    );

    state.lastLookupRequest = { rawText: lookupText, contextSentence, rect, simplify, targetLanguage };
    state.lastSelectionRect = rect;

    const srcDetection = await this.resolveEffectiveSourceLanguage(
      contextSentence.length > lookupText.length ? contextSentence : lookupText,
      state.currentPage
    );
    if (reqSeq !== this._lookupSeq) return null;

    const effectiveSourceLang = canonicalizeLanguageTag(srcDetection.language);

    // Same-language short-circuit
    if (!forceSameLanguage && isSameSourceAndTarget(effectiveSourceLang, targetLanguage)) {
      const sameLangResult = {
        english: lookupText,
        sourceText: lookupText,
        bangla: lookupText,
        translatedText: lookupText,
        coreMeanings: '',
        nuance: `Same language (${getLanguageDisplayName(effectiveSourceLang)}) — translation skipped. Change Target Language to translate.`,
        contextSentence,
        pos: isWord ? 'word' : 'passage',
        phonetic: '',
        def: '',
        example: '',
        isWord,
        sourceLanguage: effectiveSourceLang,
        targetLanguage,
        direction: getTextDirection(targetLanguage),
        fontStack: getFontStackForLanguage(targetLanguage),
        sameLanguageSkipped: true,
        source: `Same Language (${getLanguageDisplayName(effectiveSourceLang)})`,
        modeUsed: forceMode,
        translationProfile: state.translationProfile,
        timestamp: new Date().toISOString(),
        isSimplified: simplify
      };
      state.currentLookup = sameLangResult;
      eventBus.emit('lookup:result', { result: sameLangResult, showTooltip: Boolean(rect) });
      return sameLangResult;
    }

    // Check capability before running request
    const capability = aiProvider.checkPairCapability(effectiveSourceLang, targetLanguage, forceMode);
    if (!capability.supported) {
      const capErr = errorHandler.record(
        new AppError({
          category: ERROR_CATEGORIES.API_ERROR,
          code: 'PAIR_UNSUPPORTED_IN_MODE',
          message: capability.reason,
          userMessage: capability.reason,
          fixHint: 'Switch to Book-Grade AI mode to translate this language pair.'
        }),
        'lookup:capability'
      );
      eventBus.emit('lookup:error', { error: capErr, lookupText, showInTooltip: Boolean(rect) });
      return null;
    }

    const glossaryMatches = glossaryManager.findMatchingTerms(lookupText, {
      sourceLanguage: effectiveSourceLang,
      targetLanguage,
      documentId: state.documentId
    });
    const glossarySig = glossaryMatches.map((g) => `${g.sourceTerm}:${g.targetTerm}`).join(';');

    const cacheKey = buildTranslationCacheKey({
      text: lookupText,
      sourceLanguage: effectiveSourceLang,
      targetLanguage,
      mode: forceMode,
      model: aiProvider.getActiveModel(),
      provider: state.backendStatus?.provider || 'gemini',
      profile: state.translationProfile,
      simplify,
      contextSentence,
      glossaryHash: glossarySig
    });

    if (!skipCache) {
      const cached = await translationCache.getTranslation(cacheKey);
      if (reqSeq !== this._lookupSeq) return null;
      if (cached && cached.targetLanguage === targetLanguage) {
        perfMonitor.recordCacheHit();
        state.currentLookup = cached;
        eventBus.emit('lookup:result', { result: cached, showTooltip: Boolean(rect) });
        return cached;
      }
    }
    perfMonitor.recordCacheMiss();

    const offlineHit = isWord ? lookupOfflineDictionary(lookupText, effectiveSourceLang, targetLanguage) : null;

    eventBus.emit('lookup:loading', {
      text: lookupText,
      rect,
      mode: forceMode,
      simplify,
      offlinePreview: offlineHit,
      sourceLanguage: effectiveSourceLang,
      targetLanguage,
      uncertainLang: srcDetection.uncertain
    });

    const pageRecord = state.pdfDoc ? textExtractor.pageTextCache.get(state.currentPage) : null;
    const contextInfo = buildTranslationContext({
      selectedText: lookupText,
      pageText: pageRecord?.text || '',
      explicitContextSentence: contextSentence,
      sourceLanguage: effectiveSourceLang,
      targetLanguage,
      glossaryMatches,
      documentTitle: state.pdfName
    });

    const dictPromise =
      isWord && effectiveSourceLang === LANGUAGE_CODES.EN
        ? fetchEnglishDictionaryMeta(lookupText)
        : Promise.resolve(null);

    try {
      const result = await requestManager.run(
        cacheKey,
        async () => {
          const startTs = performance.now();

          if (forceMode === 'book-ai') {
            if (isWord) {
              const aiRes = await translationService.translateWordWithAi({
                word: lookupText,
                sourceLanguage: effectiveSourceLang,
                targetLanguage,
                profile: state.translationProfile,
                literaryStyle: state.literaryStyle,
                contextInfo,
                simplify,
                signal: ctrl.signal
              });

              const elapsed = performance.now() - startTs;
              perfMonitor.recordTranslation(elapsed);
              const secStr = `${(Math.max(aiRes.latencyMs, elapsed) / 1000).toFixed(1)}s`;

              const qcRecord = qualityController.createInitialRecord({
                sourceText: lookupText,
                initialTranslation: aiRes.translatedText,
                sourceLanguage: effectiveSourceLang,
                targetLanguage
              });

              return {
                english: lookupText,
                sourceText: lookupText,
                bangla: aiRes.translatedText,
                translatedText: aiRes.translatedText,
                coreMeanings: aiRes.coreMeanings || offlineHit?.translated || '',
                nuance: aiRes.nuance || '',
                contextSentence,
                pos: aiRes.pos || offlineHit?.pos || '',
                phonetic: aiRes.phonetic || '',
                def: offlineHit?.def || '',
                example: '',
                isWord: true,
                sourceLanguage: effectiveSourceLang,
                targetLanguage,
                direction: aiRes.direction,
                fontStack: aiRes.fontStack,
                source: simplify ? `📖 Book AI • Simple (${secStr})` : `📖 Book-Grade AI • ${secStr}`,
                provider: aiRes.provider,
                modelUsed: aiRes.model,
                modeUsed: 'book-ai',
                translationProfile: state.translationProfile,
                timestamp: new Date().toISOString(),
                isSimplified: simplify,
                qcRecord,
                qcStatus: 'pending'
              };
            }

            const aiRes = await translationService.translatePassageWithAi({
              text: lookupText,
              sourceLanguage: effectiveSourceLang,
              targetLanguage,
              profile: state.translationProfile,
              literaryStyle: state.literaryStyle,
              contextInfo,
              simplify,
              forceTranslateSameLang: forceSameLanguage,
              onPartial: (partialText) => {
                if (reqSeq === this._lookupSeq) {
                  eventBus.emit('lookup:partial', { text: lookupText, partialText, rect, targetLanguage });
                }
              },
              signal: ctrl.signal
            });

            const elapsed = performance.now() - startTs;
            perfMonitor.recordTranslation(elapsed);
            const secStr = `${(elapsed / 1000).toFixed(1)}s`;

            const qcRecord = qualityController.createInitialRecord({
              sourceText: lookupText,
              initialTranslation: aiRes.translatedText,
              sourceLanguage: effectiveSourceLang,
              targetLanguage
            });

            return {
              english: lookupText,
              sourceText: lookupText,
              bangla: aiRes.translatedText,
              translatedText: aiRes.translatedText,
              coreMeanings: '',
              nuance: aiRes.nuance || '',
              contextSentence,
              pos: 'passage',
              phonetic: '',
              def: '',
              example: '',
              isWord: false,
              sourceLanguage: effectiveSourceLang,
              targetLanguage,
              direction: aiRes.direction,
              fontStack: aiRes.fontStack,
              source: simplify ? `📖 Book AI • Simple (${secStr})` : `📖 Book-Grade AI • ${secStr}`,
              provider: aiRes.provider,
              modelUsed: aiRes.model,
              modeUsed: 'book-ai',
              translationProfile: state.translationProfile,
              timestamp: new Date().toISOString(),
              isSimplified: simplify,
              qcRecord,
              qcStatus: 'pending'
            };
          }

          let instantTranslated = offlineHit?.translated || '';
          if (!instantTranslated) {
            instantTranslated = await fetchFreeCloudTranslation(lookupText, effectiveSourceLang, targetLanguage);
          }
          const elapsed = performance.now() - startTs;
          perfMonitor.recordTranslation(elapsed);

          return {
            english: lookupText,
            sourceText: lookupText,
            bangla: instantTranslated || 'Translation unavailable (check connection or switch to Book-Grade AI)',
            translatedText: instantTranslated || 'Translation unavailable',
            coreMeanings: '',
            nuance: '',
            contextSentence,
            pos: offlineHit?.pos || (isWord ? 'word' : 'passage'),
            phonetic: '',
            def: offlineHit?.def || '',
            example: '',
            isWord,
            sourceLanguage: effectiveSourceLang,
            targetLanguage,
            direction: getTextDirection(targetLanguage),
            fontStack: getFontStackForLanguage(targetLanguage),
            source: offlineHit ? '⚡ Offline Dictionary' : '⚡ Instant Cloud',
            modeUsed: 'basic',
            translationProfile: state.translationProfile,
            timestamp: new Date().toISOString(),
            isSimplified: false,
            qcRecord: null
          };
        },
        ctrl.signal
      );

      if (reqSeq !== this._lookupSeq) return null;

      await translationCache.setTranslation(cacheKey, result);
      state.currentLookup = result;
      state.history = [
        result,
        ...state.history.filter(
          (item) =>
            !(
              item.english.toLowerCase() === result.english.toLowerCase() &&
              item.sourceLanguage === result.sourceLanguage &&
              item.targetLanguage === result.targetLanguage
            )
        )
      ].slice(0, 20);

      eventBus.emit('lookup:result', { result, showTooltip: Boolean(rect) });

      if (isWord) {
        dictPromise.then(async (dictMeta) => {
          if (!dictMeta || reqSeq !== this._lookupSeq) return;
          let changed = false;
          if (!result.phonetic && dictMeta.phonetic) { result.phonetic = dictMeta.phonetic; changed = true; }
          if (!result.pos && dictMeta.pos) { result.pos = dictMeta.pos; changed = true; }
          if (!result.def && dictMeta.def) { result.def = dictMeta.def; changed = true; }
          if (!result.example && dictMeta.example) { result.example = dictMeta.example; changed = true; }
          if (changed) {
            await translationCache.setTranslation(cacheKey, result);
            if (state.currentLookup?.english === result.english && state.currentLookup?.targetLanguage === result.targetLanguage) {
              eventBus.emit('lookup:result', { result, showTooltip: Boolean(rect) });
            }
          }
        });
      }

      if (result.modeUsed === 'book-ai' && !isWord) {
        qualityController.reviewAsync(result, contextInfo, {
          onUpdated: async (updated) => {
            if (reqSeq === this._lookupSeq) {
              await translationCache.setTranslation(cacheKey, updated);
            }
          }
        });
      } else if (result.modeUsed === 'book-ai' && isWord) {
        const consistency = consistencyChecker.check({
          sourceText: result.english,
          translatedText: result.bangla,
          targetLanguage: result.targetLanguage,
          glossaryMatches
        });
        if (result.qcRecord) {
          result.qcRecord.consistencyIssues = consistency.issues;
          result.qcRecord.reviewStatus = consistency.consistent ? 'verified' : 'human-review';
          result.qcStatus = result.qcRecord.reviewStatus;
          eventBus.emit('quality:updated', { lookupResult: result, qcRecord: result.qcRecord });
        }
      }

      return result;
    } catch (err) {
      if (err?.name === 'AbortError' || reqSeq !== this._lookupSeq) return null;
      const normalized = errorHandler.record(err, 'lookup');
      eventBus.emit('lookup:error', {
        error: normalized,
        lookupText,
        showInTooltip: Boolean(rect)
      });
      return null;
    }
  }

  async runPageAi(action = 'translate', requestedPageNum = null, options = {}) {
    const state = stateManager.getState();
    if (!state.pdfDoc) {
      eventBus.emit('toast', 'Please open a PDF or load the Sample Book first');
      return null;
    }

    const ctrl = requestManager.replaceController('page-ai');
    const reqSeq = ++this._pageAiSeq;

    const pageNum = Math.max(1, Math.min(state.totalPages, requestedPageNum || state.currentPage));
    const forceInstant = Boolean(options.forceInstant) || state.translationMode === 'basic';
    const skipCache = Boolean(options.skipCache);
    const targetLanguage = resolveCanonicalSelectionTag(state.targetLanguage || LANGUAGE_CODES.BN, state.targetVariant);
    const tgtName = getLanguageDisplayName(targetLanguage, true);
    const depth = state.summaryDepth || 'concise';
    const modeTag = forceInstant ? 'instant' : `ai:${aiProvider.getActiveModel()}:${state.thinkingSpeed}`;

    eventBus.emit('pageAi:loading', { action, pageNum, targetLanguage, forceInstant });

    try {
      const extracted = await textExtractor.extractPage(state.pdfDoc, state.pdfName, pageNum, {
        ocrLangConfig: state.ocr.languageConfig || 'auto'
      });

      if (!extracted.isUsable) {
        throw new AppError({
          category: ERROR_CATEGORIES.TEXT_EXTRACT,
          code: 'NO_TEXT_ON_PAGE',
          message: `Page ${pageNum} has insufficient selectable text (it may be a scanned page).`,
          userMessage: `Page ${pageNum} appears scanned or empty. Run OCR first to extract text.`,
          fixHint: 'Click "Run OCR on Page" below to extract text.'
        });
      }

      const pageSourceLang =
        state.sourceLanguage !== LANGUAGE_CODES.AUTO
          ? resolveCanonicalSelectionTag(state.sourceLanguage, state.sourceVariant)
          : (extracted.detection?.language || LANGUAGE_CODES.UNKNOWN);

      const capability = aiProvider.checkPairCapability(pageSourceLang, targetLanguage, forceInstant ? 'basic' : 'book-ai');
      if (!capability.supported) {
        throw new AppError({
          category: ERROR_CATEGORIES.API_ERROR,
          code: 'PAIR_UNSUPPORTED_IN_MODE',
          message: capability.reason,
          userMessage: capability.reason,
          fixHint: 'Switch to Book-Grade AI mode to translate this language pair.'
        });
      }

      const cacheKey = buildPageAiCacheKey({
        documentId: state.documentId,
        pageNum,
        action,
        sourceLanguage: pageSourceLang,
        targetLanguage,
        profile: state.translationProfile,
        depth,
        modeTag
      });

      let data = !skipCache ? await translationCache.getPageAi(cacheKey) : null;
      if (reqSeq !== this._pageAiSeq) return null;

      if (data) {
        perfMonitor.recordCacheHit();
      } else {
        perfMonitor.recordCacheMiss();
        const clippedText = extracted.text.slice(0, 6500);
        const startTs = performance.now();

        if (action === 'translate' && isSameSourceAndTarget(pageSourceLang, targetLanguage)) {
          data = {
            title: `Page ${pageNum} (${getLanguageDisplayName(pageSourceLang)})`,
            paragraphs: clippedText.split(/\n{2,}/).filter(Boolean),
            sameLanguageNotice: true
          };
        } else if (forceInstant) {
          data = await this._buildInstantFallbackPageAi(action, pageNum, clippedText, pageSourceLang, targetLanguage, depth);
        } else if (action === 'translate') {
          const guidance = buildProfileInstructions(state.translationProfile, state.literaryStyle, targetLanguage);
          const glossaryMatches = glossaryManager.findMatchingTerms(clippedText, {
            sourceLanguage: pageSourceLang,
            targetLanguage,
            documentId: state.documentId
          });
          const glossNote = glossaryMatches.length
            ? `\nApproved Glossary:\n${glossaryMatches.map((g) => `- "${g.sourceTerm}" => "${g.targetTerm}"`).join('\n')}`
            : '';

          if (clippedText.length > 2600) {
            const splitIdx = clippedText.indexOf('. ', Math.floor(clippedText.length / 2));
            const part1 = splitIdx > 400 ? clippedText.slice(0, splitIdx + 1) : clippedText.slice(0, 2600);
            const part2 = splitIdx > 400 ? clippedText.slice(splitIdx + 2) : clippedText.slice(2600);

            const res1 = await aiProvider.generateStructured({
              systemInstruction: `You are a celebrated literary translator translating into ${tgtName} [${targetLanguage}]. ${guidance}${glossNote}`,
              userPrompt: `Translate this first half into natural ${tgtName} paragraphs. Return JSON with "title" and "paragraphs" (string array):\n\n${part1}`,
              responseSchema: {
                type: 'OBJECT',
                properties: {
                  title: { type: 'STRING' },
                  paragraphs: { type: 'ARRAY', items: { type: 'STRING' } }
                },
                required: ['paragraphs']
              },
              signal: ctrl.signal
            });

            if (reqSeq !== this._pageAiSeq) return null;
            eventBus.emit('pageAi:result', {
              action,
              pageNum,
              sourceLanguage: pageSourceLang,
              targetLanguage,
              data: {
                title: res1.data?.title || '',
                paragraphs: [...(res1.data?.paragraphs || []), `⏳ Translating remainder into ${tgtName}...`]
              }
            });

            const res2 = await aiProvider.generateStructured({
              systemInstruction: `You are a celebrated literary translator translating into ${tgtName} [${targetLanguage}]. ${guidance}${glossNote}`,
              userPrompt: `Continue translating this second half seamlessly into ${tgtName} paragraphs. Return JSON with "paragraphs" (string array):\n\n${part2}`,
              responseSchema: {
                type: 'OBJECT',
                properties: { paragraphs: { type: 'ARRAY', items: { type: 'STRING' } } },
                required: ['paragraphs']
              },
              signal: ctrl.signal
            });

            data = {
              title: res1.data?.title || '',
              paragraphs: [...(res1.data?.paragraphs || []), ...(res2.data?.paragraphs || [])]
            };
          } else {
            const res = await aiProvider.generateStructured({
              systemInstruction: `You are a celebrated literary translator translating into ${tgtName} [${targetLanguage}]. ${guidance}${glossNote}`,
              userPrompt: `Translate this book page into natural, flowing ${tgtName} paragraphs. Return JSON with "title" (heading in ${tgtName}) and "paragraphs" (array of strings):\n\n${clippedText}`,
              responseSchema: {
                type: 'OBJECT',
                properties: {
                  title: { type: 'STRING' },
                  paragraphs: { type: 'ARRAY', items: { type: 'STRING' } }
                },
                required: ['paragraphs']
              },
              signal: ctrl.signal
            });
            data = res.data;
          }
        } else if (action === 'vocab') {
          const res = await aiProvider.generateStructured({
            systemInstruction: `Extract 6 to 8 challenging or expressive vocabulary terms from the page with accurate contextual meanings in ${tgtName} [${targetLanguage}].`,
            userPrompt: `Extract 6-8 key words/idioms from this page. Return JSON with "words": array of { "word", "pos", "meaning", "note" } where "meaning" and "note" are in ${tgtName}.\n\n${clippedText}`,
            responseSchema: {
              type: 'OBJECT',
              properties: {
                words: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      word: { type: 'STRING' },
                      pos: { type: 'STRING' },
                      meaning: { type: 'STRING' },
                      note: { type: 'STRING' }
                    },
                    required: ['word', 'meaning']
                  }
                }
              },
              required: ['words']
            },
            signal: ctrl.signal
          });
          data = res.data;
        } else {
          const isDetailed = depth === 'detailed';
          const res = await aiProvider.generateStructured({
            systemInstruction: `Create a ${isDetailed ? 'detailed' : 'concise'} single-page summary in natural ${tgtName} [${targetLanguage}].`,
            userPrompt: `Summarize this single page in ${tgtName}. Return JSON with:
- "headline": 1-line title in ${tgtName}
- "mood": 1-2 word tone tag in ${tgtName}
- "overview": ${isDetailed ? '4-5 sentence overview' : '2-3 sentence overview'} in ${tgtName}
- "bullets": ${isDetailed ? '5-7 bullet takeaways' : '3-4 bullet takeaways'} in ${tgtName}
- "englishGist": 1-2 sentence gist in English
- "keyConcepts": 3-5 short topic tags

Page text:
${clippedText}`,
            responseSchema: {
              type: 'OBJECT',
              properties: {
                headline: { type: 'STRING' },
                mood: { type: 'STRING' },
                overview: { type: 'STRING' },
                bullets: { type: 'ARRAY', items: { type: 'STRING' } },
                englishGist: { type: 'STRING' },
                keyConcepts: { type: 'ARRAY', items: { type: 'STRING' } }
              },
              required: ['headline', 'overview', 'bullets']
            },
            signal: ctrl.signal
          });
          data = res.data;
        }

        if (reqSeq !== this._pageAiSeq) return null;
        perfMonitor.recordTranslation(performance.now() - startTs);
        await translationCache.setPageAi(cacheKey, data);
      }

      state.lastPageAiRenderedPage = pageNum;
      eventBus.emit('pageAi:result', { action, pageNum, sourceLanguage: pageSourceLang, targetLanguage, data });
      return data;
    } catch (err) {
      if (err?.name === 'AbortError' || reqSeq !== this._pageAiSeq) return null;
      const normalized = errorHandler.record(err, 'page-ai');
      eventBus.emit('pageAi:error', { action, pageNum, error: normalized });
      return null;
    }
  }

  async _buildInstantFallbackPageAi(action, pageNum, clippedText, sourceLang, targetLang, depth) {
    const sentences = clippedText.split(/(?<=[।.!?؟。！？])\s*/).map((s) => s.trim()).filter((s) => s.length > 15);

    if (action === 'translate') {
      const chunks = [];
      let buf = '';
      for (const s of sentences) {
        if (`${buf} ${s}`.length > 360) {
          if (buf) chunks.push(buf.trim());
          buf = s;
        } else {
          buf = buf ? `${buf} ${s}` : s;
        }
      }
      if (buf) chunks.push(buf.trim());
      const limited = (chunks.length ? chunks : [clippedText.slice(0, 450)]).slice(0, 6);
      const paragraphs = [];
      for (const ch of limited) {
        const tr = await fetchFreeCloudTranslation(ch, sourceLang, targetLang);
        paragraphs.push(tr || ch);
      }
      return {
        title: `Page ${pageNum} — Instant Translation`,
        paragraphs,
        isFallback: true
      };
    }

    if (action === 'vocab') {
      const dict = targetLang === LANGUAGE_CODES.BN ? OFFLINE_E2B_DICT : OFFLINE_B2E_DICT;
      const words = [];
      const seen = new Set();
      const tokens = clippedText.match(/[\p{L}]{5,}/gu) || [];

      for (const t of tokens) {
        const key = targetLang === LANGUAGE_CODES.BN ? t.toLowerCase() : t;
        if (seen.has(key)) continue;
        seen.add(key);
        const hit = dict[key];
        if (hit) {
          words.push({
            word: t,
            pos: hit.pos,
            meaning: hit.bn || hit.en,
            note: hit.def
          });
        } else if (words.length < 5 && t.length >= 6) {
          const tr = await fetchFreeCloudTranslation(t, sourceLang, targetLang);
          words.push({ word: t, pos: 'word', meaning: tr || t, note: 'Extracted key term' });
        }
        if (words.length >= 7) break;
      }
      return { words, isFallback: true };
    }

    const pickCount = depth === 'detailed' ? 5 : 3;
    const picked = sentences.slice(0, pickCount);
    const overview = await fetchFreeCloudTranslation(picked.slice(0, 2).join(' ') || clippedText.slice(0, 250), sourceLang, targetLang);
    const bullets = [];
    for (const s of picked) {
      const tr = await fetchFreeCloudTranslation(s, sourceLang, targetLang);
      if (tr) bullets.push(tr);
    }

    return {
      headline: `Page ${pageNum} Summary (Instant Fallback)`,
      mood: depth === 'detailed' ? 'Detailed' : 'Concise',
      overview: overview || clippedText.slice(0, 200),
      bullets: bullets.length ? bullets : ['No sufficient sentences extracted on this page.'],
      englishGist: picked[0] || clippedText.slice(0, 180),
      keyConcepts: [],
      isFallback: true
    };
  }
}

export const translationManager = new TranslationManager();
