import { buildDecisionId, pointsToAnswer } from './quality-decision.js';
import type { QualityEvidence } from './quality.types.js';

/** Pure builders for the Quality Assessment dashboards. No I/O here so they can be unit tested. */

export interface CriterionRef {
  id: string;
  question: string;
}

export interface StoredAssessment {
  id: string;
  reviewerId: string;
  reviewerName?: string;
  scores: Record<string, { score?: number; comment?: string; pdfHighlightCoordinates?: string; evidence?: QualityEvidence[] }>;
  totalScore: number;
  notes?: string;
}

export interface ProgressCounts {
  total: number;
  completed: number;
  inProgress: number;
  notStarted: number;
}

const percent = (part: number, whole: number): number =>
  whole > 0 ? Math.round((part / whole) * 100) : 0;

/** Share of the project's criteria this reviewer has scored on a paper (0 when nothing is submitted). */
export const calculateReviewerCompletion = (
  assessment: StoredAssessment | undefined,
  criteria: CriterionRef[],
): number => {
  if (!assessment) return 0;
  const scored = criteria.filter((criterion) => assessment.scores[criterion.id]?.score != null).length;
  return percent(scored, criteria.length);
};

/** A resolved paper is done; otherwise progress is the average over the reviewers assigned to it. */
export const calculatePaperCompletion = (isResolved: boolean, reviewerCompletions: number[]): number => {
  if (isResolved) return 100;
  if (reviewerCompletions.length === 0) return 0;
  const sum = reviewerCompletions.reduce((total, value) => total + value, 0);
  return Math.round(sum / reviewerCompletions.length);
};

export const isResolutionFinal = (resolution: { finalDecision?: unknown } | null | undefined): boolean => {
  const decision = resolution?.finalDecision;
  return decision === 0 || decision === 1 || decision === '0' || decision === '1';
};

export const summarizeProgress = (completions: number[]): ProgressCounts & { completionPercentage: number } => {
  const completed = completions.filter((value) => value === 100).length;
  const inProgress = completions.filter((value) => value > 0 && value < 100).length;
  return {
    total: completions.length,
    completed,
    inProgress,
    notStarted: completions.length - completed - inProgress,
    completionPercentage: percent(completed, completions.length),
  };
};

export const paginate = <T>(items: T[], pageNumber: number, pageSize: number) => {
  const start = (pageNumber - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    pageNumber,
    pageSize,
    totalCount: items.length,
    totalPages: Math.max(1, Math.ceil(items.length / pageSize)),
  };
};

export const toDecisionDto = (
  projectId: string,
  assessment: StoredAssessment,
  paperId: string,
  reviewerName: string,
  criteria: CriterionRef[],
) => {
  const questions = new Map(criteria.map((criterion) => [criterion.id, criterion.question]));
  return {
    id: buildDecisionId(projectId, paperId, assessment.reviewerId),
    reviewerId: assessment.reviewerId,
    reviewerName,
    paperId,
    score: Number(assessment.totalScore) || 0,
    notes: assessment.notes ?? null,
    decisionItems: Object.entries(assessment.scores).map(([criterionId, value]) => ({
      id: null,
      qualityCriterionId: criterionId,
      criterionQuestion: questions.get(criterionId) ?? null,
      value: pointsToAnswer(Number(value.score) || 0),
      comment: value.comment || null,
      pdfHighlightCoordinates: value.pdfHighlightCoordinates ?? null,
      evidence: value.evidence ?? [],
    })),
  };
};

/** Bibliographic part of a QA paper row, in the shape the frontend `Paper` type expects. */
export const toQaPaperBase = (paper: any) => ({
  paperId: paper.id,
  title: String(paper.title || 'Untitled'),
  authors: Array.isArray(paper.authors)
    ? paper.authors.map((author: any) => typeof author === 'string' ? author : author.name).filter(Boolean).join(', ')
    : String(paper.authors || ''),
  abstract: paper.abstract || null,
  doi: paper.doi || null,
  publicationType: null,
  publicationYear: paper.year == null ? null : String(paper.year),
  publicationYearInt: Number(paper.year) || null,
  publicationDate: null,
  volume: null,
  issue: null,
  pages: null,
  publisher: null,
  language: null,
  keywords: null,
  url: paper.url || null,
  conferenceName: null,
  conferenceLocation: null,
  conferenceCountry: null,
  conferenceYear: null,
  journal: paper.journal || null,
  journalIssn: null,
  source: paper.source || null,
  importedAt: String(paper.createdAt || ''),
  importedBy: String(paper.importedBy || ''),
  selectionStatus: 1,
  selectionStatusText: 'Included',
  pdfUrl: paper.pdfUrl || null,
  fullTextAvailable: Boolean(paper.pdfUrl || paper.pdf),
  accessType: 0,
  accessTypeText: 'Unknown',
  createdAt: String(paper.createdAt || ''),
  modifiedAt: String(paper.updatedAt || paper.createdAt || ''),
});
