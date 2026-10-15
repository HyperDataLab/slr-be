import { describe, expect, it } from 'vitest';
import {
  normalizeOpenAlexTextResult,
  openAlexTextInputSchema,
  OPENALEX_TEXT_MAX_SERIALIZED_RESULT_BYTES,
} from '../src/modules/picoc-wizard/openalex-text.schemas.js';

describe('OpenAlex text schemas', () => {
  it('trims and enforces the combined 20 to 2000 character input boundary', () => {
    expect(openAlexTextInputSchema.safeParse({ title: ' 12345678901234567890 ' }).success).toBe(true);
    expect(openAlexTextInputSchema.safeParse({ title: `${'😀'.repeat(1000)}${'x'.repeat(20)}` }).success).toBe(true);
    expect(openAlexTextInputSchema.safeParse({ title: `a${' '.repeat(30)}b` }).success).toBe(false);
    expect(openAlexTextInputSchema.safeParse({ title: `abcdefghij${' '.repeat(20)}klmnopqrst` }).success).toBe(true);
    expect(openAlexTextInputSchema.safeParse({ title: 'x'.repeat(1999), abstract: 'y' }).success).toBe(true);
    expect(openAlexTextInputSchema.safeParse({ title: 'x'.repeat(19) }).success).toBe(false);
    expect(openAlexTextInputSchema.safeParse({ title: 'x'.repeat(2000), abstract: 'y' }).success).toBe(false);
  });

  it('rejects unknown input keys and individually oversized strings', () => {
    expect(openAlexTextInputSchema.safeParse({ title: 'x'.repeat(20), extra: true }).success).toBe(false);
    expect(openAlexTextInputSchema.safeParse({ title: 'x'.repeat(2001) }).success).toBe(false);
  });

  it('normalizes primary topic hierarchy, ordered alternatives, keyword labels, and bounded scores', () => {
    const result = normalizeOpenAlexTextResult({
      primary_topic: {
        id: 'https://openalex.org/T1', display_name: 'Primary', score: 0.91,
        subfield: { id: 'https://openalex.org/subfields/1', display_name: 'Subfield' },
        field: { id: 'https://openalex.org/fields/1', display_name: 'Field' },
        domain: { id: 'https://openalex.org/domains/1', display_name: 'Domain' },
      },
      topics: [{ id: 'https://openalex.org/T1', display_name: 'Primary', score: 0.91 }],
      keywords: [{ id: 'https://openalex.org/keywords/example', display_name: 'example', score: 0.8 }],
      meta: { note: '  classifier note  ' },
    });

    expect(result.primaryTopic).toMatchObject({ label: 'Primary', subfield: { label: 'Subfield' }, field: { label: 'Field' }, domain: { label: 'Domain' } });
    expect(result.topics[0].score).toBe(0.91);
    expect(result.keywords).toEqual([{ id: 'https://openalex.org/keywords/example', label: 'example', score: 0.8 }]);
    expect(result.providerNote).toBe('classifier note');
  });

  it('accepts empty topics and keywords when the provider supplies a note', () => {
    expect(normalizeOpenAlexTextResult({ topics: [], keywords: [], meta: { note: 'Insufficient detail' } })).toMatchObject({
      primaryTopic: null,
      topics: [],
      keywords: [],
      providerNote: 'Insufficient detail',
    });
  });

  it('rejects malformed provider payloads, out-of-range scores, and overlarge normalized documents', () => {
    expect(() => normalizeOpenAlexTextResult({ topics: [{ id: 'T1' }] })).toThrow();
    expect(() => normalizeOpenAlexTextResult({ keywords: [{ id: 'K1', display_name: 'Keyword', score: 1.01 }] })).toThrow();
    const largeTopic = {
      id: 'i'.repeat(500), display_name: 'l'.repeat(500),
      subfield: { id: 'i'.repeat(500), display_name: 'l'.repeat(500) },
      field: { id: 'i'.repeat(500), display_name: 'l'.repeat(500) },
      domain: { id: 'i'.repeat(500), display_name: 'l'.repeat(500) },
    };
    expect(OPENALEX_TEXT_MAX_SERIALIZED_RESULT_BYTES).toBe(128 * 1024);
    expect(() => normalizeOpenAlexTextResult({ topics: Array.from({ length: 100 }, () => largeTopic) })).toThrow(/size limit/);
  });
});
