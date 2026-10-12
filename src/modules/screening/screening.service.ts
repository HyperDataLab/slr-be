import { db } from '../../config/firebase.js';
import { NotFoundError, BadRequestError } from '../../shared/errors/app-error.js';
import { ScreeningDecision, ScreeningStage, ScreeningDecisionValue } from './screening.types.js';
import { Paper } from '../papers/papers.types.js';
import type { QueryDocumentSnapshot, Transaction } from 'firebase-admin/firestore';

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
    if (data.decision === 'EXCLUDE' && !data.comment?.trim()) {
      throw new BadRequestError('A reason/comment is required when excluding a paper');
    }

    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);
    const decisionsQuery = paperRef.collection('screeningDecisions')
      .where('stage', '==', data.stage);
    
    return db.runTransaction(async (transaction: Transaction) => {
      const aiAnalysisRef = paperRef.collection('aiAnalysis').doc(data.stage === 'FULL_TEXT' ? '1' : '0');
      const [paperDoc, decisionsSnapshot, aiAnalysisDoc] = await Promise.all([
        transaction.get(paperRef),
        transaction.get(decisionsQuery),
        transaction.get(aiAnalysisRef),
      ]);
      if (!paperDoc.exists) {
        throw new NotFoundError('Paper not found');
      }

      const paper = paperDoc.data() as Paper;
      const decisionRef = paperRef.collection('screeningDecisions').doc(`${reviewerId}_${data.stage}`);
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
        .filter((d: QueryDocumentSnapshot) => d.id !== decisionRef.id)
        .map((d: QueryDocumentSnapshot) => d.data() as ScreeningDecision);
      
      const allStageDecisions = [...existingDecisions, decision];
      const aiDecision = aiAnalysisDoc.exists
        ? this.aiDecisionValue(aiAnalysisDoc.data()?.recommendation)
        : null;
      const votes = [
        ...allStageDecisions.map((item) => item.decision),
        ...(aiDecision ? [aiDecision] : []),
      ];

      let nextStatus = paper.status;
      let isConflict = false;

      // Two votes complete screening, regardless of whether a vote came from a person or AI.
      if (votes.length >= 2) {
        const hasUncertain = votes.includes('UNCERTAIN');
        const allInclude = votes.every((vote) => vote === 'INCLUDE');
        const allExclude = votes.every((vote) => vote === 'EXCLUDE');

        if (allInclude) {
          nextStatus = data.stage === 'TITLE_ABSTRACT' ? 'SCREENING_FULL_TEXT' : 'INCLUDED';
          isConflict = false;
        } else if (allExclude) {
          nextStatus = 'EXCLUDED';
          isConflict = false;
        } else if (hasUncertain || (votes.includes('INCLUDE') && votes.includes('EXCLUDE'))) {
          // Disagreement exists -> flag conflict for Lead Reviewer
          isConflict = true;
        }
      } else {
        // Single vote received so far in double-blind mode:
        // Paper stays in current screening stage, waiting for peer reviewer
        if (data.stage === 'TITLE_ABSTRACT' && paper.status === 'IMPORTED') {
          nextStatus = 'SCREENING_TITLE_ABSTRACT';
        }
      }

      transaction.set(decisionRef, decision, { merge: true });
      transaction.update(paperRef, {
        status: nextStatus,
        isConflict,
        screeningStage: data.stage,
        updatedAt: now,
      });

      return decision;
    });
  }

  async reconcileAiDecision(
    projectId: string,
    paperId: string,
    stage: ScreeningStage,
  ): Promise<void> {
    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);
    const aiAnalysisRef = paperRef.collection('aiAnalysis').doc(stage === 'FULL_TEXT' ? '1' : '0');
    const decisionsQuery = paperRef.collection('screeningDecisions').where('stage', '==', stage);

    await db.runTransaction(async (transaction: Transaction) => {
      const [paperDoc, decisionsSnapshot, aiAnalysisDoc] = await Promise.all([
        transaction.get(paperRef),
        transaction.get(decisionsQuery),
        transaction.get(aiAnalysisRef),
      ]);
      if (!paperDoc.exists || !aiAnalysisDoc.exists) return;

      const paper = paperDoc.data() as Paper;
      const aiDecision = this.aiDecisionValue(aiAnalysisDoc.data()?.recommendation);
      if (!aiDecision) return;

      const votes = [
        ...decisionsSnapshot.docs.map((doc: QueryDocumentSnapshot) =>
          (doc.data() as ScreeningDecision).decision,
        ),
        aiDecision,
      ];
      let nextStatus = paper.status;
      let isConflict = false;

      if (votes.length >= 2) {
        if (votes.every((vote) => vote === 'INCLUDE')) {
          nextStatus = stage === 'TITLE_ABSTRACT' ? 'SCREENING_FULL_TEXT' : 'INCLUDED';
        } else if (votes.every((vote) => vote === 'EXCLUDE')) {
          nextStatus = 'EXCLUDED';
        } else if (
          votes.includes('UNCERTAIN') ||
          (votes.includes('INCLUDE') && votes.includes('EXCLUDE'))
        ) {
          isConflict = true;
        }
      } else if (stage === 'TITLE_ABSTRACT' && paper.status === 'IMPORTED') {
        nextStatus = 'SCREENING_TITLE_ABSTRACT';
      }

      transaction.update(paperRef, {
        status: nextStatus,
        isConflict,
        screeningStage: stage,
        updatedAt: new Date().toISOString(),
      });
    });
  }

  private aiDecisionValue(value: unknown): ScreeningDecisionValue | null {
    if (value === 0 || value === '0') return 'INCLUDE';
    if (value === 1 || value === '1') return 'EXCLUDE';
    if (value === 2 || value === '2') return 'UNCERTAIN';
    return null;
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

    return db.runTransaction(async (transaction: Transaction) => {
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

    const decisions = snapshot.docs.map((doc: QueryDocumentSnapshot) => doc.data() as ScreeningDecision);

    // If user is regular REVIEWER and less than 2 decisions exist, only show own decision
    if (userRole === 'REVIEWER' && requestingUserId) {
      const ownDecisions = decisions.filter((d: ScreeningDecision) => d.reviewerId === requestingUserId);
      return ownDecisions;
    }

    return decisions;
  }
}

