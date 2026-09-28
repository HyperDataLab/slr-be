import { db } from '../../config/firebase.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { ScreeningDecision, ScreeningStage, ScreeningDecisionValue } from './screening.types.js';
import { Paper } from '../papers/papers.types.js';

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
    
    // We run a transaction to ensure paper status is updated consistently with the decision
    return db.runTransaction(async (transaction) => {
      const paperDoc = await transaction.get(paperRef);
      if (!paperDoc.exists) {
        throw new NotFoundError('Paper not found');
      }

      const paper = paperDoc.data() as Paper;
      
      const decisionRef = paperRef.collection('screeningDecisions').doc(reviewerId);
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

      transaction.set(decisionRef, decision, { merge: true });

      // Basic auto-resolution logic (for single reviewer scenario):
      // If decision is INCLUDE in TITLE_ABSTRACT -> move to FULL_TEXT
      // If decision is INCLUDE in FULL_TEXT -> move to INCLUDED
      // If EXCLUDE -> EXCLUDED
      let nextStatus = paper.status;

      if (data.decision === 'EXCLUDE') {
        nextStatus = 'EXCLUDED';
      } else if (data.decision === 'INCLUDE') {
        if (data.stage === 'TITLE_ABSTRACT') {
          nextStatus = 'SCREENING_FULL_TEXT';
        } else if (data.stage === 'FULL_TEXT') {
          nextStatus = 'INCLUDED';
        }
      }

      if (nextStatus !== paper.status) {
        transaction.update(paperRef, {
          status: nextStatus,
          updatedAt: now,
        });
      }

      return decision;
    });
  }

  async getDecisions(projectId: string, paperId: string): Promise<ScreeningDecision[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId)
      .collection('screeningDecisions')
      .get();

    return snapshot.docs.map((doc) => doc.data() as ScreeningDecision);
  }
}
