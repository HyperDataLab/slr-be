import { db } from '../../config/firebase.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { hydratePapers } from '../papers/paper-assets.js';
import {
  calculatePaperCompletion,
  calculateReviewerCompletion,
  isResolutionFinal,
  paginate,
  summarizeProgress,
  toDecisionDto,
  toQaPaperBase,
  type CriterionRef,
  type StoredAssessment,
} from './quality-dashboard.js';
import { listEligiblePapers } from './quality-eligibility.js';
import { QualityAssignmentService } from './quality-assignment.service.js';
import { QualityStrategyService } from './quality-strategy.service.js';

import { papersForProject } from '../papers/paper-collection.js';
export interface DashboardParams {
  pageNumber: number;
  pageSize: number;
  search: string;
}

interface QaWorkspace {
  papers: any[];
  criteria: CriterionRef[];
  assessments: Map<string, StoredAssessment[]>;
  reviewersByPaper: Map<string, string[]>;
  names: Map<string, string>;
}

const matchesSearch = (paper: { title?: unknown }, search: string) =>
  !search || String(paper.title || '').toLowerCase().includes(search.toLowerCase());

/** Builds the leader and reviewer views of the Quality Assessment workspace. */
export class QualityDashboardService {
  private strategies = new QualityStrategyService();
  private assignments = new QualityAssignmentService();

  /** Loads everything both dashboards need; `onlyPaperIds` narrows the paper and assessment reads. */
  private async loadWorkspace(projectId: string, onlyPaperIds?: Set<string>): Promise<QaWorkspace> {
    const projectRef = db.collection('projects').doc(projectId);
    if (!(await projectRef.get()).exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }

    const [eligible, strategies, assignments, membersSnapshot] = await Promise.all([
      listEligiblePapers(projectRef),
      this.strategies.listStrategies(projectId),
      this.assignments.listAssignments(projectId),
      projectRef.collection('members').get(),
    ]);

    const scoped = onlyPaperIds ? eligible.filter(({ id }) => onlyPaperIds.has(id)) : eligible;
    const papers = await hydratePapers(scoped.map(({ id, data }) => ({ ...data, id })));

    const assessmentSnapshots = await Promise.all(papers.map((paper: any) =>
      papersForProject(projectRef).doc(paper.id).collection('qualityAssessments').get()));
    const assessments = new Map<string, StoredAssessment[]>(papers.map((paper: any, index: number) => [
      paper.id,
      assessmentSnapshots[index].docs.map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          reviewerId: String(data.reviewerId || doc.id),
          reviewerName: data.reviewerName ? String(data.reviewerName) : undefined,
          scores: data.scores && typeof data.scores === 'object' ? data.scores : {},
          totalScore: Number(data.totalScore) || 0,
          notes: data.notes ? String(data.notes) : undefined,
        };
      }),
    ]));

    const reviewersByPaper = new Map<string, string[]>();
    assignments.forEach(({ paperId, userId }) =>
      reviewersByPaper.set(paperId, [...(reviewersByPaper.get(paperId) ?? []), userId]));

    const names = new Map<string, string>(membersSnapshot.docs.map((doc) => {
      const member = doc.data();
      return [doc.id, String(member.fullName || member.userName || member.email || doc.id)];
    }));

    const criteria = strategies.flatMap((strategy) =>
      strategy.checklists.flatMap((checklist) =>
        checklist.criteria.map((criterion) => ({ id: criterion.id, question: criterion.question }))));

    return { papers, criteria, assessments, reviewersByPaper, names };
  }

  private nameOf(workspace: QaWorkspace, userId: string, fallback?: string): string {
    return workspace.names.get(userId) ?? fallback ?? userId;
  }

  private reviewerCompletion(workspace: QaWorkspace, paperId: string, userId: string): number {
    const assessment = workspace.assessments.get(paperId)?.find((item) => item.reviewerId === userId);
    return calculateReviewerCompletion(assessment, workspace.criteria);
  }

  async buildLeaderDashboard(projectId: string, params: DashboardParams) {
    const workspace = await this.loadWorkspace(projectId);

    const rows = workspace.papers.map((paper: any) => {
      const assessments = workspace.assessments.get(paper.id) ?? [];
      const reviewerIds = workspace.reviewersByPaper.get(paper.id) ?? [];
      const rawResolution = paper.qualityResolution || null;
      const resolution = isResolutionFinal(rawResolution)
        ? { ...rawResolution, finalDecision: Number(rawResolution.finalDecision) }
        : rawResolution;
      const completionPercentage = calculatePaperCompletion(
        isResolutionFinal(resolution),
        reviewerIds.map((userId) => this.reviewerCompletion(workspace, paper.id, userId)),
      );

      return {
        ...toQaPaperBase(paper),
        reviewers: reviewerIds.map((userId) => {
          const name = this.nameOf(workspace, userId);
          return { id: userId, username: name, fullname: name };
        }),
        decisions: assessments.map((assessment) =>
          toDecisionDto(projectId, assessment, paper.id, this.nameOf(workspace, assessment.reviewerId, assessment.reviewerName), workspace.criteria)),
        resolution,
        completionPercentage,
      };
    });

    const reviewerProgresses = [...new Set([...workspace.reviewersByPaper.values()].flat())].map((userId) => {
      const completions = workspace.papers
        .filter((paper: any) => workspace.reviewersByPaper.get(paper.id)?.includes(userId))
        .map((paper: any) => this.reviewerCompletion(workspace, paper.id, userId));
      const progress = summarizeProgress(completions);
      return {
        reviewerId: userId,
        reviewerName: this.nameOf(workspace, userId),
        completionPercentage: progress.completionPercentage,
        completedPapers: progress.completed,
        inProgressPapers: progress.inProgress,
        notStartedPapers: progress.notStarted,
      };
    });

    // Header statistics describe the whole phase, so they ignore the search box.
    // Leader completion means an official resolution exists. Reviewer coverage
    // may already be 100% while the leader is still expected to resolve the
    // paper; that state must remain In Progress in the phase summary too.
    const overall = summarizeProgress(rows.map((row) => {
      if (isResolutionFinal(row.resolution)) return 100;
      return row.completionPercentage > 0 ? Math.min(row.completionPercentage, 99) : 0;
    }));
    const visible = rows.filter((row) => matchesSearch(row, params.search));

    return {
      papers: paginate(visible, params.pageNumber, params.pageSize),
      reviewerProgresses,
      completionPercentage: overall.completionPercentage,
      totalPapers: overall.total,
      completedPapers: overall.completed,
      inProgressPapers: overall.inProgress,
      notStartedPapers: overall.notStarted,
    };
  }

  /** A reviewer only sees the papers assigned to them and their own scores (blind assessment). */
  async buildMemberDashboard(projectId: string, userId: string, params: DashboardParams) {
    const assigned = new Set((await this.assignments.listAssignments(projectId))
      .filter((assignment) => assignment.userId === userId)
      .map((assignment) => assignment.paperId));
    const workspace = await this.loadWorkspace(projectId, assigned);

    const rows = workspace.papers.map((paper: any) => {
      const own = (workspace.assessments.get(paper.id) ?? []).filter((assessment) => assessment.reviewerId === userId);
      return {
        ...toQaPaperBase(paper),
        decisions: own.map((assessment) =>
          toDecisionDto(projectId, assessment, paper.id, this.nameOf(workspace, userId), workspace.criteria)),
        resolution: isResolutionFinal(paper.qualityResolution)
          ? { ...paper.qualityResolution, finalDecision: Number(paper.qualityResolution.finalDecision) }
          : paper.qualityResolution || null,
        completionPercentage: this.reviewerCompletion(workspace, paper.id, userId),
      };
    });

    const overall = summarizeProgress(rows.map((row) => row.completionPercentage));
    const visible = rows.filter((row) => matchesSearch(row, params.search));

    return {
      papers: paginate(visible, params.pageNumber, params.pageSize),
      completionPercentage: overall.completionPercentage,
      totalPapers: overall.total,
      completedPapers: overall.completed,
      inProgressPapers: overall.inProgress,
      notStartedPapers: overall.notStarted,
    };
  }
}
