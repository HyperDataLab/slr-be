import { describe, expect, it } from 'vitest';
import { calculateQualityConsensus } from '../src/modules/quality-assessment/quality.service.js';

const assessment = (reviewerId: string, totalScore: number, scores: Record<string, { score: number }>) => ({
  id: reviewerId,
  projectId: 'project-1',
  paperId: 'paper-1',
  reviewerId,
  scores,
  totalScore,
  status: 'SUBMITTED',
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
} as any);

describe('quality assessment consensus', () => {
  it('keeps one assessment pending', () => {
    expect(calculateQualityConsensus([assessment('r1', 2, { a: { score: 2 } })])).toEqual({ status: 'PENDING' });
  });

  it('auto-resolves equal reviewer assessments', () => {
    expect(calculateQualityConsensus([
      assessment('r1', 2, { a: { score: 2 }, b: { score: 0 } }),
      assessment('r2', 2, { b: { score: 0 }, a: { score: 2 } }),
    ])).toMatchObject({ status: 'RESOLVED', totalScore: 2 });
  });

  it('flags different assessments for owner resolution', () => {
    expect(calculateQualityConsensus([
      assessment('r1', 2, { a: { score: 2 } }),
      assessment('r2', 1, { a: { score: 1 } }),
    ])).toEqual({ status: 'AWAITING_CONSENSUS' });
  });
});
