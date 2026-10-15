import { db } from '../../config/firebase.js';
import { normalizeProjectRole } from '../../middleware/role.middleware.js';
import { BadRequestError, ConflictError } from '../../shared/errors/app-error.js';
import { isResolutionFinal } from './quality-dashboard.js';
import { listEligiblePapers } from './quality-eligibility.js';
import { loadOpenProject } from './quality-project.js';
import type { QualityAssignment } from './quality.types.js';

export const ASSIGNMENTS_COLLECTION = 'qualityAssignments';
/** Systematic reviews expect independent assessment by at least two reviewers. */
export const MIN_REVIEWERS_PER_PAPER = 2;

const BATCH_SIZE = 400;

export interface AssignInput {
  userIds: string[];
  paperIds: string[];
}

export interface AssignResult {
  assigned: number;
  alreadyAssigned: number;
  papersBelowMinimum: string[];
  newlyAssignedByUser: Record<string, number>;
}

const unique = (values: string[]) => [...new Set(values)];

export class QualityAssignmentService {
  private projectRef(projectId: string) {
    return db.collection('projects').doc(projectId);
  }

  async listAssignments(projectId: string): Promise<QualityAssignment[]> {
    const snapshot = await this.projectRef(projectId).collection(ASSIGNMENTS_COLLECTION).get();
    return snapshot.docs.map((doc) => doc.data() as QualityAssignment);
  }

  /**
   * Assigns every reviewer to every paper. Assignments are additive and idempotent (one document per
   * paper and reviewer), so repeating a request never duplicates work.
   */
  async assign(projectId: string, input: AssignInput, assignedBy: string): Promise<AssignResult> {
    const projectRef = this.projectRef(projectId);
    await loadOpenProject(projectRef, 'assign papers');

    const paperIds = unique(input.paperIds);
    const userIds = unique(input.userIds);

    const eligible = await listEligiblePapers(projectRef);
    const eligibleIds = new Set(eligible.map((paper) => paper.id));
    const invalidPapers = paperIds.filter((id) => !eligibleIds.has(id));
    if (invalidPapers.length > 0) {
      throw new BadRequestError(
        `Papers must be included, non-duplicate papers of the review process: ${invalidPapers.join(', ')}`,
        'INVALID_QA_PAPERS',
      );
    }

    const resolvedPapers = eligible.filter(({ id, data }) =>
      paperIds.includes(id) && isResolutionFinal(data.qualityResolution as { finalDecision?: unknown } | undefined));
    if (resolvedPapers.length > 0) {
      throw new ConflictError(
        `Reviewers cannot be changed on resolved papers: ${resolvedPapers.map(({ id }) => id).join(', ')}`,
        'QA_PAPER_RESOLVED',
      );
    }

    const memberDocs = await Promise.all(userIds.map((userId) => projectRef.collection('members').doc(userId).get()));
    const invalidReviewers = userIds.filter((_, index) =>
      !memberDocs[index].exists || normalizeProjectRole(memberDocs[index].data()?.role) !== 'REVIEWER');
    if (invalidReviewers.length > 0) {
      throw new BadRequestError(
        `Only project reviewers can be assigned: ${invalidReviewers.join(', ')}`,
        'INVALID_QA_REVIEWERS',
      );
    }

    const assignmentsRef = projectRef.collection(ASSIGNMENTS_COLLECTION);
    const wanted = paperIds.flatMap((paperId) => userIds.map((userId) => ({
      paperId,
      userId,
      id: `${paperId}__${userId}`,
    })));

    const existing = await db.getAll(...wanted.map(({ id }) => assignmentsRef.doc(id)));
    const missing = wanted.filter((_, index) => !existing[index].exists);
    const newlyAssignedByUser: Record<string, number> = {};
    missing.forEach(({ userId }) => {
      newlyAssignedByUser[userId] = (newlyAssignedByUser[userId] ?? 0) + 1;
    });

    const now = new Date().toISOString();
    for (let start = 0; start < missing.length; start += BATCH_SIZE) {
      const batch = db.batch();
      missing.slice(start, start + BATCH_SIZE).forEach(({ id, paperId, userId }) => {
        const assignment: QualityAssignment = { id, projectId, paperId, userId, assignedBy, assignedAt: now };
        batch.set(assignmentsRef.doc(id), assignment);
      });
      await batch.commit();
    }

    const reviewersPerPaper = new Map<string, number>();
    (await this.listAssignments(projectId)).forEach(({ paperId }) =>
      reviewersPerPaper.set(paperId, (reviewersPerPaper.get(paperId) ?? 0) + 1));

    return {
      assigned: missing.length,
      alreadyAssigned: wanted.length - missing.length,
      papersBelowMinimum: paperIds.filter((id) => (reviewersPerPaper.get(id) ?? 0) < MIN_REVIEWERS_PER_PAPER),
      newlyAssignedByUser,
    };
  }
}
