import { FieldValue, type DocumentReference } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { QualityAssignmentService } from './quality-assignment.service.js';
import { calculateReviewerCompletion, isResolutionFinal, type StoredAssessment } from './quality-dashboard.js';
import { findEligiblePaper, listEligiblePapers } from './quality-eligibility.js';
import { loadOpenProject } from './quality-project.js';
import {
  averageScore,
  buildResolutionId,
  decideByThreshold,
  HIGH_QUALITY,
  isFullyAssessed,
  LOW_QUALITY,
  requiredScore,
  type PassThreshold,
} from './quality-resolution.js';
import { QualityStrategyService } from './quality-strategy.service.js';
import { toProcessId } from './quality-strategy.js';

import { papersForProject } from '../papers/paper-collection.js';
const BATCH_SIZE = 400;

export interface QualityResolution {
  id: string;
  qualityAssessmentProcessId: string;
  paperId: string;
  finalDecision: typeof HIGH_QUALITY | typeof LOW_QUALITY;
  finalScore: number;
  resolutionNotes: string | null;
  resolvedBy: string;
  resolvedByName: string;
  resolvedAt: string;
  method: 'MANUAL' | 'AUTO';
}

export interface ResolveInput {
  finalDecision: typeof HIGH_QUALITY | typeof LOW_QUALITY;
  resolutionNotes?: string | null;
}

/**
 * The leader's final verdict on a paper (1 = high quality, 0 = low quality), stored on the paper as
 * `qualityResolution`. Once set, reviewers can no longer change their scores for that paper.
 */
export class QualityResolutionService {
  private strategies = new QualityStrategyService();
  private assignments = new QualityAssignmentService();

  private projectRef(projectId: string) {
    return db.collection('projects').doc(projectId);
  }

  private async criteriaOf(projectId: string) {
    return (await this.strategies.listStrategies(projectId)).flatMap((strategy) =>
      strategy.checklists.flatMap((checklist) => checklist.criteria));
  }

  private async nameOf(projectRef: DocumentReference, userId: string): Promise<string> {
    const member = await projectRef.collection('members').doc(userId).get();
    return String(member.data()?.fullName || member.data()?.userName || userId);
  }

  private async loadAssessments(projectRef: DocumentReference, paperId: string): Promise<StoredAssessment[]> {
    const snapshot = await papersForProject(projectRef).doc(paperId).collection('qualityAssessments').get();
    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        reviewerId: String(data.reviewerId || doc.id),
        scores: data.scores && typeof data.scores === 'object' ? data.scores : {},
        totalScore: Number(data.totalScore) || 0,
      };
    });
  }

  private buildResolution(
    projectId: string,
    paperId: string,
    input: ResolveInput,
    finalScore: number,
    resolvedBy: { id: string; name: string },
    method: QualityResolution['method'],
  ): QualityResolution {
    return {
      id: buildResolutionId(projectId, paperId),
      qualityAssessmentProcessId: toProcessId(projectId),
      paperId,
      finalDecision: input.finalDecision,
      finalScore,
      resolutionNotes: input.resolutionNotes || null,
      resolvedBy: resolvedBy.id,
      resolvedByName: resolvedBy.name,
      resolvedAt: new Date().toISOString(),
      method,
    };
  }

  /** `create` records the first verdict, `update` changes an existing one. */
  async resolvePaper(
    projectId: string,
    paperId: string,
    input: ResolveInput,
    userId: string,
    mode: 'create' | 'update',
  ): Promise<QualityResolution> {
    const projectRef = this.projectRef(projectId);
    await loadOpenProject(projectRef, 'change resolutions', { requireStarted: true });

    const paper = await findEligiblePaper(projectRef, paperId);
    if (!paper) {
      throw new NotFoundError('Paper is not an included paper of this quality assessment', 'QA_PAPER_NOT_FOUND');
    }

    const resolved = isResolutionFinal(paper.qualityResolution as { finalDecision?: unknown } | undefined);
    if (mode === 'create' && resolved) {
      throw new ConflictError('This paper is already resolved; update its resolution instead', 'QA_PAPER_RESOLVED');
    }
    if (mode === 'update' && !resolved) {
      throw new NotFoundError('This paper has no resolution yet', 'QA_RESOLUTION_NOT_FOUND');
    }

    const assessments = await this.loadAssessments(projectRef, paperId);
    if (assessments.length === 0) {
      throw new ConflictError('No reviewer has assessed this paper yet', 'QA_NO_ASSESSMENTS');
    }

    const resolution = this.buildResolution(
      projectId,
      paperId,
      input,
      averageScore(assessments.map((assessment) => assessment.totalScore)),
      { id: userId, name: await this.nameOf(projectRef, userId) },
      'MANUAL',
    );

    const paperRef = papersForProject(projectRef).doc(paperId);
    await db.runTransaction(async (tx) => {
      const current = (await tx.get(paperRef)).data();
      const isResolved = isResolutionFinal(current?.qualityResolution);
      if (mode === 'create' && isResolved) {
        throw new ConflictError('This paper is already resolved; update its resolution instead', 'QA_PAPER_RESOLVED');
      }
      tx.update(paperRef, { qualityResolution: resolution, updatedAt: resolution.resolvedAt });
    });

    return resolution;
  }

  /**
   * Reopens one resolved paper for Leader correction. The previous resolution is removed from the
   * paper, while the caller records it in the audit log. If the QA phase was already completed, it is
   * moved back to InProgress as part of the same transaction so reviewers can edit their assessments.
   */
  async reopenPaper(projectId: string, paperId: string, userId: string) {
    const projectRef = this.projectRef(projectId);
    const paperRef = papersForProject(projectRef).doc(paperId);
    const processPaperRef = projectRef.collection('reviewProcessPapers').doc(paperId);

    const [projectSnapshot, paperSnapshot, processPaperSnapshot] = await Promise.all([
      projectRef.get(),
      paperRef.get(),
      processPaperRef.get(),
    ]);
    if (!projectSnapshot.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }
    if (!paperSnapshot.exists || !processPaperSnapshot.exists) {
      throw new NotFoundError('Paper is not an included paper of this quality assessment', 'QA_PAPER_NOT_FOUND');
    }

    const paperData = paperSnapshot.data() ?? {};
    if (String(paperData.status || '').trim().toUpperCase() !== 'INCLUDED' || paperData.isDuplicate === true) {
      throw new NotFoundError('Paper is not an included paper of this quality assessment', 'QA_PAPER_NOT_FOUND');
    }

    const previousResolution = paperData.qualityResolution as QualityResolution | undefined;
    if (!isResolutionFinal(previousResolution)) {
      throw new ConflictError('This paper is already open', 'QA_PAPER_NOT_RESOLVED');
    }

    const now = new Date().toISOString();
    const phaseWasCompleted = Number(projectSnapshot.data()?.qualityAssessment?.status) === 2;
    await db.runTransaction(async (tx) => {
      const current = await tx.get(paperRef);
      const currentResolution = current.data()?.qualityResolution as QualityResolution | undefined;
      if (!isResolutionFinal(currentResolution)) {
        throw new ConflictError('This paper is already open', 'QA_PAPER_NOT_RESOLVED');
      }

      tx.update(paperRef, {
        qualityResolution: FieldValue.delete(),
        updatedAt: now,
      });
      if (phaseWasCompleted) {
        tx.update(projectRef, {
          'qualityAssessment.status': 1,
          'qualityAssessment.statusText': 'InProgress',
          'qualityAssessment.completedAt': FieldValue.delete(),
          'qualityAssessment.updatedAt': now,
        });
      }
    });

    // Reopening invalidates old agent idempotency receipts. Otherwise a retry
    // with the same resolution payload can replay the previous success without
    // writing a new `qualityResolution` to the paper.
    const oldReceipts = await paperRef.collection('agentQualityReceipts').get();
    const receiptDeletes = oldReceipts.docs.filter((doc) => doc.data().action === 'RESOLUTION_SUBMIT');
    if (receiptDeletes.length > 0) {
      const batch = db.batch();
      receiptDeletes.forEach((doc) => batch.delete(doc.ref));
      await batch.commit();
    }

    return {
      paperId,
      status: 'OPEN' as const,
      phaseReopened: phaseWasCompleted,
      reopenedAt: now,
      reopenedBy: userId,
      previousResolution,
    };
  }

  /**
   * Resolves every unresolved paper whose assigned reviewers have all scored every criterion: high
   * quality when the mean score reaches the threshold, low quality otherwise. Papers still being
   * assessed, and papers the leader already resolved by hand, are left alone.
   */
  async autoResolve(projectId: string, threshold: PassThreshold, userId: string) {
    const projectRef = this.projectRef(projectId);
    await loadOpenProject(projectRef, 'resolve papers', { requireStarted: true });

    const criteria = await this.criteriaOf(projectId);
    if (criteria.length === 0) {
      throw new ConflictError('Set up quality assessment criteria first', 'QA_NO_CRITERIA');
    }
    const maxScore = criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
    const required = requiredScore(maxScore, threshold);

    const reviewersByPaper = new Map<string, string[]>();
    (await this.assignments.listAssignments(projectId)).forEach(({ paperId, userId: reviewerId }) =>
      reviewersByPaper.set(paperId, [...(reviewersByPaper.get(paperId) ?? []), reviewerId]));

    const unresolved = (await listEligiblePapers(projectRef))
      .filter(({ data }) => !isResolutionFinal(data.qualityResolution as { finalDecision?: unknown } | undefined));

    const resolvedBy = { id: userId, name: await this.nameOf(projectRef, userId) };
    const writes: { paperId: string; resolution: QualityResolution }[] = [];

    for (const { id: paperId } of unresolved) {
      const reviewerIds = reviewersByPaper.get(paperId) ?? [];
      const assessments = (await this.loadAssessments(projectRef, paperId))
        .filter((assessment) => reviewerIds.includes(assessment.reviewerId));

      const completions = reviewerIds.map((reviewerId) =>
        calculateReviewerCompletion(assessments.find((assessment) => assessment.reviewerId === reviewerId), criteria));
      if (!isFullyAssessed(completions)) continue;

      const finalScore = averageScore(assessments.map((assessment) => assessment.totalScore));
      writes.push({
        paperId,
        resolution: this.buildResolution(
          projectId,
          paperId,
          { finalDecision: decideByThreshold(finalScore, required) },
          finalScore,
          resolvedBy,
          'AUTO',
        ),
      });
    }

    for (let start = 0; start < writes.length; start += BATCH_SIZE) {
      const batch = db.batch();
      writes.slice(start, start + BATCH_SIZE).forEach(({ paperId, resolution }) =>
        batch.update(papersForProject(projectRef).doc(paperId), {
          qualityResolution: resolution,
          updatedAt: resolution.resolvedAt,
        }));
      await batch.commit();
    }

    const highQuality = writes.filter(({ resolution }) => resolution.finalDecision === HIGH_QUALITY).length;
    return {
      resolved: writes.length,
      skipped: unresolved.length - writes.length,
      highQuality,
      lowQuality: writes.length - highQuality,
      requiredScore: required,
      maxScore,
    };
  }
}
