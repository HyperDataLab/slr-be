import { BadRequestError } from '../../shared/errors/app-error.js';
import { validateQualityEvidence } from './quality-evidence.js';
import type { QualityEvidence } from './quality.types.js';

/**
 * Wire value of one answer, as the frontend sends and expects it (inherited from the .NET contract):
 * 0 = Yes, 1 = No, 2 = Unclear. Scoring works on points instead: Yes = 1, Unclear = 0.5, No = 0.
 */
export const ANSWER_YES = 0;
export const ANSWER_NO = 1;
export const ANSWER_UNCLEAR = 2;
export const ALLOWED_ANSWERS = [ANSWER_YES, ANSWER_NO, ANSWER_UNCLEAR] as const;

export const answerToPoints = (answer: number): number => {
  if (answer === ANSWER_YES) return 1;
  if (answer === ANSWER_UNCLEAR) return 0.5;
  return 0;
};

/** Points back to the wire value. Unknown legacy scores fall to the nearest answer. */
export const pointsToAnswer = (points: number): number => {
  if (points >= 1) return ANSWER_YES;
  if (points <= 0) return ANSWER_NO;
  return ANSWER_UNCLEAR;
};

const ID_SEPARATOR = '__';

/**
 * A decision lives at `papers/{paperId}/qualityAssessments/{reviewerId}`. Update requests carry only
 * the decision id, so the id embeds the project and paper it belongs to.
 */
export const buildDecisionId = (projectId: string, paperId: string, reviewerId: string): string =>
  [projectId, paperId, reviewerId].join(ID_SEPARATOR);

export const parseDecisionId = (decisionId: string): { projectId: string; paperId: string; reviewerId: string } => {
  const first = decisionId.indexOf(ID_SEPARATOR);
  const second = first === -1 ? -1 : decisionId.indexOf(ID_SEPARATOR, first + ID_SEPARATOR.length);
  const projectId = first > 0 ? decisionId.slice(0, first) : '';
  const paperId = second > first ? decisionId.slice(first + ID_SEPARATOR.length, second) : '';
  const reviewerId = second > 0 ? decisionId.slice(second + ID_SEPARATOR.length) : '';

  if (!projectId || !paperId || !reviewerId) {
    throw new BadRequestError(`"${decisionId}" is not a valid decision id`, 'INVALID_DECISION_ID');
  }
  return { projectId, paperId, reviewerId };
};

export interface DecisionItemInput {
  qualityCriterionId: string;
  value: number;
  comment?: string | null;
  pdfHighlightCoordinates?: string | null;
  evidence?: QualityEvidence[] | null;
}

export interface WeightedCriterion {
  id: string;
  weight: number;
}

export interface StoredScore {
  score: number;
  comment?: string;
  pdfHighlightCoordinates?: string;
  evidence?: QualityEvidence[];
}

const round = (value: number): number => Math.round(value * 100) / 100;

/**
 * Checks the submitted items against the project's criteria and computes the totals. The client never
 * sends a total: it is the weighted sum of the scores, out of the weighted sum of all criteria.
 */
export const prepareScores = (items: DecisionItemInput[], criteria: WeightedCriterion[]) => {
  const weights = new Map(criteria.map((criterion) => [criterion.id, criterion.weight]));

  const seen = new Set<string>();
  const unknown: string[] = [];
  const scores: Record<string, StoredScore> = {};

  for (const item of items) {
    if (!weights.has(item.qualityCriterionId)) {
      unknown.push(item.qualityCriterionId);
      continue;
    }
    if (seen.has(item.qualityCriterionId)) {
      throw new BadRequestError(`Criterion ${item.qualityCriterionId} is scored more than once`, 'DUPLICATE_CRITERION');
    }
    if (!ALLOWED_ANSWERS.includes(item.value as (typeof ALLOWED_ANSWERS)[number])) {
      throw new BadRequestError('Answer must be 0 (Yes), 1 (No) or 2 (Unclear)', 'INVALID_SCORE');
    }
    item.evidence?.forEach((evidence) => validateQualityEvidence(evidence, item.qualityCriterionId));
    seen.add(item.qualityCriterionId);
    scores[item.qualityCriterionId] = {
      score: answerToPoints(item.value),
      ...(item.comment ? { comment: item.comment } : {}),
      ...(item.pdfHighlightCoordinates ? { pdfHighlightCoordinates: item.pdfHighlightCoordinates } : {}),
      ...(item.evidence?.length ? { evidence: item.evidence } : {}),
    };
  }

  if (unknown.length > 0) {
    throw new BadRequestError(`Unknown criteria: ${unknown.join(', ')}`, 'UNKNOWN_CRITERION');
  }

  return { scores, ...calculateTotals(scores, criteria) };
};

export const calculateTotals = (scores: Record<string, { score?: number }>, criteria: WeightedCriterion[]) => {
  const totalScore = criteria.reduce((sum, criterion) => sum + (Number(scores[criterion.id]?.score) || 0) * criterion.weight, 0);
  const maxScore = criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
  return { totalScore: round(totalScore), maxScore: round(maxScore) };
};
