import { describe, expect, it } from 'vitest';
import {
  getReviewAssignmentId,
  normalizeReviewAssignmentPhase,
} from '../src/modules/review-assignments/review-assignments.types.js';

describe('phase-aware review assignments', () => {
  it('normalizes legacy numeric screening phases', () => {
    expect(normalizeReviewAssignmentPhase(1)).toBe('SCREENING_TITLE_ABSTRACT');
    expect(normalizeReviewAssignmentPhase(2)).toBe('SCREENING_FULL_TEXT');
    expect(normalizeReviewAssignmentPhase(3)).toBe('QUALITY_ASSESSMENT');
    expect(normalizeReviewAssignmentPhase(4)).toBe('DATA_EXTRACTION');
    expect(normalizeReviewAssignmentPhase('quality')).toBe('QUALITY_ASSESSMENT');
    expect(normalizeReviewAssignmentPhase('de')).toBe('DATA_EXTRACTION');
  });

  it('uses deterministic phase/paper IDs for idempotent writes', () => {
    expect(getReviewAssignmentId('SCREENING_TITLE_ABSTRACT', 'paper-1'))
      .toBe('SCREENING_TITLE_ABSTRACT_paper-1');
  });

  it('rejects unsupported phases', () => {
    expect(() => normalizeReviewAssignmentPhase('unknown')).toThrow('Unsupported review assignment phase');
  });
});
