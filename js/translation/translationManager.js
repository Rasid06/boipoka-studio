/**
 * BoiPoka Studio v13 — Multilingual Translation & Page AI Manager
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
import { sanitizeExtractedText, textExtractor } from '../pdf/textExtractor.js';
import { consistencyChecker } from '../quality/consistencyChecker.js';
import { glossaryManager } from '../quality/glossaryManager.js';
import { qualityController } from '../quality/qualityController.js';
import { database } from '../storage/database.js';
import { isSingleWordSelection, normalizeWordToken } from '../utils/helpers.js';
import { perfMonitor } from '../utils/performance.js';
import { chunkTextBySentences } from './chunkManager.js';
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
   * Called whenever user selects a new Target Language:
   * Cancels stale requests and ONLY refreshes lookup when tooltip is actively open,
   * and ONLY refreshes Page AI when the Page AI tab is active with displayed output.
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

    const hasDom = typeof document !== 'undefined';
    const tooltipEl = hasDom ? document.getElementById('floatingTooltip') : null;
    const miniBarEl = hasDom ? document.getElementById('selectionMiniBar') : null;
    const isTooltipVisible = tooltipEl
      ? !tooltipEl.classList.contains('hidden') || Boolean(miniBarEl && !miniBarEl.classList.contains('hidden'))
      : Boolean(state.ui?.tooltipVisible);

    // Never pop up a dismissed tooltip or burn API quota when tooltip is closed
    if (isTooltipVisible && lastReq?.rawText && !activeLocked) {
      await this.lookup(lastReq.rawText, {
        contextSentence: lastReq.contextSentence,
        rect: state.lastSelectionRect,
        simplify: lastReq.simplify,
        targetLanguage: newTargetTag
      });
    }

    const pageAiPanel = hasDom ? document.getElementById('tabPanelPageAi') : null;
    const pageAiOut = hasDom ? document.getElementById('pageAiOutputContainer') : null;
    const isPageAiActive = pageAiPanel
      ? !pageAiPanel.classList.contains('hidden')
      : state.ui?.activeTab === 'pageai';
    const hasDisplayedPageAi = pageAiOut
      ? !pageAiOut.classList.contains('hidden')
      : Boolean(state.lastPageAiRenderedPage && (state.lastPageAiPlainText || state.lastRenderedPageVocab?.length || state.lastRenderedSummaryMeta));

    if (isPageAiActive && hasDisplayedPageAi && state.pdfDoc && state.lastPageAiRenderedPage && state.pageAiActiveAction) {
      await this.runPageAi(state.pageAiActiveAction, state.lastPageAiRenderedPage);
    }
  }

  async lookup(rawText, options = {}) {
    const state = stateManager.getState();
    const cleaned = sanitizeExtractedText(String(rawText || '').trim().replace(/\s+/g, ' '));
    if (!cleaned) return null;

    const ctrl = requestManager.replaceController('lookup');
    requestManager.abortScope('qc');
    const reqSeq = ++this._lookupSeq;

    const isWord = isSingleWordSelection(cleaned);
    const lookupText = isWord ? normalizeWordToken(cleaned) : cleaned;
    const contextSentence = sanitizeExtractedText(String(options.contextSentence || '')).slice(0, 280);
    const lookupId = `lkp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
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
        id: lookupId,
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

    const pageRecord = (state.pdfDoc || state.activeFormat === 'EPUB') ? textExtractor.pageTextCache.get(state.currentPage) : null;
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
                id: lookupId,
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
              id: lookupId,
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
          if (!instantTranslated) {
            throw new AppError({
              category: ERROR_CATEGORIES.NETWORK_ERROR,
              code: 'INSTANT_TRANSLATION_UNAVAILABLE',
              message: 'Instant translation service did not return a translation.',
              userMessage: 'Translation unavailable right now (check connection or switch to Book-Grade AI).',
              fixHint: 'Check internet connectivity or switch to Book-Grade AI mode.'
            });
          }
          const elapsed = performance.now() - startTs;
          perfMonitor.recordTranslation(elapsed);

          return {
            english: lookupText,
            sourceText: lookupText,
            bangla: instantTranslated,
            translatedText: instantTranslated,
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

      if (!result.id) result.id = lookupId;
      await translationCache.setTranslation(cacheKey, result);
      state.currentLookup = result;
      state.history = [
        result,
        ...state.history.filter(
          (item) =>
            !(
              item.id === result.id ||
              (item.english.toLowerCase() === result.english.toLowerCase() &&
                item.sourceLanguage === result.sourceLanguage &&
                item.targetLanguage === result.targetLanguage)
            )
        )
      ].slice(0, 25);
      database.saveHistory(state.history).catch(() => {});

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
            if (state.currentLookup?.id === result.id) {
              eventBus.emit('lookup:result', { result, showTooltip: Boolean(rect) });
            }
          }
        });
      }

      const syncUpdatedLookup = async (updated) => {
        if (!updated) return;
        await translationCache.setTranslation(cacheKey, updated);

        // Single source of truth: update matching entry in Recent Lookups by ID (or key fallback)
        let historyChanged = false;
        state.history = state.history.map((item) => {
          const sameId = updated.id && item.id === updated.id;
          const sameKey =
            !sameId &&
            item.english?.toLowerCase() === updated.english?.toLowerCase() &&
            item.sourceLanguage === updated.sourceLanguage &&
            item.targetLanguage === updated.targetLanguage;
          if (!sameId && !sameKey) return item;
          historyChanged = true;
          return {
            ...item,
            id: updated.id || item.id,
            bangla: updated.bangla,
            translatedText: updated.translatedText || updated.bangla,
            nuance: updated.nuance ?? item.nuance,
            qcRecord: updated.qcRecord,
            qcStatus: updated.qcStatus
          };
        });
        if (historyChanged) {
          database.saveHistory(state.history).catch(() => {});
          eventBus.emit('history:updated', state.history);
        }

        // Also update Saved wordbook item if this lookup was already saved
        const savedMatch = state.savedWords.find(
          (w) =>
            (updated.id && w.lookupId === updated.id) ||
            (String(w.english || '').trim().toLowerCase() === String(updated.english || '').trim().toLowerCase() &&
              canonicalizeLanguageTag(w.targetLanguage || 'bn') === canonicalizeLanguageTag(updated.targetLanguage || 'bn'))
        );
        if (savedMatch) {
          savedMatch.bangla = updated.bangla;
          savedMatch.nuance = updated.nuance ?? savedMatch.nuance;
          savedMatch.qcStatus = updated.qcStatus;
          database.saveWordbookEntry(savedMatch).catch(() => {});
          eventBus.emit('saved:updated', state.savedWords);
        }
      };

      if (result.modeUsed === 'book-ai' && !isWord) {
        qualityController.reviewAsync(result, contextInfo, {
          onUpdated: async (updated) => {
            await syncUpdatedLookup(updated);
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
          await syncUpdatedLookup(result);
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
    if (!state.pdfDoc && state.activeFormat !== 'EPUB') {
      eventBus.emit('toast', 'Please open a PDF or EPUB book first');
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
      const extracted = await textExtractor.extractPage(state.pdfDoc, state.documentId || state.pdfName, pageNum, {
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
        const fullText = sanitizeExtractedText(String(extracted.text || '').trim());
        const startTs = performance.now();

        if (action === 'translate' && isSameSourceAndTarget(pageSourceLang, targetLanguage)) {
          data = {
            title: `Page ${pageNum} (${getLanguageDisplayName(pageSourceLang)})`,
            paragraphs: fullText.split(/\n{2,}/).filter(Boolean),
            sameLanguageNotice: true
          };
        } else if (forceInstant) {
          data = await this._buildInstantFallbackPageAi(action, pageNum, fullText, pageSourceLang, targetLanguage, depth);
        } else if (action === 'translate') {
          const guidance = buildProfileInstructions(state.translationProfile, state.literaryStyle, targetLanguage);
          const glossaryMatches = glossaryManager.findMatchingTerms(fullText, {
            sourceLanguage: pageSourceLang,
            targetLanguage,
            documentId: state.documentId
          });
          const glossNote = glossaryMatches.length
            ? `\nApproved Glossary:\n${glossaryMatches.map((g) => `- "${g.sourceTerm}" => "${g.targetTerm}"`).join('\n')}`
            : '';

          const chunks = chunkTextBySentences(fullText, 2400);
          if (chunks.length > 1) {
            eventBus.emit('toast', `Long page (${fullText.length.toLocaleString()} chars) split into ${chunks.length} sentence chunks for full translation.`);
            let title = '';
            const allParagraphs = [];

            for (let idx = 0; idx < chunks.length; idx++) {
              const part = chunks[idx];
              const isFirst = idx === 0;
              const resPart = await aiProvider.generateStructured({
                systemInstruction: `You are a celebrated literary translator translating into ${tgtName} [${targetLanguage}]. Silently repair obvious PDF extraction or OCR typos using surrounding narrative context (e.g., proper nouns, broken diacritics, misread letters) before translating into natural literary ${tgtName}. ${guidance}${glossNote}`,
                userPrompt: isFirst
                  ? `Translate chunk 1 of ${chunks.length} into natural, flowing ${tgtName} paragraphs. Return JSON with "title" (heading in ${tgtName}) and "paragraphs" (string array):\n\n${part}`
                  : `Continue translating chunk ${idx + 1} of ${chunks.length} seamlessly into ${tgtName} paragraphs. Return JSON with "paragraphs" (string array):\n\n${part}`,
                responseSchema: isFirst
                  ? {
                      type: 'OBJECT',
                      properties: {
                        title: { type: 'STRING' },
                        paragraphs: { type: 'ARRAY', items: { type: 'STRING' } }
                      },
                      required: ['paragraphs']
                    }
                  : {
                      type: 'OBJECT',
                      properties: { paragraphs: { type: 'ARRAY', items: { type: 'STRING' } } },
                      required: ['paragraphs']
                    },
                signal: ctrl.signal
              });

              if (reqSeq !== this._pageAiSeq) return null;
              if (isFirst && resPart.data?.title) title = resPart.data.title;
              const partParas = resPart.data?.paragraphs || [];
              if (!partParas.length) {
                throw new AppError({
                  category: ERROR_CATEGORIES.API_ERROR,
                  code: 'EMPTY_TRANSLATION_CHUNK',
                  message: `AI returned empty translation for chunk ${idx + 1}.`,
                  userMessage: 'Translation output was empty for part of the page. Please retry.'
                });
              }
              allParagraphs.push(...partParas);

              if (idx < chunks.length - 1) {
                eventBus.emit('pageAi:result', {
                  action,
                  pageNum,
                  sourceLanguage: pageSourceLang,
                  targetLanguage,
                  data: {
                    title,
                    chunkProgress: { current: idx + 1, total: chunks.length },
                    paragraphs: [...allParagraphs, `⏳ Translating chunk ${idx + 2}/${chunks.length} into ${tgtName}...`]
                  }
                });
              }
            }

            data = {
              title,
              chunkCount: chunks.length,
              paragraphs: allParagraphs
            };
          } else {
            const singleText = chunks[0] || fullText;
            const res = await aiProvider.generateStructured({
              systemInstruction: `You are a celebrated literary translator translating into ${tgtName} [${targetLanguage}]. Silently repair obvious PDF extraction or OCR typos using surrounding narrative context (e.g., proper nouns, broken diacritics, misread letters) before translating into natural literary ${tgtName}. ${guidance}${glossNote}`,
              userPrompt: `Translate this book page into natural, flowing ${tgtName} paragraphs. Return JSON with "title" (heading in ${tgtName}) and "paragraphs" (array of strings):\n\n${singleText}`,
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
          const vocabChunks = chunkTextBySentences(fullText, 8500);
          const vocabSample = vocabChunks[0] || fullText;
          if (vocabChunks.length > 1) {
            eventBus.emit('toast', `Long page (${fullText.length.toLocaleString()} chars): extracting key vocabulary from primary section.`);
          }
          const res = await aiProvider.generateStructured({
            systemInstruction: `Extract 6 to 8 challenging or expressive vocabulary terms from the page with accurate contextual meanings in ${tgtName} [${targetLanguage}].`,
            userPrompt: `Extract 6-8 key words/idioms from this page. Return JSON with "words": array of { "word", "pos", "meaning", "note" } where "meaning" and "note" are in ${tgtName}.\n\n${vocabSample}`,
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
          const summaryChunks = chunkTextBySentences(fullText, 8500);
          const summarySample = summaryChunks[0] || fullText;
          if (summaryChunks.length > 1) {
            eventBus.emit('toast', `Long page (${fullText.length.toLocaleString()} chars): summarizing opening ${summarySample.length.toLocaleString()} chars.`);
          }
          const res = await aiProvider.generateStructured({
            systemInstruction: `Create a ${isDetailed ? 'detailed' : 'concise'} single-page summary in natural ${tgtName} [${targetLanguage}]. Silently repair obvious PDF extraction or OCR typos using surrounding narrative context (e.g., proper nouns, broken diacritics, misread letters) before translating into natural literary ${tgtName}.`,
            userPrompt: `Summarize this single page in ${tgtName}. Return JSON with:
- "headline": 1-line title in ${tgtName}
- "mood": 1-2 word tone tag in ${tgtName}
- "overview": ${isDetailed ? '4-5 sentence overview' : '2-3 sentence overview'} in ${tgtName}
- "bullets": ${isDetailed ? '5-7 bullet takeaways' : '3-4 bullet takeaways'} in ${tgtName}
- "englishGist": 1-2 sentence gist in English
- "keyConcepts": 3-5 short topic tags

Page text:
${summarySample}`,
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

  async _buildInstantFallbackPageAi(action, pageNum, fullText, sourceLang, targetLang, depth) {
    const chunks = chunkTextBySentences(fullText, 380);
    const sentences = chunks.length ? chunks : [fullText.slice(0, 380)];

    if (action === 'translate') {
      const limited = sentences.slice(0, 8);
      if (sentences.length > limited.length) {
        eventBus.emit('toast', 'Instant mode translated opening sections; switch to Book-Grade AI for full long-page translation.');
      }
      const paragraphs = [];
      for (const ch of limited) {
        const tr = await fetchFreeCloudTranslation(ch, sourceLang, targetLang);
        if (tr) paragraphs.push(tr);
      }
      if (paragraphs.length === 0) {
        throw new AppError({
          category: ERROR_CATEGORIES.NETWORK_ERROR,
          code: 'INSTANT_PAGE_TRANSLATION_UNAVAILABLE',
          message: 'Instant page translation service returned no translated paragraphs.',
          userMessage: 'Instant translation unavailable right now. Check connection or switch to Book-Grade AI.'
        });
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
      const tokens = fullText.match(/[\p{L}]{4,}/gu) || [];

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
        } else if (words.length < 5 && t.length >= 5) {
          const tr = await fetchFreeCloudTranslation(t, sourceLang, targetLang);
          if (tr) words.push({ word: t, pos: 'word', meaning: tr, note: 'Extracted key term' });
        }
        if (words.length >= 7) break;
      }
      if (words.length === 0) {
        throw new AppError({
          category: ERROR_CATEGORIES.NETWORK_ERROR,
          code: 'INSTANT_VOCAB_UNAVAILABLE',
          message: 'Unable to translate vocabulary items in Instant mode.',
          userMessage: 'Instant vocabulary lookup unavailable right now. Switch to Book-Grade AI or check internet.'
        });
      }
      return { words, isFallback: true };
    }

    const pickCount = depth === 'detailed' ? 5 : 3;
    const picked = sentences.slice(0, pickCount);
    const overview = await fetchFreeCloudTranslation(picked.slice(0, 2).join(' ') || fullText.slice(0, 250), sourceLang, targetLang);
    const bullets = [];
    for (const s of picked) {
      const tr = await fetchFreeCloudTranslation(s, sourceLang, targetLang);
      if (tr) bullets.push(tr);
    }
    if (!overview && bullets.length === 0) {
      throw new AppError({
        category: ERROR_CATEGORIES.NETWORK_ERROR,
        code: 'INSTANT_SUMMARY_UNAVAILABLE',
        message: 'Instant summary service unavailable.',
        userMessage: 'Instant summary unavailable right now. Check connection or switch to Book-Grade AI.'
      });
    }

    return {
      headline: `Page ${pageNum} Summary (Instant Fallback)`,
      mood: depth === 'detailed' ? 'Detailed' : 'Concise',
      overview: overview || bullets[0] || '',
      bullets: bullets.length ? bullets : [overview],
      englishGist: picked[0] || fullText.slice(0, 180),
      keyConcepts: [],
      isFallback: true
    };
  }
}

export const translationManager = new TranslationManager();
