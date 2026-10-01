import { db } from '../../config/firebase.js';
import { NotFoundError, BadRequestError } from '../../shared/errors/app-error.js';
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
    
    return db.runTransaction(async (transaction) => {
      const paperDoc = await transaction.get(paperRef);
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

      transaction.set(decisionRef, decision, { merge: true });

      // Read all decisions for this stage to evaluate double-blind consensus
      const decisionsQuery = await paperRef.collection('screeningDecisions')
        .where('stage', '==', data.stage)
        .get();

      // Collect existing decisions plus the newly set one
      const existingDecisions = decisionsQuery.docs
        .filter((d) => d.id !== decisionRef.id)
        .map((d) => d.data() as ScreeningDecision);
      
      const allStageDecisions = [...existingDecisions, decision];

      let nextStatus = paper.status;
      let isConflict = false;

      // If we have at least 2 reviewer votes for double-blind:
      if (allStageDecisions.length >= 2) {
        const decisions = allStageDecisions.map((d) => d.decision);
        const hasUncertain = decisions.includes('UNCERTAIN');
        const allInclude = decisions.every((d) => d === 'INCLUDE');
        const allExclude = decisions.every((d) => d === 'EXCLUDE');

        if (allInclude) {
          nextStatus = data.stage === 'TITLE_ABSTRACT' ? 'SCREENING_FULL_TEXT' : 'INCLUDED';
          isConflict = false;
        } else if (allExclude) {
          nextStatus = 'EXCLUDED';
          isConflict = false;
        } else if (hasUncertain || (decisions.includes('INCLUDE') && decisions.includes('EXCLUDE'))) {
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

    // If user is regular REVIEWER and less than 2 decisions exist, only show own decision
    if (userRole === 'REVIEWER' && requestingUserId) {
      const ownDecisions = decisions.filter((d) => d.reviewerId === requestingUserId);
      return ownDecisions;
    }

    return decisions;
  }
}

