import { describe, expect, it } from 'vitest';
import {
  averageScore,
  buildResolutionId,
  decideByThreshold,
  isFullyAssessed,
  papersMissingReviewerCoverage,
  parseResolutionId,
  requiredScore,
} from '../src/modules/quality-assessment/quality-resolution.js';
import {
  autoResolveQualitySchema,
  createQualityResolutionSchema,
  updateQualityResolutionSchema,
} from '../src/modules/quality-assessment/quality.schemas.js';

describe('quality resolution ids', () => {
  it('round-trips project and paper', () => {
    expect(parseResolutionId(buildResolutionId('project1', 'paper1'))).toEqual({ projectId: 'project1', paperId: 'paper1' });
  });

  it('rejects ids without a project scope', () => {
    expect(() => parseResolutionId('paper1')).toThrow();
    expect(() => parseResolutionId('__paper1')).toThrow();
    expect(() => parseResolutionId('project1__')).toThrow();
  });
});

describe('quality resolution scoring', () => {
  it('averages reviewer scores and handles no scores', () => {
    expect(averageScore([2, 1])).toBe(1.5);
    expect(averageScore([1, 1, 0.5])).toBe(0.83);
    expect(averageScore([])).toBe(0);
  });

  it('derives the pass mark from a percentage or an absolute score', () => {
    expect(requiredScore(12, { percentage: 70 })).toBe(8.4);
    expect(requiredScore(12, { score: 9, percentage: null })).toBe(9);
    expect(requiredScore(4, { percentage: 0 })).toBe(0);
  });

  it('needs exactly one of score and percentage', () => {
    expect(() => requiredScore(12, {})).toThrow();
    expect(() => requiredScore(12, { score: 5, percentage: 50 })).toThrow();
  });

  it('marks a paper high quality when it reaches the pass mark', () => {
    expect(decideByThreshold(8.4, 8.4)).toBe(1);
    expect(decideByThreshold(9, 8.4)).toBe(1);
    expect(decideByThreshold(8.39, 8.4)).toBe(0);
  });

  it('auto-resolves only papers every assigned reviewer has completed', () => {
    expect(isFullyAssessed([100, 100])).toBe(true);
    expect(isFullyAssessed([100])).toBe(false);
    expect(isFullyAssessed([100, 50])).toBe(false);
    expect(isFullyAssessed([100, 0])).toBe(false);
    expect(isFullyAssessed([])).toBe(false);
  });

  it('requires two completed reviewer assessments for each paper', () => {
    expect(papersMissingReviewerCoverage([
      { paperId: 'complete', assignedReviewerIds: ['r1', 'r2'], completedReviewerIds: ['r1', 'r2'] },
      { paperId: 'one-reviewer', assignedReviewerIds: ['r1'], completedReviewerIds: ['r1'] },
      { paperId: 'partial', assignedReviewerIds: ['r1', 'r2'], completedReviewerIds: ['r1'] },
    ])).toEqual(['one-reviewer', 'partial']);
  });
});

describe('quality resolution requests', () => {
  it('accepts the panel payload, including the placeholder finalScore it sends', () => {
    const body = createQualityResolutionSchema.parse({
      body: { qualityAssessmentProcessId: 'qa_p1', paperId: 'paper1', finalDecision: 1, finalScore: 0, resolutionNotes: '' },
    }).body;
    expect(body.finalDecision).toBe(1);
  });

  it('only allows 0 (low) and 1 (high) as the verdict', () => {
    expect(() => createQualityResolutionSchema.parse({
      body: { qualityAssessmentProcessId: 'qa_p1', paperId: 'paper1', finalDecision: 2 },
    })).toThrow();
    expect(() => updateQualityResolutionSchema.parse({
      params: { id: 'p1__paper1' },
      body: { finalDecision: 0.5 },
    })).toThrow();
  });

  it('requires exactly one auto-resolve threshold', () => {
    expect(autoResolveQualitySchema.parse({ body: { qualityAssessmentProcessId: 'qa_p1', score: null, percentage: 70 } }).body.percentage).toBe(70);
    expect(autoResolveQualitySchema.parse({ body: { qualityAssessmentProcessId: 'qa_p1', score: 6, percentage: null } }).body.score).toBe(6);
    expect(() => autoResolveQualitySchema.parse({ body: { qualityAssessmentProcessId: 'qa_p1' } })).toThrow();
    expect(() => autoResolveQualitySchema.parse({ body: { qualityAssessmentProcessId: 'qa_p1', score: 5, percentage: 50 } })).toThrow();
    expect(() => autoResolveQualitySchema.parse({ body: { qualityAssessmentProcessId: 'qa_p1', percentage: 120 } })).toThrow();
  });
});
