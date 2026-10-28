import type { LocatedAiEvidence } from './paper-ai-analysis.types.js';

export type EvidenceMatchMethod = 'EXACT' | 'NORMALIZED' | 'ELLIPSIS_EXPANDED' | 'UNVERIFIED';

interface EvidenceInput {
  text: string;
  quote: string;
  section: string | null;
}

interface TokenSpan {
  value: string;
  start: number;
  end: number;
}

const MAX_EXPANDED_ELLIPSIS_CHARS = 800;

function tokens(text: string): TokenSpan[] {
  return Array.from(text.matchAll(/[\p{L}\p{N}]+/gu), (match) => ({
    value: match[0].normalize('NFKC').toLowerCase(),
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
}

function findTokenSequence(sourceTokens: TokenSpan[], quote: string, fromIndex = 0): { start: number; end: number; endTokenIndex: number } | null {
  const expected = tokens(quote).map((token) => token.value);
  if (expected.length < 2) return null;
  for (let index = fromIndex; index <= sourceTokens.length - expected.length; index += 1) {
    if (sourceTokens[index].value !== expected[0]) continue;
    let matches = true;
    for (let offset = 1; offset < expected.length; offset += 1) {
      if (sourceTokens[index + offset].value !== expected[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return {
        start: sourceTokens[index].start,
        end: sourceTokens[index + expected.length - 1].end,
        endTokenIndex: index + expected.length,
      };
    }
  }
  return null;
}

function sectionAt(sourceText: string, position: number, fallback: string | null): string | null {
  const headings = /^#{1,6}\s+(.+?)\s*#*\s*$/gm;
  let result: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = headings.exec(sourceText)) && match.index <= position) result = match[1].trim();
  return result ?? fallback;
}

function located(
  item: EvidenceInput,
  sourceText: string,
  start: number,
  end: number,
  method: EvidenceMatchMethod,
): LocatedAiEvidence {
  const quote = sourceText.slice(start, end);
  const actualSection = sectionAt(sourceText, start, item.section);
  const paragraph = Math.max(0, sourceText.slice(0, start).split(/\n{2,}/).length - 1);
  return {
    text: item.text,
    quote,
    section: actualSection,
    quote_is_exact: true,
    quote_match_method: method,
    source_location: { section: actualSection, paragraph, char_start: start, char_end: end },
  };
}

export function locateEvidence(item: EvidenceInput, sourceText: string): LocatedAiEvidence {
  const exactStart = sourceText.indexOf(item.quote);
  if (exactStart >= 0) return located(item, sourceText, exactStart, exactStart + item.quote.length, 'EXACT');

  const sourceTokens = tokens(sourceText);
  const normalizedMatch = findTokenSequence(sourceTokens, item.quote);
  if (normalizedMatch) return located(item, sourceText, normalizedMatch.start, normalizedMatch.end, 'NORMALIZED');

  const quoteSegments = item.quote.split(/(?:\.{3,}|…)/u).map((segment) => segment.trim()).filter(Boolean);
  if (quoteSegments.length > 1 && quoteSegments.every((segment) => tokens(segment).length >= 2)) {
    let fromIndex = 0;
    const matches: Array<{ start: number; end: number; endTokenIndex: number }> = [];
    for (const segment of quoteSegments) {
      const match = findTokenSequence(sourceTokens, segment, fromIndex);
      if (!match) break;
      matches.push(match);
      fromIndex = match.endTokenIndex;
    }
    if (matches.length === quoteSegments.length) {
      const start = matches[0].start;
      const end = matches[matches.length - 1].end;
      if (end - start <= MAX_EXPANDED_ELLIPSIS_CHARS && sectionAt(sourceText, start, item.section) === sectionAt(sourceText, end, item.section)) {
        return located(item, sourceText, start, end, 'ELLIPSIS_EXPANDED');
      }
    }
  }

  return {
    text: item.text,
    quote: item.quote,
    section: item.section,
    quote_is_exact: false,
    quote_match_method: 'UNVERIFIED',
    source_location: { section: item.section, paragraph: null },
  };
}
