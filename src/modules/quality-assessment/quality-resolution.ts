import { BadRequestError } from '../../shared/errors/app-error.js';
import { isResolutionFinal } from './quality-dashboard.js';

/** Final verdict stored in `finalDecision`. */
export const HIGH_QUALITY = 1;
export const LOW_QUALITY = 0;

const ID_SEPARATOR = '__';

/** A paper has one resolution, kept on the paper. Updates carry only its id, so it names project and paper. */
export const buildResolutionId = (projectId: string, paperId: string): string =>
  [projectId, paperId].join(ID_SEPARATOR);

export const parseResolutionId = (resolutionId: string): { projectId: string; paperId: string } => {
  const index = resolutionId.indexOf(ID_SEPARATOR);
  const projectId = index > 0 ? resolutionId.slice(0, index) : '';
  const paperId = index > 0 ? resolutionId.slice(index + ID_SEPARATOR.length) : '';

  if (!projectId || !paperId) {
    throw new BadRequestError(`"${resolutionId}" is not a valid resolution id`, 'INVALID_RESOLUTION_ID');
  }
  return { projectId, paperId };
};

const round = (value: number): number => Math.round(value * 100) / 100;

/** The final score of a paper is the mean of its reviewers' scores. The client's `finalScore` is not used. */
export const averageScore = (totalScores: number[]): number =>
  totalScores.length === 0 ? 0 : round(totalScores.reduce((sum, value) => sum + value, 0) / totalScores.length);

export interface PassThreshold {
  score?: number | null;
  percentage?: number | null;
}

/** Minimum score needed for a high quality verdict, from either an absolute score or a share of the maximum. */
export const requiredScore = (maxScore: number, threshold: PassThreshold): number => {
  const hasScore = threshold.score != null;
  const hasPercentage = threshold.percentage != null;
  if (hasScore === hasPercentage) {
    throw new BadRequestError('Provide either a minimum score or a percentage', 'INVALID_THRESHOLD');
  }
  return hasScore ? Number(threshold.score) : round((Number(threshold.percentage) / 100) * maxScore);
};

export const decideByThreshold = (finalScore: number, required: number): typeof HIGH_QUALITY | typeof LOW_QUALITY =>
  finalScore >= required ? HIGH_QUALITY : LOW_QUALITY;

/** A paper can be resolved automatically only when every assigned reviewer has scored every criterion. */
export const isFullyAssessed = (reviewerCompletions: number[]): boolean =>
  reviewerCompletions.length >= 2 && reviewerCompletions.every((completion) => completion === 100);

export interface ReviewerCoverage {
  paperId: string;
  assignedReviewerIds: string[];
  completedReviewerIds: string[];
}

/** Papers cannot complete QA unless at least two assigned reviewers completed every criterion. */
export const papersMissingReviewerCoverage = (
  coverage: ReviewerCoverage[],
  minimumReviewers = 2,
): string[] => coverage
  .filter(({ assignedReviewerIds, completedReviewerIds }) =>
    new Set(assignedReviewerIds).size < minimumReviewers
    || new Set(completedReviewerIds).size < minimumReviewers)
  .map(({ paperId }) => paperId);

/** The phase can be completed once every included paper has a final verdict. */
export const unresolvedPaperIds = (papers: { id: string; data: { qualityResolution?: unknown } }[]): string[] =>
  papers
    .filter(({ data }) => !isResolutionFinal(data.qualityResolution as { finalDecision?: unknown } | undefined))
    .map(({ id }) => id);
