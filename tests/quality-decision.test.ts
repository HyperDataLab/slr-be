import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  answerToPoints,
  buildDecisionId,
  calculateTotals,
  pointsToAnswer,
  parseDecisionId,
  prepareScores,
} from '../src/modules/quality-assessment/quality-decision.js';
import {
  createQualityDecisionSchema,
  updateQualityDecisionSchema,
} from '../src/modules/quality-assessment/quality.schemas.js';

const criteria = [
  { id: 'c1', weight: 1 },
  { id: 'c2', weight: 2 },
  { id: 'c3', weight: 1 },
];

describe('quality decision ids', () => {
  it('round-trips project, paper and reviewer', () => {
    const id = buildDecisionId('project1', 'paper1', 'reviewer_test_1');
    expect(parseDecisionId(id)).toEqual({ projectId: 'project1', paperId: 'paper1', reviewerId: 'reviewer_test_1' });
  });

  it('keeps a reviewer id that contains the separator', () => {
    expect(parseDecisionId('p__x__rev__ew').reviewerId).toBe('rev__ew');
  });

  it('rejects ids that are not scoped', () => {
    expect(() => parseDecisionId('reviewer_test_1')).toThrow();
    expect(() => parseDecisionId('p__paper')).toThrow();
    expect(() => parseDecisionId('__a__b')).toThrow();
  });
});

describe('quality answers', () => {
  // The frontend sends 0 = Yes, 1 = No, 2 = Unclear. Mixing these up would score a "Yes" as a "No".
  it('turns the frontend answer values into points', () => {
    expect(answerToPoints(0)).toBe(1); // Yes
    expect(answerToPoints(1)).toBe(0); // No
    expect(answerToPoints(2)).toBe(0.5); // Unclear
  });

  it('turns stored points back into the frontend answer values', () => {
    expect(pointsToAnswer(1)).toBe(0);
    expect(pointsToAnswer(0)).toBe(1);
    expect(pointsToAnswer(0.5)).toBe(2);
    expect(pointsToAnswer(2)).toBe(0); // legacy 0-2 scale, treated as Yes
  });

  it('round-trips every answer', () => {
    [0, 1, 2].forEach((answer) => expect(pointsToAnswer(answerToPoints(answer))).toBe(answer));
  });
});

describe('quality score preparation', () => {
  it('computes the weighted total on the server', () => {
    const result = prepareScores(
      [
        { qualityCriterionId: 'c1', value: 0 }, // Yes   -> 1 point  x weight 1
        { qualityCriterionId: 'c2', value: 2, comment: 'unclear' }, // Unclear -> 0.5 x weight 2
        { qualityCriterionId: 'c3', value: 1 }, // No    -> 0 points
      ],
      criteria,
    );

    expect(result.totalScore).toBe(2); // 1*1 + 0.5*2 + 0*1
    expect(result.maxScore).toBe(4);
    expect(result.scores.c1.score).toBe(1);
    expect(result.scores.c2).toEqual({ score: 0.5, comment: 'unclear' });
    expect(result.scores.c3.score).toBe(0);
  });

  it('keeps the highlight and omits empty comments', () => {
    const { scores } = prepareScores(
      [{ qualityCriterionId: 'c1', value: 0, comment: '', pdfHighlightCoordinates: '{"x":1}' }],
      criteria,
    );
    expect(scores.c1).toEqual({ score: 1, pdfHighlightCoordinates: '{"x":1}' });
  });

  it('stores source-bound evidence and rejects a forged quote hash', () => {
    const quote = 'The quality criterion is supported by this sentence.';
    const evidence = {
      criterionId: 'c1',
      quote,
      sourceAssetId: 'slr-system/projects/p1/papers/p1.md',
      sourceRevision: 'p1.md:revision-1',
      sourceHash: 'a'.repeat(64),
      startOffset: 10,
      endOffset: 10 + quote.length,
      quoteHash: createHash('sha256').update(quote).digest('hex'),
    };
    const { scores } = prepareScores([{ qualityCriterionId: 'c1', value: 0, evidence: [evidence] }], criteria);
    expect(scores.c1.evidence).toEqual([evidence]);
    expect(() => prepareScores([{
      qualityCriterionId: 'c1',
      value: 0,
      evidence: [{ ...evidence, quoteHash: 'b'.repeat(64) }],
    }], criteria)).toThrow(/quote hash/);
  });

  it('only accepts 0 (Yes), 1 (No) and 2 (Unclear)', () => {
    expect(() => prepareScores([{ qualityCriterionId: 'c1', value: 0.5 }], criteria)).toThrow(/Answer must be/);
    expect(() => prepareScores([{ qualityCriterionId: 'c1', value: 3 }], criteria)).toThrow();
    expect(() => prepareScores([{ qualityCriterionId: 'c1', value: -1 }], criteria)).toThrow();
  });

  it('rejects criteria that do not belong to the project and repeated criteria', () => {
    expect(() => prepareScores([{ qualityCriterionId: 'zzz', value: 0 }], criteria)).toThrow(/Unknown criteria/);
    expect(() => prepareScores([
      { qualityCriterionId: 'c1', value: 0 },
      { qualityCriterionId: 'c1', value: 1 },
    ], criteria)).toThrow(/more than once/);
  });

  it('recomputes totals when part of a decision changes', () => {
    expect(calculateTotals({ c1: { score: 1 }, c2: { score: 1 } }, criteria)).toEqual({ totalScore: 3, maxScore: 4 });
    expect(calculateTotals({}, criteria)).toEqual({ totalScore: 0, maxScore: 4 });
  });
});

describe('quality decision requests', () => {
  const item = { qualityCriterionId: 'c1', value: 0, comment: null, pdfHighlightCoordinates: null };

  it('accepts what the reviewer panel sends', () => {
    const body = createQualityDecisionSchema.parse({
      body: { paperId: 'p1', qualityAssessmentProcessId: 'qa_proj', notes: null, decisionItems: [item] },
    }).body;
    expect(body.decisionItems).toHaveLength(1);
  });

  it('requires at least one scored criterion and a known answer value', () => {
    expect(() => createQualityDecisionSchema.parse({
      body: { paperId: 'p1', qualityAssessmentProcessId: 'qa_proj', decisionItems: [] },
    })).toThrow();
    expect(() => createQualityDecisionSchema.parse({
      body: { paperId: 'p1', qualityAssessmentProcessId: 'qa_proj', decisionItems: [{ ...item, value: 3 }] },
    })).toThrow();
  });

  it('accepts an update with item ids from the previous response', () => {
    const parsed = updateQualityDecisionSchema.parse({
      params: { id: 'proj__p1__r1' },
      body: { notes: 'later', decisionItems: [{ ...item, id: null }] },
    });
    expect(parsed.body.decisionItems[0].qualityCriterionId).toBe('c1');
  });
});
