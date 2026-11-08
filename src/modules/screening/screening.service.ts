import { db } from '../../config/firebase.js';
import { NotFoundError, BadRequestError, ForbiddenError } from '../../shared/errors/app-error.js';
import { ScreeningDecision, ScreeningStage, ScreeningDecisionValue } from './screening.types.js';
import { Paper } from '../papers/papers.types.js';
import type { QueryDocumentSnapshot, Transaction } from 'firebase-admin/firestore';

import { papersForProject } from '../papers/paper-collection.js';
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
    },
    allowUnassignedReviewer = false,
  ): Promise<ScreeningDecision> {
    if (data.decision === 'EXCLUDE' && !data.comment?.trim()) {
      throw new BadRequestError('A reason/comment is required when excluding a paper');
    }

    const paperRef = papersForProject(db.collection('projects').doc(projectId)).doc(paperId);
    const assignmentRef = db.collection('projects').doc(projectId).collection('reviewProcessPapers').doc(paperId);
    const decisionsQuery = paperRef.collection('screeningDecisions')
      .where('stage', '==', data.stage);
    
    return db.runTransaction(async (transaction: Transaction) => {
      const [paperDoc, decisionsSnapshot, assignmentSnapshot] = await Promise.all([
        transaction.get(paperRef),
        transaction.get(decisionsQuery),
        transaction.get(assignmentRef),
      ]);
      if (!paperDoc.exists) {
        throw new NotFoundError('Paper not found');
      }
      if (!allowUnassignedReviewer) {
        const assignment = assignmentSnapshot.data() || {};
        const reviewerIds = Array.isArray(assignment.reviewerIds)
          ? assignment.reviewerIds
          : Array.isArray(assignment.memberIds)
            ? assignment.memberIds
            : [];
        if (!reviewerIds.map(String).includes(reviewerId)) {
          throw new ForbiddenError('Reviewer is not assigned to this paper', 'REVIEWER_NOT_ASSIGNED');
        }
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

      // Only human reviewer decisions count toward screening consensus.
      const existingDecisions = decisionsSnapshot.docs
        .filter((d: QueryDocumentSnapshot) => d.id !== decisionRef.id)
        .map((d: QueryDocumentSnapshot) => d.data() as ScreeningDecision);
      
      const allStageDecisions = [...existingDecisions, decision];
      const votes = allStageDecisions.map((item) => item.decision);

      let nextStatus = paper.status;
      let isConflict = false;

      // Two human reviewer votes are required before screening can complete or conflict.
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
    const paperRef = papersForProject(db.collection('projects').doc(projectId)).doc(paperId);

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
    const snapshot = await papersForProject(db
      .collection('projects')
      .doc(projectId))
      .doc(paperId)
      .collection('screeningDecisions')
      .get();

    const decisions = snapshot.docs.map((doc: QueryDocumentSnapshot) => doc.data() as ScreeningDecision);

    // Double-blind: a REVIEWER sees only their own decisions
    if (userRole === 'REVIEWER' && requestingUserId) {
      const ownDecisions = decisions.filter((d: ScreeningDecision) => d.reviewerId === requestingUserId);
      return ownDecisions;
    }

    return decisions;
  }
}

