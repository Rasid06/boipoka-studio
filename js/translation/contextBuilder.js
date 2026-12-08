/**
 * BoiPoka Studio v13 — Surrounding Context & Glossary Context Builder
 * Extracts previous/following sentences and matching glossary constraints without sending the whole PDF.
 */

import { splitIntoSentences } from './chunkManager.js';

export function buildTranslationContext({
  selectedText,
  pageText = '',
  explicitContextSentence = '',
  sourceLanguage = 'en',
  targetLanguage = 'bn',
  glossaryMatches = [],
  documentTitle = ''
}) {
  const selected = String(selectedText || '').trim();
  let previousSentence = '';
  let currentParagraph = explicitContextSentence || '';
  let followingSentence = '';

  if (pageText && selected) {
    const sentences = splitIntoSentences(pageText);
    const lowerSel = selected.toLowerCase();
    const matchIdx = sentences.findIndex((s) => s.toLowerCase().includes(lowerSel));
    if (matchIdx !== -1) {
      if (matchIdx > 0) previousSentence = sentences[matchIdx - 1];
      if (!currentParagraph) currentParagraph = sentences[matchIdx];
      if (matchIdx + 1 < sentences.length) followingSentence = sentences[matchIdx + 1];
    }
  }

  const contextLines = [];
  if (documentTitle) contextLines.push(`Document: "${documentTitle}"`);
  contextLines.push(`Direction: ${sourceLanguage} -> ${targetLanguage}`);
  if (previousSentence) contextLines.push(`Previous sentence: "${previousSentence.slice(0, 200)}"`);
  if (currentParagraph) contextLines.push(`Containing sentence/context: "${currentParagraph.slice(0, 260)}"`);
  if (followingSentence) contextLines.push(`Following sentence: "${followingSentence.slice(0, 200)}"`);

  if (glossaryMatches.length > 0) {
    const termsList = glossaryMatches
      .map((g) => `"${g.sourceTerm}" => "${g.targetTerm}"${g.locked ? ' [LOCKED]' : ''}`)
      .join('; ');
    contextLines.push(`Approved Document Glossary (MUST follow consistently): ${termsList}`);
  }

  return {
    previousSentence,
    currentParagraph,
    followingSentence,
    glossaryMatches,
    formattedContext: contextLines.join('\n')
  };
}
