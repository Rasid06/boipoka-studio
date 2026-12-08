/**
 * BoiPoka Studio v13 — Server AI Provider Registry
 * Abstracts the active AI provider so routes do not depend directly on one vendor.
 */

import { GeminiServerService } from './geminiService.js';

export function createAiProvider(config = {}) {
  const providerName = String(config.provider || process.env.AI_PROVIDER || 'gemini').toLowerCase();
  if (providerName === 'gemini') {
    return {
      name: 'gemini',
      service: new GeminiServerService(config)
    };
  }
  // Default fallback to Gemini provider
  return {
    name: 'gemini',
    service: new GeminiServerService(config)
  };
}
