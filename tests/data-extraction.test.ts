import { describe, expect, it } from 'vitest';
import { buildFieldConflicts, getExtractionStatus } from '../src/modules/data-extraction/extraction.service.js';

describe('data extraction consensus', () => {
  it('detects field-level conflicts instead of treating the record as one opaque blob', () => {
    const conflicts = buildFieldConflicts([
      { reviewerId: 'r1', values: { outcome: 'positive', year: 2024 } },
      { reviewerId: 'r2', values: { outcome: 'negative', year: 2024 } },
    ] as any);

    expect(Object.keys(conflicts)).toEqual(['outcome']);
    expect(conflicts.outcome.reviewerValues).toEqual({ r1: 'positive', r2: 'negative' });
  });

  it('moves records through submitted, awaiting-consensus, and resolved states', () => {
    expect(getExtractionStatus(1, {})).toBe('SUBMITTED');
    expect(getExtractionStatus(2, { outcome: {} })).toBe('AWAITING_CONSENSUS');
    expect(getExtractionStatus(2, {})).toBe('RESOLVED');
  });
});
