/**
 * BoiPoka Studio v13 — Provider-Independent AI & Capability Service
 */

import { DEFAULT_USER_SETTINGS } from '../config/appConfig.js';
import { stateManager } from '../core/stateManager.js';
import { getRegistryEntry } from '../config/languageRegistry.js';
import { normalizeModelId } from '../utils/helpers.js';
import { apiClient } from './apiClient.js';

export class AiProvider {
  getActiveModel() {
    const state = stateManager.getState();
    if (state.model === 'custom') {
      return normalizeModelId(state.customModel) || DEFAULT_USER_SETTINGS.model;
    }
    return normalizeModelId(state.model) || DEFAULT_USER_SETTINGS.model;
  }

  /**
   * Truthfully check whether a source -> target pair is supported in the selected mode.
   */
  checkPairCapability(sourceTag, targetTag, mode = 'book-ai') {
    const tgtEntry = getRegistryEntry(targetTag);
    const srcEntry = sourceTag && sourceTag !== 'auto' && sourceTag !== 'mixed' && sourceTag !== 'und'
      ? getRegistryEntry(sourceTag)
      : null;

    if (!tgtEntry) {
      return {
        supported: false,
        reason: `Unsupported target language tag: "${targetTag}".`
      };
    }

    if (mode === 'basic') {
      if (!tgtEntry.translationSupport?.instantCloud) {
        return {
          supported: false,
          reason: `Instant cloud translation does not support ${tgtEntry.englishName}. Switch to Book-Grade AI mode.`
        };
      }
      if (srcEntry && !srcEntry.translationSupport?.instantCloud) {
        return {
          supported: false,
          reason: `Instant cloud translation does not support ${srcEntry.englishName} as source. Switch to Book-Grade AI mode.`
        };
      }
      return { supported: true, mode: 'basic' };
    }

    // Book-Grade AI mode uses server-configured Gemini LLM
    const backend = stateManager.getState().backendStatus;
    if (backend && backend.available === false) {
      return {
        supported: true,
        requiresBackend: true,
        note: 'Backend proxy offline — start server or switch to Instant mode.'
      };
    }

    return {
      supported: true,
      mode: 'book-ai',
      provider: backend?.provider || 'gemini',
      model: this.getActiveModel()
    };
  }

  async generateStructured({
    systemInstruction = '',
    userPrompt = '',
    responseSchema = null,
    temperature = 0.25,
    thinkingSpeed = null,
    model = null,
    signal = null
  }) {
    const state = stateManager.getState();
    const targetModel = normalizeModelId(model || this.getActiveModel());
    const speed = thinkingSpeed || state.thinkingSpeed || 'fast';

    const res = await apiClient.generate(
      {
        model: targetModel,
        thinkingSpeed: speed,
        systemInstruction,
        userPrompt,
        responseSchema,
        temperature
      },
      signal
    );

    return {
      data: res.data ?? null,
      text: res.text ?? '',
      model: res.model || targetModel,
      provider: res.provider || state.backendStatus?.provider || 'gemini',
      latencyMs: res.latencyMs || 0
    };
  }

  async generateStructuredStream(
    {
      systemInstruction = '',
      userPrompt = '',
      responseSchema = null,
      temperature = 0.25,
      thinkingSpeed = null,
      model = null,
      signal = null
    },
    onChunk = null
  ) {
    // Allow subclasses or test doubles overriding generateStructured to work seamlessly
    if (this.generateStructured !== AiProvider.prototype.generateStructured) {
      return this.generateStructured({
        systemInstruction,
        userPrompt,
        responseSchema,
        temperature,
        thinkingSpeed,
        model,
        signal
      });
    }

    const state = stateManager.getState();
    const targetModel = normalizeModelId(model || this.getActiveModel());
    const speed = thinkingSpeed || state.thinkingSpeed || 'fast';

    const payload = {
      model: targetModel,
      thinkingSpeed: speed,
      systemInstruction,
      userPrompt,
      responseSchema,
      temperature
    };

    const res =
      typeof apiClient.streamGenerate === 'function'
        ? await apiClient.streamGenerate(payload, onChunk, signal)
        : await apiClient.generate(payload, signal);

    return {
      data: res.data ?? null,
      text: res.text ?? '',
      model: res.model || targetModel,
      provider: res.provider || state.backendStatus?.provider || 'gemini',
      latencyMs: res.latencyMs || 0
    };
  }

  /**
   * Multilingual AI language detection fallback supporting all 24 canonical BCP 47 tags.
   */
  async detectLanguage(text, signal = null) {
    const sample = String(text || '').slice(0, 700);
    const res = await this.generateStructured({
      systemInstruction:
        'Identify the language of the text using a canonical BCP 47 tag from: en, fr, ar, es, pt, de, zgh, tzm, kab, sw, sr-Latn, sr-Cyrl, hr, bs, ru, ms, id, it, zh-Hans, zh-Hant, nl, fa, qu, ta, tr, ro, el, hi, bn, ja, or "mixed" if multiple languages appear, or "und" if impossible to determine. Never guess without evidence. Return JSON only.',
      userPrompt: `Text: "${sample}"`,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          language: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
          uncertain: { type: 'BOOLEAN' }
        },
        required: ['language']
      },
      temperature: 0.1,
      thinkingSpeed: 'fast',
      signal
    });
    return res.data;
  }

  async analyzeBookImage({
    imageBase64,
    mimeType = 'image/jpeg',
    targetLanguage = 'bn',
    targetLanguageName = 'Bangla (বাংলা)',
    model = null,
    signal = null
  }) {
    const state = stateManager.getState();
    const targetModel = normalizeModelId(model || this.getActiveModel());
    const res = await apiClient.generateVision(
      {
        model: targetModel,
        mimeType,
        imageBase64,
        targetLanguage,
        targetLanguageName
      },
      signal
    );
    return {
      data: res.data ?? null,
      text: res.text ?? '',
      model: res.model || targetModel,
      provider: res.provider || state.backendStatus?.provider || 'gemini',
      latencyMs: res.latencyMs || 0
    };
  }
}

export const aiProvider = new AiProvider();
