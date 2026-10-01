import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { ForbiddenError } from '../../shared/errors/app-error.js';

export type ReviewerAccessPhase = 'SCREENING' | 'QUALITY_ASSESSMENT' | 'DATA_EXTRACTION';

type AssignmentData = {
  phase?: unknown;
  paperId?: unknown;
  reviewerIds?: unknown;
  memberIds?: unknown;
  assignedReviewers?: unknown;
  status?: unknown;
};

const normalizePhase = (phase: unknown): string => String(phase || '').trim().toUpperCase().replace(/[- ]/g, '_');

const phaseAliases: Record<ReviewerAccessPhase, string[]> = {
  SCREENING: ['SCREENING', '1', '2', 'TITLE_ABSTRACT', 'FULL_TEXT', 'SCREENING_TITLE_ABSTRACT', 'SCREENING_FULL_TEXT'],
  QUALITY_ASSESSMENT: ['QUALITY_ASSESSMENT', 'QUALITY', 'QA'],
  DATA_EXTRACTION: ['DATA_EXTRACTION', 'EXTRACTION', 'DE'],
};

function extractReviewerIds(data: AssignmentData): string[] {
  const raw = Array.isArray(data.reviewerIds)
    ? data.reviewerIds
    : Array.isArray(data.memberIds)
      ? data.memberIds
      : Array.isArray(data.assignedReviewers)
        ? data.assignedReviewers
        : [];

  return raw
    .map((entry) => typeof entry === 'string' ? entry : (entry as { reviewerId?: unknown })?.reviewerId)
    .map(String)
    .filter(Boolean);
}

export function isReviewerAssigned(
  reviewerId: string,
  phase: ReviewerAccessPhase,
  assignments: AssignmentData[],
): boolean {
  const allowedPhases = phaseAliases[phase];
  return assignments.some((assignment) => {
    const assignmentPhase = normalizePhase(assignment.phase);
    const phaseMatches = !assignmentPhase || allowedPhases.includes(assignmentPhase);
    const status = normalizePhase(assignment.status);
    const active = !status || !['REVOKED', 'REMOVED', 'INACTIVE'].includes(status);
    return phaseMatches && active && extractReviewerIds(assignment).includes(reviewerId);
  });
}

/**
 * Phase 01 dual-reads the new assignment collection and legacy assignment fields.
 * Phase 02 will make reviewAssignments authoritative and remove the fallback.
 */
export async function assertReviewerAssigned(
  projectId: string,
  paperId: string,
  reviewerId: string,
  phase: ReviewerAccessPhase,
): Promise<void> {
  const projectRef = db.collection('projects').doc(projectId);
  const [newAssignments, legacyAssignment, paper] = await Promise.all([
    env.REVIEW_ASSIGNMENTS_READ_MODE === 'LEGACY'
      ? Promise.resolve(null)
      : projectRef.collection('reviewAssignments').where('paperId', '==', paperId).get(),
    env.REVIEW_ASSIGNMENTS_READ_MODE === 'CANONICAL'
      ? Promise.resolve(null)
      : projectRef.collection('reviewProcessPapers').doc(paperId).get(),
    env.REVIEW_ASSIGNMENTS_READ_MODE === 'CANONICAL'
      ? Promise.resolve(null)
      : projectRef.collection('papers').doc(paperId).get(),
  ]);

  const assignments: AssignmentData[] = newAssignments?.docs.map((doc) => doc.data() as AssignmentData) || [];
  if (legacyAssignment?.exists) assignments.push(legacyAssignment.data() as AssignmentData);
  if (paper?.exists) assignments.push(paper.data() as AssignmentData);

  if (!isReviewerAssigned(reviewerId, phase, assignments)) {
    throw new ForbiddenError('Reviewer is not assigned to this paper for the requested phase', 'REVIEWER_NOT_ASSIGNED');
  }
}
