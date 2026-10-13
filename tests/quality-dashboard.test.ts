import { describe, expect, it } from 'vitest';
import { assignQualityPapersSchema } from '../src/modules/quality-assessment/quality.schemas.js';
import {
  calculatePaperCompletion,
  calculateReviewerCompletion,
  isResolutionFinal,
  paginate,
  summarizeProgress,
  toDecisionDto,
  type StoredAssessment,
} from '../src/modules/quality-assessment/quality-dashboard.js';

const criteria = [
  { id: 'c1', question: 'Clear aims?' },
  { id: 'c2', question: 'Clear findings?' },
  { id: 'c3', question: 'Rigorous analysis?' },
  { id: 'c4', question: 'Valid method?' },
];

const assessment = (scores: StoredAssessment['scores']): StoredAssessment => ({
  id: 'r1',
  reviewerId: 'r1',
  scores,
  totalScore: 0,
});

describe('quality assessment progress', () => {
  it('measures how many criteria a reviewer has scored', () => {
    expect(calculateReviewerCompletion(undefined, criteria)).toBe(0);
    expect(calculateReviewerCompletion(assessment({}), criteria)).toBe(0);
    expect(calculateReviewerCompletion(assessment({ c1: { score: 1 }, c2: { score: 0 } }), criteria)).toBe(50);
    expect(calculateReviewerCompletion(
      assessment({ c1: { score: 1 }, c2: { score: 0.5 }, c3: { score: 0 }, c4: { score: 1 } }),
      criteria,
    )).toBe(100);
  });

  it('ignores scores for criteria that are not part of the strategy', () => {
    expect(calculateReviewerCompletion(assessment({ legacy: { score: 2 } }), criteria)).toBe(0);
  });

  it('averages over assigned reviewers and treats a resolved paper as done', () => {
    expect(calculatePaperCompletion(false, [])).toBe(0);
    expect(calculatePaperCompletion(false, [100, 0])).toBe(50);
    expect(calculatePaperCompletion(false, [100, 100])).toBe(100);
    expect(calculatePaperCompletion(true, [0])).toBe(100);
  });

  it('only counts 0 and 1 as a final decision', () => {
    expect(isResolutionFinal({ finalDecision: 1 })).toBe(true);
    expect(isResolutionFinal({ finalDecision: 0 })).toBe(true);
    expect(isResolutionFinal({ finalDecision: '1' })).toBe(true);
    expect(isResolutionFinal({ finalDecision: 2 })).toBe(false);
    expect(isResolutionFinal(null)).toBe(false);
  });

  it('summarizes completed, in progress and not started items', () => {
    expect(summarizeProgress([100, 100, 40, 0])).toEqual({
      total: 4,
      completed: 2,
      inProgress: 1,
      notStarted: 1,
      completionPercentage: 50,
    });
    expect(summarizeProgress([])).toMatchObject({ total: 0, completionPercentage: 0 });
  });
});

describe('quality assessment dashboard shaping', () => {
  it('paginates and always reports at least one page', () => {
    expect(paginate([1, 2, 3, 4, 5], 2, 2)).toEqual({ items: [3, 4], pageNumber: 2, pageSize: 2, totalCount: 5, totalPages: 3 });
    expect(paginate([], 1, 20).totalPages).toBe(1);
  });

  it('adds the criterion question to each scored item', () => {
    const decision = toDecisionDto(
      'project-1',
      { id: 'r1', reviewerId: 'r1', scores: { c1: { score: 1, comment: 'ok' } }, totalScore: 1 },
      'paper-1',
      'Reviewer One',
      criteria,
    );

    expect(decision.id).toBe('project-1__paper-1__r1');
    expect(decision.reviewerName).toBe('Reviewer One');
    expect(decision.decisionItems[0]).toMatchObject({
      qualityCriterionId: 'c1',
      criterionQuestion: 'Clear aims?',
      value: 0, // 1 point is a "Yes", which the frontend encodes as 0
      comment: 'ok',
    });
  });
});

describe('quality assessment assignment request', () => {
  it('accepts the payload sent by the assign dialog', () => {
    const body = assignQualityPapersSchema.parse({
      body: { qualityAssessmentProcessId: 'qa_p1', userIds: ['u1', 'u2'], paperIds: ['paper-1'] },
    }).body;
    expect(body.userIds).toHaveLength(2);
  });

  it('rejects empty selections', () => {
    expect(() => assignQualityPapersSchema.parse({
      body: { qualityAssessmentProcessId: 'qa_p1', userIds: [], paperIds: ['paper-1'] },
    })).toThrow();
    expect(() => assignQualityPapersSchema.parse({
      body: { qualityAssessmentProcessId: 'qa_p1', userIds: ['u1'], paperIds: [] },
    })).toThrow();
  });
});
