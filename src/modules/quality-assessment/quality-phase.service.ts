import { db } from '../../config/firebase.js';
import { assertPhasePrerequisites } from '../../shared/utils/phase-order.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { listEligiblePapers } from './quality-eligibility.js';
import { QualityAssignmentService } from './quality-assignment.service.js';
import { calculateReviewerCompletion } from './quality-dashboard.js';
import {
  QA_COMPLETED_STATUS,
  QA_IN_PROGRESS_STATUS,
  QA_NOT_STARTED_STATUS,
  qaStatusOf,
} from './quality-project.js';
import { papersMissingReviewerCoverage, unresolvedPaperIds } from './quality-resolution.js';
import { QualityStrategyService } from './quality-strategy.service.js';

import { papersForProject } from '../papers/paper-collection.js';
const STATUS_TEXT: Record<number, string> = {
  [QA_NOT_STARTED_STATUS]: 'NotStarted',
  [QA_IN_PROGRESS_STATUS]: 'InProgress',
  [QA_COMPLETED_STATUS]: 'Completed',
};

const MAX_LISTED_PAPERS = 5;

/**
 * Lifecycle of the Quality Assessment phase: NotStarted -> InProgress -> Completed. Leaving Completed is
 * done through `POST /review-processes/:id/reopen-phase/quality` (OWNER only), never by starting again.
 */
export class QualityPhaseService {
  private strategies = new QualityStrategyService();
  private assignments = new QualityAssignmentService();

  private projectRef(projectId: string) {
    return db.collection('projects').doc(projectId);
  }

  private async loadProject(projectId: string) {
    const project = await this.projectRef(projectId).get();
    if (!project.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }
    return project.data() ?? {};
  }

  private async toProcess(processId: string, projectId: string, qaMeta: { status?: unknown } | undefined) {
    const status = typeof qaMeta?.status === 'number' ? qaMeta.status : QA_NOT_STARTED_STATUS;
    return {
      id: processId,
      reviewProcessId: `rp_${projectId}`,
      status,
      statusText: STATUS_TEXT[status] ?? STATUS_TEXT[QA_NOT_STARTED_STATUS],
      isHaveCriteria: await this.strategies.hasCriteria(projectId),
    };
  }

  async getProcess(processId: string, projectId: string) {
    const project = await this.loadProject(projectId);
    return this.toProcess(processId, projectId, project.qualityAssessment);
  }

  /**
   * Starting needs criteria. Without them the phase stays as it is and `isHaveCriteria: false` tells the
   * UI to open the criteria setup. Starting a running phase is a no-op.
   */
  async start(processId: string, projectId: string) {
    const project = await this.loadProject(projectId);
    const status = qaStatusOf(project);

    if (status === QA_COMPLETED_STATUS) {
      throw new ConflictError('Quality assessment is completed; reopen the phase instead of starting it', 'QA_COMPLETED');
    }
    if (status !== QA_IN_PROGRESS_STATUS) {
      assertPhasePrerequisites(project, 'qualityAssessment');
    }
    if (!(await this.strategies.hasCriteria(projectId))) {
      return { process: await this.toProcess(processId, projectId, project.qualityAssessment), started: false, changed: false };
    }
    if (status === QA_IN_PROGRESS_STATUS) {
      return { process: await this.toProcess(processId, projectId, project.qualityAssessment), started: true, changed: false };
    }

    const now = new Date().toISOString();
    const qualityAssessment = { status: QA_IN_PROGRESS_STATUS, statusText: STATUS_TEXT[QA_IN_PROGRESS_STATUS], startedAt: now, updatedAt: now };
    await this.projectRef(projectId).set({ qualityAssessment }, { merge: true });
    return { process: await this.toProcess(processId, projectId, qualityAssessment), started: true, changed: true };
  }

  /**
   * Completes the phase once every included paper has a verdict. `force` lets the leader finish anyway,
   * for example when a paper can no longer be assessed; the unresolved papers stay unresolved.
   */
  async complete(processId: string, projectId: string, options: { force?: boolean } = {}) {
    const project = await this.loadProject(projectId);
    const status = qaStatusOf(project);

    if (status === QA_COMPLETED_STATUS) {
      return { process: await this.toProcess(processId, projectId, project.qualityAssessment), changed: false };
    }
    if (status !== QA_IN_PROGRESS_STATUS) {
      throw new ConflictError('Start the quality assessment phase before completing it', 'QA_NOT_STARTED');
    }
    if (!(await this.strategies.hasCriteria(projectId))) {
      throw new ConflictError('Set up quality assessment criteria first', 'QA_NO_CRITERIA');
    }

    const criteria = (await this.strategies.listStrategies(projectId)).flatMap((strategy) =>
      strategy.checklists.flatMap((checklist) => checklist.criteria));
    const assignments = await this.assignments.listAssignments(projectId);
    const eligible = await listEligiblePapers(this.projectRef(projectId));
    const coverage = await Promise.all(eligible.map(async ({ id: paperId }) => {
      const assignedReviewerIds = [...new Set(assignments
        .filter((assignment) => assignment.paperId === paperId)
        .map((assignment) => assignment.userId))];
      const snapshots = await Promise.all(assignedReviewerIds.map((reviewerId) =>
        papersForProject(this.projectRef(projectId)).doc(paperId).collection('qualityAssessments').doc(reviewerId).get()));
      const completedReviewerIds = snapshots.flatMap((snapshot, index) => {
        if (!snapshot.exists) return [];
        const data = snapshot.data() ?? {};
        const completed = calculateReviewerCompletion({
          id: snapshot.id,
          reviewerId: assignedReviewerIds[index],
          scores: data.scores && typeof data.scores === 'object' ? data.scores : {},
          totalScore: Number(data.totalScore) || 0,
        }, criteria);
        return completed === 100 ? [assignedReviewerIds[index]] : [];
      });
      return { paperId, assignedReviewerIds, completedReviewerIds };
    }));
    const missingReviewerCoverage = papersMissingReviewerCoverage(coverage);
    if (missingReviewerCoverage.length > 0) {
      const listed = missingReviewerCoverage.slice(0, MAX_LISTED_PAPERS).join(', ');
      const more = missingReviewerCoverage.length > MAX_LISTED_PAPERS
        ? ` and ${missingReviewerCoverage.length - MAX_LISTED_PAPERS} more`
        : '';
      throw new ConflictError(
        `${missingReviewerCoverage.length} included paper(s) need two completed reviewer assessments before QA can be completed: ${listed}${more}`,
        'QA_REVIEWERS_REQUIRED',
      );
    }

    if (!options.force) {
      const unresolved = unresolvedPaperIds(await listEligiblePapers(this.projectRef(projectId)));
      if (unresolved.length > 0) {
        const listed = unresolved.slice(0, MAX_LISTED_PAPERS).join(', ');
        const more = unresolved.length > MAX_LISTED_PAPERS ? ` and ${unresolved.length - MAX_LISTED_PAPERS} more` : '';
        throw new ConflictError(
          `${unresolved.length} included paper(s) have no final verdict yet: ${listed}${more}. Resolve them, or complete with force=true`,
          'QA_UNRESOLVED_PAPERS',
        );
      }
    }

    const now = new Date().toISOString();
    const qualityAssessment = { status: QA_COMPLETED_STATUS, statusText: STATUS_TEXT[QA_COMPLETED_STATUS], completedAt: now, updatedAt: now };
    await this.projectRef(projectId).set({ qualityAssessment }, { merge: true });
    return { process: await this.toProcess(processId, projectId, qualityAssessment), changed: true };
  }
}
