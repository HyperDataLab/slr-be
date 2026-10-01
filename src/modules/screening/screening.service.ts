import { db } from '../../config/firebase.js';
import { NotFoundError, BadRequestError } from '../../shared/errors/app-error.js';
import { ScreeningDecision, ScreeningStage, ScreeningDecisionValue } from './screening.types.js';
import { Paper, PaperStatus } from '../papers/papers.types.js';

export function evaluateScreeningConsensus(
  paperStatus: PaperStatus,
  stage: ScreeningStage,
  decisions: ScreeningDecision[],
): { nextStatus: PaperStatus; isConflict: boolean } {
  let nextStatus = paperStatus;
  let isConflict = false;
  const distinctReviewerCount = new Set(decisions.map((decision) => decision.reviewerId)).size;

  if (distinctReviewerCount >= 2) {
    const values = decisions.map((decision) => decision.decision);
    const hasUncertain = values.includes('UNCERTAIN');
    const allInclude = values.every((decision) => decision === 'INCLUDE');
    const allExclude = values.every((decision) => decision === 'EXCLUDE');

    if (allInclude) {
      nextStatus = stage === 'TITLE_ABSTRACT' ? 'SCREENING_FULL_TEXT' : 'INCLUDED';
    } else if (allExclude) {
      nextStatus = 'EXCLUDED';
    } else if (hasUncertain || (values.includes('INCLUDE') && values.includes('EXCLUDE'))) {
      isConflict = true;
    }
  } else if (stage === 'TITLE_ABSTRACT' && paperStatus === 'IMPORTED') {
    nextStatus = 'SCREENING_TITLE_ABSTRACT';
  }

  return { nextStatus, isConflict };
}

export function projectScreeningDecisions(
  decisions: ScreeningDecision[],
  userRole: string | undefined,
  requestingUserId?: string,
): ScreeningDecision[] {
  if (userRole === 'OWNER') return decisions;
  if (userRole === 'REVIEWER' && requestingUserId) {
    return decisions.filter((decision) => decision.reviewerId === requestingUserId);
  }
  return [];
}

export class ScreeningService {
  async submitDecision(
    projectId: string,
    paperId: string,
    reviewerId: string,
    data: {
      stage: ScreeningStage;
      decision: ScreeningDecisionValue;
      exclusionReasonId?: string;
      comment?: string;
    }
  ): Promise<ScreeningDecision> {
    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);
    
    return db.runTransaction(async (transaction) => {
      const paperDoc = await transaction.get(paperRef);
      if (!paperDoc.exists) {
        throw new NotFoundError('Paper not found');
      }

      const paper = paperDoc.data() as Paper;
      const decisionRef = paperRef.collection('screeningDecisions').doc(`${reviewerId}_${data.stage}`);
      const decisionsQuery = paperRef.collection('screeningDecisions')
        .where('stage', '==', data.stage);
      // Every read used for consensus must be part of this transaction. A
      // separate query after the decision write can observe an interleaving
      // reviewer vote and incorrectly resolve a conflict.
      const decisionsSnapshot = await transaction.get(decisionsQuery);
      const now = new Date().toISOString();

      const decision: ScreeningDecision = {
        id: decisionRef.id,
        projectId,
        paperId,
        reviewerId,
        stage: data.stage,
        decision: data.decision,
        exclusionReasonId: data.exclusionReasonId,
        comment: data.comment,
        createdAt: now,
        updatedAt: now,
      };

      // Collect existing decisions plus the newly set one
      const existingDecisions = decisionsSnapshot.docs
        .filter((d) => d.id !== decisionRef.id)
        .map((d) => d.data() as ScreeningDecision);
      
      const allStageDecisions = [...existingDecisions, decision];
      transaction.set(decisionRef, decision, { merge: true });

      const { nextStatus, isConflict } = evaluateScreeningConsensus(
        paper.status,
        data.stage,
        allStageDecisions,
      );

      transaction.update(paperRef, {
        status: nextStatus,
        isConflict,
        screeningStage: data.stage,
        updatedAt: now,
      });

      return decision;
    });
  }

  async resolveConflict(
    projectId: string,
    paperId: string,
    resolverUserId: string,
    data: {
      stage: ScreeningStage;
      finalDecision: 'INCLUDE' | 'EXCLUDE';
      reason?: string;
      exclusionReasonId?: string;
    }
  ): Promise<{ paperId: string; status: string; isConflict: boolean }> {
    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);

    return db.runTransaction(async (transaction) => {
      const paperDoc = await transaction.get(paperRef);
      if (!paperDoc.exists) {
        throw new NotFoundError('Paper not found');
      }

      const now = new Date().toISOString();
      let nextStatus = 'EXCLUDED';

      if (data.finalDecision === 'INCLUDE') {
        nextStatus = data.stage === 'TITLE_ABSTRACT' ? 'SCREENING_FULL_TEXT' : 'INCLUDED';
      }

      transaction.update(paperRef, {
        status: nextStatus,
        isConflict: false,
        conflictResolvedBy: resolverUserId,
        conflictResolvedReason: data.reason || '',
        exclusionReasonId: data.exclusionReasonId || null,
        updatedAt: now,
      });

      return {
        paperId,
        status: nextStatus,
        isConflict: false,
      };
    });
  }

  async getDecisions(
    projectId: string,
    paperId: string,
    requestingUserId?: string,
    userRole?: string
  ): Promise<ScreeningDecision[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId)
      .collection('screeningDecisions')
      .get();

    const decisions = snapshot.docs.map((doc) => doc.data() as ScreeningDecision);

    return projectScreeningDecisions(decisions, userRole, requestingUserId);
  }
}

