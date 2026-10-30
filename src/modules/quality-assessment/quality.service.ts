import { db } from '../../config/firebase.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { ASSIGNMENTS_COLLECTION } from './quality-assignment.service.js';
import { toDecisionDto, isResolutionFinal, type StoredAssessment } from './quality-dashboard.js';
import {
  buildDecisionId,
  calculateTotals,
  parseDecisionId,
  prepareScores,
  type DecisionItemInput,
} from './quality-decision.js';
import { findEligiblePaper } from './quality-eligibility.js';
import { loadOpenProject } from './quality-project.js';
import { QualityStrategyService } from './quality-strategy.service.js';
import type { QualityAssessment } from './quality.types.js';

import { papersForProject } from '../papers/paper-collection.js';
export interface DecisionInput {
  notes?: string | null;
  decisionItems: DecisionItemInput[];
}

/** Reviewer scores for the criteria of a project. Totals are always computed here, never trusted from the client. */
export class QualityService {
  private strategies = new QualityStrategyService();

  private projectRef(projectId: string) {
    return db.collection('projects').doc(projectId);
  }

  private assessmentRef(projectId: string, paperId: string, reviewerId: string) {
    return papersForProject(this.projectRef(projectId)).doc(paperId).collection('qualityAssessments').doc(reviewerId);
  }

  /** Everything that must hold before a reviewer may write a score for a paper. */
  private async loadScoringContext(projectId: string, paperId: string, reviewerId: string) {
    const projectRef = this.projectRef(projectId);
    await loadOpenProject(projectRef, 'change scores', { requireStarted: true });

    const paper = await findEligiblePaper(projectRef, paperId);
    if (!paper) {
      throw new NotFoundError('Paper is not an included paper of this quality assessment', 'QA_PAPER_NOT_FOUND');
    }
    if (isResolutionFinal(paper.qualityResolution as { finalDecision?: unknown } | undefined)) {
      throw new ConflictError('This paper has already been resolved', 'QA_PAPER_RESOLVED');
    }

    const assignment = await projectRef.collection(ASSIGNMENTS_COLLECTION).doc(`${paperId}__${reviewerId}`).get();
    if (!assignment.exists) {
      throw new ForbiddenError('You are not assigned to assess this paper', 'QA_NOT_ASSIGNED');
    }

    const criteria = (await this.strategies.listStrategies(projectId)).flatMap((strategy) =>
      strategy.checklists.flatMap((checklist) => checklist.criteria));
    if (criteria.length === 0) {
      throw new ConflictError('Set up quality assessment criteria first', 'QA_NO_CRITERIA');
    }

    const member = await projectRef.collection('members').doc(reviewerId).get();
    const reviewerName = String(member.data()?.fullName || member.data()?.userName || reviewerId);
    return { criteria, reviewerName };
  }

  private toDto(projectId: string, assessment: QualityAssessment, criteria: { id: string; question: string }[]) {
    const stored: StoredAssessment = { ...assessment, reviewerName: assessment.reviewerName };
    return toDecisionDto(projectId, stored, assessment.paperId, assessment.reviewerName ?? assessment.reviewerId, criteria);
  }

  /** First submission by a reviewer for a paper. Submitting again is an update, not a second decision. */
  async createDecision(projectId: string, paperId: string, reviewerId: string, input: DecisionInput) {
    const { criteria, reviewerName } = await this.loadScoringContext(projectId, paperId, reviewerId);
    const prepared = prepareScores(input.decisionItems, criteria);
    const ref = this.assessmentRef(projectId, paperId, reviewerId);
    const now = new Date().toISOString();

    const assessment: QualityAssessment = {
      id: reviewerId,
      projectId,
      paperId,
      reviewerId,
      reviewerName,
      scores: prepared.scores as QualityAssessment['scores'],
      totalScore: prepared.totalScore,
      maxScore: prepared.maxScore,
      ...(input.notes ? { notes: input.notes } : {}),
      createdAt: now,
      updatedAt: now,
    };

    await db.runTransaction(async (tx) => {
      if ((await tx.get(ref)).exists) {
        throw new ConflictError('You already submitted an assessment for this paper; update it instead', 'QA_DECISION_EXISTS');
      }
      tx.create(ref, assessment);
    });

    return this.toDto(projectId, assessment, criteria);
  }

  /** Create-or-update, for the project-scoped API that has no separate create and update calls. */
  async saveDecision(projectId: string, paperId: string, reviewerId: string, input: DecisionInput) {
    const exists = (await this.assessmentRef(projectId, paperId, reviewerId).get()).exists;
    return exists
      ? this.updateDecision(buildDecisionId(projectId, paperId, reviewerId), reviewerId, input)
      : this.createDecision(projectId, paperId, reviewerId, input);
  }

  /** Changes the caller's own decision. Scores that are not in the request are left as they were. */
  async updateDecision(decisionId: string, callerId: string, input: DecisionInput) {
    const { projectId, paperId, reviewerId } = parseDecisionId(decisionId);
    if (reviewerId !== callerId) {
      throw new ForbiddenError('You can only change your own assessment', 'QA_NOT_YOUR_DECISION');
    }

    const { criteria } = await this.loadScoringContext(projectId, paperId, reviewerId);
    const prepared = prepareScores(input.decisionItems, criteria);
    const ref = this.assessmentRef(projectId, paperId, reviewerId);

    const updated = await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      if (!snapshot.exists) {
        throw new NotFoundError('Assessment not found', 'QA_DECISION_NOT_FOUND');
      }

      const current = snapshot.data() as QualityAssessment;
      const scores = { ...current.scores, ...prepared.scores };
      const next: QualityAssessment = {
        ...current,
        scores,
        ...calculateTotals(scores, criteria),
        ...(input.notes !== undefined ? { notes: input.notes ?? undefined } : {}),
        updatedAt: new Date().toISOString(),
      };
      if (!next.notes) delete next.notes;
      tx.set(ref, next);
      return next;
    });

    return this.toDto(projectId, updated, criteria);
  }

  /** Owners see every reviewer's decision; reviewers only see their own (blind assessment). */
  async listDecisions(projectId: string, paperId: string, viewer: { userId: string; isOwner: boolean }) {
    const snapshot = await papersForProject(this.projectRef(projectId)).doc(paperId).collection('qualityAssessments').get();
    const criteria = (await this.strategies.listStrategies(projectId)).flatMap((strategy) =>
      strategy.checklists.flatMap((checklist) => checklist.criteria));

    return snapshot.docs
      .map((doc) => doc.data() as QualityAssessment)
      .filter((assessment) => viewer.isOwner || assessment.reviewerId === viewer.userId)
      .map((assessment) => this.toDto(projectId, assessment, criteria));
  }
}
