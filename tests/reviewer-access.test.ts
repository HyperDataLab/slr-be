import { describe, expect, it } from 'vitest';
import { normalizeProjectRole } from '../src/middleware/role.middleware.js';
import { isReviewerAssigned } from '../src/modules/reviewer-access/reviewer-access.service.js';
import { evaluateScreeningConsensus, projectScreeningDecisions } from '../src/modules/screening/screening.service.js';

describe('canonical reviewer access policy', () => {
  it('normalizes legacy membership labels without preserving legacy write roles', () => {
    expect(normalizeProjectRole('ADMIN')).toBe('OWNER');
    expect(normalizeProjectRole('LECTURER')).toBe('VIEWER');
    expect(normalizeProjectRole('MEMBER')).toBe('VIEWER');
    expect(normalizeProjectRole('VIEWER')).toBe('VIEWER');
    expect(normalizeProjectRole('unknown')).toBeNull();
  });

  it('accepts a phase-specific assignment from the new collection shape', () => {
    expect(isReviewerAssigned('reviewer-1', 'QUALITY_ASSESSMENT', [
      { phase: 'QUALITY_ASSESSMENT', reviewerIds: ['reviewer-1', 'reviewer-2'] },
    ])).toBe(true);

    expect(isReviewerAssigned('reviewer-1', 'DATA_EXTRACTION', [
      { phase: 'QUALITY_ASSESSMENT', reviewerIds: ['reviewer-1'] },
    ])).toBe(false);
  });

  it('reads legacy reviewer/member IDs during the migration window', () => {
    expect(isReviewerAssigned('reviewer-1', 'SCREENING', [
      { paperId: 'paper-1', memberIds: ['reviewer-1', 'reviewer-2'] },
    ])).toBe(true);
    expect(isReviewerAssigned('reviewer-3', 'SCREENING', [
      { paperId: 'paper-1', reviewerIds: ['reviewer-1', 'reviewer-2'] },
    ])).toBe(false);
  });

  it('does not accept revoked or inactive assignments', () => {
    expect(isReviewerAssigned('reviewer-1', 'SCREENING', [
      { phase: 'SCREENING', reviewerIds: ['reviewer-1'], status: 'REVOKED' },
      { phase: 'SCREENING', reviewerIds: ['reviewer-1'], status: 'INACTIVE' },
    ])).toBe(false);
  });

  it('keeps double-blind screening deterministic for single votes, agreement, and conflict', () => {
    const decision = (reviewerId: string, value: 'INCLUDE' | 'EXCLUDE' | 'UNCERTAIN') => ({
      reviewerId,
      decision: value,
    } as any);

    expect(evaluateScreeningConsensus('IMPORTED', 'TITLE_ABSTRACT', [decision('r1', 'INCLUDE')]))
      .toEqual({ nextStatus: 'SCREENING_TITLE_ABSTRACT', isConflict: false });
    expect(evaluateScreeningConsensus('SCREENING_TITLE_ABSTRACT', 'TITLE_ABSTRACT', [
      decision('r1', 'INCLUDE'),
      decision('r2', 'INCLUDE'),
    ])).toEqual({ nextStatus: 'SCREENING_FULL_TEXT', isConflict: false });
    expect(evaluateScreeningConsensus('SCREENING_TITLE_ABSTRACT', 'TITLE_ABSTRACT', [
      decision('r1', 'INCLUDE'),
      decision('r2', 'EXCLUDE'),
    ])).toEqual({ nextStatus: 'SCREENING_TITLE_ABSTRACT', isConflict: true });
  });

  it('never exposes another reviewer decision through the screening projection', () => {
    const decisions = [
      { reviewerId: 'r1', decision: 'INCLUDE' },
      { reviewerId: 'r2', decision: 'EXCLUDE' },
    ] as any;
    expect(projectScreeningDecisions(decisions, 'REVIEWER', 'r1')).toEqual([decisions[0]]);
    expect(projectScreeningDecisions(decisions, 'VIEWER')).toEqual([]);
    expect(projectScreeningDecisions(decisions, 'OWNER')).toEqual(decisions);
  });
});
