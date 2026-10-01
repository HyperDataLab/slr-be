export type ReviewAssignmentPhase =
  | 'SCREENING_TITLE_ABSTRACT'
  | 'SCREENING_FULL_TEXT'
  | 'QUALITY_ASSESSMENT'
  | 'DATA_EXTRACTION';

export type ReviewAssignmentStatus = 'ACTIVE' | 'REVOKED';

export interface ReviewAssignment {
  id: string;
  projectId: string;
  phase: ReviewAssignmentPhase;
  paperId: string;
  reviewerIds: string[];
  assignedBy: string;
  status: ReviewAssignmentStatus;
  createdAt: string;
  updatedAt: string;
  legacySource?: 'reviewProcessPapers' | 'papers.assignedReviewers' | 'manual';
}

export function normalizeReviewAssignmentPhase(value: unknown): ReviewAssignmentPhase {
  const phase = String(value || '').trim().toUpperCase().replace(/[- ]/g, '_');
  if (phase === '1' || phase === 'SCREENING' || phase === 'TITLE_ABSTRACT' || phase === 'SCREENING_TITLE_ABSTRACT') {
    return 'SCREENING_TITLE_ABSTRACT';
  }
  if (phase === '2' || phase === 'FULL_TEXT' || phase === 'SCREENING_FULL_TEXT') {
    return 'SCREENING_FULL_TEXT';
  }
  if (phase === '3' || phase === 'QUALITY' || phase === 'QA' || phase === 'QUALITY_ASSESSMENT') {
    return 'QUALITY_ASSESSMENT';
  }
  if (phase === '4' || phase === 'EXTRACTION' || phase === 'DE' || phase === 'DATA_EXTRACTION') {
    return 'DATA_EXTRACTION';
  }
  throw new Error(`Unsupported review assignment phase: ${value}`);
}

export function getReviewAssignmentId(phase: ReviewAssignmentPhase, paperId: string): string {
  return `${phase}_${paperId}`;
}
