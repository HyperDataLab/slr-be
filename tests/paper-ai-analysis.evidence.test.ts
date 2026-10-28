import { describe, expect, it } from 'vitest';
import { locateEvidence } from '../src/modules/paper-ai-analysis/paper-ai-analysis.evidence.js';

describe('locateEvidence', () => {
  it('keeps an exact source quotation and records its character range', () => {
    const source = '## Methods\n\nThe original sentence is copied exactly.';
    const quote = 'The original sentence is copied exactly.';

    const result = locateEvidence({ text: 'summary', quote, section: null }, source);

    expect(result.quote).toBe(quote);
    expect(result.quote_is_exact).toBe(true);
    expect(result.quote_match_method).toBe('EXACT');
    expect(source.slice(result.source_location.char_start, result.source_location.char_end)).toBe(quote);
    expect(result.source_location.section).toBe('Methods');
  });

  it('canonicalizes punctuation and spacing variants to the original source span', () => {
    const source = '## Methods\n\nThe resource-constrained node reduces energy use.';
    const generatedQuote = 'The resource constrained node reduces energy use';

    const result = locateEvidence({ text: 'summary', quote: generatedQuote, section: null }, source);

    expect(result.quote).toBe('The resource-constrained node reduces energy use');
    expect(result.quote_is_exact).toBe(true);
    expect(result.quote_match_method).toBe('NORMALIZED');
    expect(source.slice(result.source_location.char_start, result.source_location.char_end)).toBe(result.quote);
  });

  it('expands omitted passages only when both exact fragments occur in order nearby', () => {
    const source = '## Results\n\nThe method reduces energy use while preserving throughput.';
    const generatedQuote = 'The method reduces energy use ... preserving throughput.';

    const result = locateEvidence({ text: 'summary', quote: generatedQuote, section: null }, source);

    expect(result.quote).toBe('The method reduces energy use while preserving throughput');
    expect(result.quote_is_exact).toBe(true);
    expect(result.quote_match_method).toBe('ELLIPSIS_EXPANDED');
    expect(source.slice(result.source_location.char_start, result.source_location.char_end)).toBe(result.quote);
  });

  it('leaves a paraphrase unmatched instead of inventing a source quotation', () => {
    const source = '## Results\n\nEnergy consumption fell modestly in the small test.';
    const generatedQuote = 'The novel scheme guarantees security in every situation.';

    const result = locateEvidence({ text: 'summary', quote: generatedQuote, section: null }, source);

    expect(result.quote).toBe(generatedQuote);
    expect(result.quote_is_exact).toBe(false);
    expect(result.quote_match_method).toBe('UNVERIFIED');
    expect(result.source_location.char_start).toBeUndefined();
  });

  it('recognizes the Unicode ellipsis character', () => {
    const source = '## Results\n\nThe method reduces energy use while preserving throughput.';
    const result = locateEvidence({ text: 'summary', quote: 'The method reduces energy use … preserving throughput.', section: null }, source);

    expect(result.quote).toBe('The method reduces energy use while preserving throughput');
    expect(result.quote_match_method).toBe('ELLIPSIS_EXPANDED');
  });
});
