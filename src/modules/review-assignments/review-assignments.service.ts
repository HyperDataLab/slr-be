import { db } from '../../config/firebase.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { normalizeProjectRole } from '../../middleware/role.middleware.js';
import {
  getReviewAssignmentId,
  normalizeReviewAssignmentPhase,
  type ReviewAssignment,
} from './review-assignments.types.js';

export interface AssignReviewersInput {
  paperIds: string[];
  reviewerIds: string[];
  phase: number | string;
  legacySource?: ReviewAssignment['legacySource'];
}

export interface BackfillResult {
  projectId: string;
  phase: ReviewAssignment['phase'];
  sourceCount: number;
  writtenCount: number;
  skippedCount: number;
  duplicateReviewerIds: string[];
  missingPaperIds: string[];
  invalidReviewerIds: string[];
  dryRun: boolean;
}

function uniqueIds(values: unknown): string[] {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => typeof value === 'string' ? value : (value as { reviewerId?: unknown; id?: unknown })?.reviewerId || (value as { id?: unknown })?.id)
    .map(String)
    .map((value) => value.trim())
    .filter(Boolean)));
}

export class ReviewAssignmentsService {
  async assign(
    projectId: string,
    actorId: string,
    isGlobalAdmin: boolean,
    input: AssignReviewersInput,
  ) {
    const phase = normalizeReviewAssignmentPhase(input.phase);
    const paperIds = uniqueIds(input.paperIds);
    const reviewerIds = uniqueIds(input.reviewerIds);

    if (reviewerIds.length !== 2 || new Set(reviewerIds).size !== 2) {
      throw new BadRequestError('Exactly two distinct reviewers are required', 'TWO_REVIEWERS_REQUIRED');
    }
    if (!paperIds.length) {
      throw new BadRequestError('At least one paper is required', 'EMPTY_PAPER_SELECTION');
    }

    const projectRef = db.collection('projects').doc(projectId);
    const projectDoc = await projectRef.get();
    if (!projectDoc.exists) throw new NotFoundError('Project not found');

    if (!isGlobalAdmin) {
      const actorMember = await projectRef.collection('members').doc(actorId).get();
      const actorRole = actorMember.exists ? normalizeProjectRole(actorMember.data()?.role) : null;
      const ownerId = String(projectDoc.data()?.ownerId || '');
      if (actorId !== ownerId && actorRole !== 'OWNER') {
        throw new ForbiddenError('Only project owners and admins can assign reviewers', 'ASSIGNMENT_FORBIDDEN');
      }
    }

    const [paperSnapshots, memberSnapshots] = await Promise.all([
      Promise.all(paperIds.map((paperId) => projectRef.collection('papers').doc(paperId).get())),
      Promise.all(reviewerIds.map((reviewerId) => projectRef.collection('members').doc(reviewerId).get())),
    ]);

    const missingPaperIds = paperSnapshots
      .map((snapshot, index) => snapshot.exists ? null : paperIds[index])
      .filter((paperId): paperId is string => Boolean(paperId));
    if (missingPaperIds.length) throw new NotFoundError(`Paper not found: ${missingPaperIds.join(', ')}`);

    const invalidReviewerIds = memberSnapshots
      .map((snapshot, index) => {
        const role = snapshot.exists ? normalizeProjectRole(snapshot.data()?.role) : null;
        return role === 'REVIEWER' ? null : reviewerIds[index];
      })
      .filter((reviewerId): reviewerId is string => Boolean(reviewerId));
    if (invalidReviewerIds.length) {
      throw new BadRequestError(
        `All assignees must have the REVIEWER role: ${invalidReviewerIds.join(', ')}`,
        'INVALID_REVIEWER_ROLE',
      );
    }

    const assignmentMembership = await Promise.all(
      paperIds.map((paperId) => projectRef.collection('reviewProcessPapers').doc(paperId).get()),
    );
    const missingMembership = assignmentMembership
      .map((snapshot, index) => snapshot.exists ? null : paperIds[index])
      .filter((paperId): paperId is string => Boolean(paperId));
    if (missingMembership.length) {
      throw new BadRequestError(
        `Paper is not assigned to this review process: ${missingMembership.join(', ')}`,
        'PAPER_NOT_IN_REVIEW_PROCESS',
      );
    }

    const now = new Date().toISOString();
    const batch = db.batch();
    const assignments: ReviewAssignment[] = [];
    paperIds.forEach((paperId) => {
      const assignmentRef = projectRef.collection('reviewAssignments').doc(getReviewAssignmentId(phase, paperId));
      const assignment: ReviewAssignment = {
        id: assignmentRef.id,
        projectId,
        phase,
        paperId,
        reviewerIds,
        assignedBy: actorId,
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
        legacySource: input.legacySource || 'manual',
      };
      assignments.push(assignment);
      batch.set(assignmentRef, assignment, { merge: true });

      // Keep the old fields during the migration window for rollback and legacy FE reads.
      const legacyRef = projectRef.collection('reviewProcessPapers').doc(paperId);
      batch.set(legacyRef, {
        reviewerIds,
        memberIds: reviewerIds,
        phase: phase === 'SCREENING_TITLE_ABSTRACT' ? 1 : phase === 'SCREENING_FULL_TEXT' ? 2 : phase,
        reviewersAssignedBy: actorId,
        reviewersAssignedAt: now,
        updatedAt: now,
      }, { merge: true });
    });
    await batch.commit();

    return { phase, paperIds, reviewerIds, assignments, assignedCount: assignments.length };
  }

  async backfill(projectId: string, phaseInput: number | string, actorId: string, dryRun = true): Promise<BackfillResult> {
    const phase = normalizeReviewAssignmentPhase(phaseInput);
    const projectRef = db.collection('projects').doc(projectId);
    const [projectSnapshot, papersSnapshot, legacySnapshot] = await Promise.all([
      projectRef.get(),
      projectRef.collection('papers').get(),
      projectRef.collection('reviewProcessPapers').get(),
    ]);
    if (!projectSnapshot.exists) throw new NotFoundError('Project not found');

    const legacyByPaper = new Map<string, FirebaseFirestore.DocumentData>();
    legacySnapshot.docs.forEach((doc) => {
      const data = doc.data();
      const paperId = String(data.paperId || doc.id).trim();
      if (paperId) legacyByPaper.set(paperId, data);
    });

    const papersById = new Map<string, FirebaseFirestore.DocumentData>();
    papersSnapshot.docs.forEach((doc) => {
      const paper = doc.data();
      papersById.set(String(paper.id || doc.id).trim(), paper);
    });

    const sourcePaperIds = new Set<string>([
      ...legacyByPaper.keys(),
      ...Array.from(papersById.entries())
        .filter(([, paper]) => phase === 'DATA_EXTRACTION' && uniqueIds(paper.assignedReviewers).length > 0)
        .map(([paperId]) => paperId),
    ]);
    const candidates = Array.from(sourcePaperIds).map((paperId) => {
      const paper = papersById.get(paperId) || {};
      const legacy = legacyByPaper.get(paperId) || {};
      const rawReviewerIds = phase === 'DATA_EXTRACTION'
        ? paper.assignedReviewers || legacy.reviewerIds || legacy.memberIds
        : legacy.reviewerIds || legacy.memberIds;
      return {
        paperId,
        paperExists: papersById.has(paperId),
        reviewerIds: uniqueIds(rawReviewerIds),
        legacySource: (legacy.reviewerIds || legacy.memberIds ? 'reviewProcessPapers' : 'papers.assignedReviewers') as ReviewAssignment['legacySource'],
      };
    });

    const allReviewerIds = Array.from(new Set(candidates.flatMap(({ reviewerIds }) => reviewerIds)));
    const reviewerSnapshots = await Promise.all(
      allReviewerIds.map((reviewerId) => projectRef.collection('members').doc(reviewerId).get()),
    );
    const validReviewerIds = new Set(
      allReviewerIds.filter((reviewerId, index) => reviewerSnapshots[index].exists && normalizeProjectRole(reviewerSnapshots[index].data()?.role) === 'REVIEWER'),
    );

    const duplicateReviewerIds = candidates.flatMap(({ reviewerIds }) => reviewerIds.filter((id, index) => reviewerIds.indexOf(id) !== index));
    const missingPaperIds = candidates.filter(({ paperExists }) => !paperExists).map(({ paperId }) => paperId);
    const invalidReviewerIds = candidates.flatMap(({ reviewerIds }) => {
      const invalidCount = reviewerIds.length !== 2 || new Set(reviewerIds).size !== 2;
      return Array.from(new Set([
        ...(invalidCount ? reviewerIds : []),
        ...reviewerIds.filter((reviewerId) => !validReviewerIds.has(reviewerId)),
      ]));
    });
    const valid = candidates.filter(({ paperExists, reviewerIds }) => (
      paperExists
      && reviewerIds.length === 2
      && new Set(reviewerIds).size === 2
      && reviewerIds.every((reviewerId) => validReviewerIds.has(reviewerId))
    ));

    if (!dryRun && valid.length) {
      const now = new Date().toISOString();
      const batch = db.batch();
      valid.forEach((candidate) => {
        const assignmentRef = projectRef.collection('reviewAssignments').doc(getReviewAssignmentId(phase, candidate.paperId));
        batch.set(assignmentRef, {
          id: assignmentRef.id,
          projectId,
          phase,
          paperId: candidate.paperId,
          reviewerIds: candidate.reviewerIds,
          assignedBy: actorId,
          status: 'ACTIVE',
          createdAt: now,
          updatedAt: now,
          legacySource: candidate.legacySource,
        } satisfies ReviewAssignment, { merge: true });
      });
      await batch.commit();
    }

    return {
      projectId,
      phase,
      sourceCount: candidates.length,
      writtenCount: dryRun ? 0 : valid.length,
      skippedCount: candidates.length - valid.length,
      duplicateReviewerIds: Array.from(new Set(duplicateReviewerIds)),
      missingPaperIds,
      invalidReviewerIds: Array.from(new Set(invalidReviewerIds)),
      dryRun,
    };
  }
}
