import { db } from '../../config/firebase.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { QualityAssessment, QualityConsensus, QualityTemplate } from './quality.types.js';
import { ReviewAssignmentsService } from '../review-assignments/review-assignments.service.js';

export function sameQualityScores(
  left: Pick<QualityAssessment, 'scores' | 'totalScore'>,
  right: Pick<QualityAssessment, 'scores' | 'totalScore'>,
): boolean {
  const normalize = (scores: Record<string, { score: number; comment?: string }>) => Object.fromEntries(
    Object.entries(scores).sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey)),
  );
  return left.totalScore === right.totalScore
    && JSON.stringify(normalize(left.scores)) === JSON.stringify(normalize(right.scores));
}

export function calculateQualityConsensus(
  assessments: QualityAssessment[],
): Pick<QualityConsensus, 'status' | 'scores' | 'totalScore'> {
  if (assessments.length < 2) return { status: 'PENDING' };
  if (sameQualityScores(assessments[0], assessments[1])) {
    return { status: 'RESOLVED', scores: assessments[0].scores, totalScore: assessments[0].totalScore };
  }
  return { status: 'AWAITING_CONSENSUS' };
}

export class QualityService {
  private reviewAssignmentsService = new ReviewAssignmentsService();
  async createTemplate(projectId: string, data: { name: string; criteria: any[] }): Promise<QualityTemplate> {
    const templateRef = db.collection('projects').doc(projectId).collection('qualityTemplates').doc();
    const template: QualityTemplate = {
      id: templateRef.id,
      projectId,
      name: data.name,
      criteria: data.criteria,
      createdAt: new Date().toISOString(),
    };
    await templateRef.set(template);
    return template;
  }

  async listTemplates(projectId: string): Promise<QualityTemplate[]> {
    const snapshot = await db.collection('projects').doc(projectId).collection('qualityTemplates').get();
    return snapshot.docs.map((doc) => doc.data() as QualityTemplate);
  }

  async saveChecklists(projectId: string, templateId: string, checklists: Array<{ checklistId?: string | null; name: string; criteria?: any[] }>) {
    const templateRef = db.collection('projects').doc(projectId).collection('qualityTemplates').doc(templateId);
    const templateSnapshot = await templateRef.get();
    if (!templateSnapshot.exists) throw new NotFoundError('Quality template not found');
    const normalized = checklists.map((checklist) => ({
      checklistId: checklist.checklistId || templateId,
      name: checklist.name,
      criteria: checklist.criteria || [],
    }));
    await templateRef.set({ checklists: normalized, updatedAt: new Date().toISOString() }, { merge: true });
    return normalized;
  }

  async saveCriteria(projectId: string, templateId: string, criteria: Array<{ criterionId?: string | null; question: string }>) {
    const templateRef = db.collection('projects').doc(projectId).collection('qualityTemplates').doc(templateId);
    const templateSnapshot = await templateRef.get();
    if (!templateSnapshot.exists) throw new NotFoundError('Quality template not found');
    const normalized = criteria.map((criterion, index) => ({
      id: criterion.criterionId || `${templateId}_criterion_${index + 1}`,
      question: criterion.question,
      description: criterion.question,
      maxScore: 1,
      weight: 1,
    }));
    await templateRef.set({ criteria: normalized, updatedAt: new Date().toISOString() }, { merge: true });
    return normalized;
  }

  async submitAssessment(
    projectId: string,
    paperId: string,
    reviewerId: string,
    data: {
      templateId?: string;
      scores: Record<string, { score: number; comment?: string }>;
      totalScore: number;
    },
  ): Promise<QualityAssessment> {
    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);
    const assessmentRef = paperRef.collection('qualityAssessments').doc(reviewerId);

    return db.runTransaction(async (transaction) => {
      const paperDoc = await transaction.get(paperRef);
      const existingSnapshot = await transaction.get(paperRef.collection('qualityAssessments'));
      if (!paperDoc.exists) throw new NotFoundError('Paper not found');

      const now = new Date().toISOString();
      const assessment: QualityAssessment = {
        id: assessmentRef.id,
        projectId,
        paperId,
        reviewerId,
        templateId: data.templateId,
        scores: data.scores,
        totalScore: data.totalScore,
        status: 'SUBMITTED',
        createdAt: (existingSnapshot.docs.find((doc) => doc.id === reviewerId)?.data()?.createdAt as string) || now,
        updatedAt: now,
      };
      transaction.set(assessmentRef, assessment, { merge: true });
      return assessment;
    });
  }

  async getAssessments(
    projectId: string,
    paperId: string,
    requestingUserId: string,
    userRole: string | undefined,
  ): Promise<QualityAssessment[]> {
    const snapshot = await db.collection('projects').doc(projectId).collection('papers').doc(paperId).collection('qualityAssessments').get();
    const assessments = snapshot.docs.map((doc) => doc.data() as QualityAssessment);
    if (userRole === 'OWNER') return assessments;
    if (userRole === 'REVIEWER') return assessments.filter((assessment) => assessment.reviewerId === requestingUserId);
    return [];
  }

  async getConsensus(projectId: string, paperId: string): Promise<QualityConsensus> {
    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);
    const [paperDoc, consensusDoc, assessmentsSnapshot] = await Promise.all([
      paperRef.get(),
      paperRef.collection('qualityConsensus').doc('current').get(),
      paperRef.collection('qualityAssessments').get(),
    ]);
    if (!paperDoc.exists) throw new NotFoundError('Paper not found');
    if (consensusDoc.exists) return consensusDoc.data() as QualityConsensus;
    const derived = calculateQualityConsensus(assessmentsSnapshot.docs.map((doc) => doc.data() as QualityAssessment));
    return {
      id: 'current',
      projectId,
      paperId,
      ...derived,
      updatedAt: new Date().toISOString(),
    };
  }

  async resolveConsensus(
    projectId: string,
    paperId: string,
    resolverId: string,
    data: { scores: Record<string, { score: number; comment?: string }>; totalScore: number; comment?: string },
  ): Promise<QualityConsensus> {
    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);
    const consensusRef = paperRef.collection('qualityConsensus').doc('current');
    return db.runTransaction(async (transaction) => {
      const paperDoc = await transaction.get(paperRef);
      const assessmentsSnapshot = await transaction.get(paperRef.collection('qualityAssessments'));
      if (!paperDoc.exists) throw new NotFoundError('Paper not found');
      if (assessmentsSnapshot.docs.length < 2) {
        throw new ConflictError('At least two reviewer assessments are required before resolving consensus', 'QA_CONSENSUS_NOT_READY');
      }

      const now = new Date().toISOString();
      const consensus: QualityConsensus = {
        id: 'current',
        projectId,
        paperId,
        status: 'RESOLVED',
        scores: data.scores,
        totalScore: data.totalScore,
        resolvedBy: resolverId,
        resolutionComment: data.comment,
        resolvedAt: now,
        updatedAt: now,
      };
      transaction.set(consensusRef, consensus, { merge: true });
      assessmentsSnapshot.docs.forEach((doc) => transaction.update(doc.ref, { status: 'REOPENED', updatedAt: now }));
      return consensus;
    });
  }

  async listAssignedPapers(projectId: string, requestingUserId: string, userRole: string | undefined) {
    const projectRef = db.collection('projects').doc(projectId);
    const [papersSnapshot, assignments] = await Promise.all([
      projectRef.collection('papers').get(),
      this.reviewAssignmentsService.listForPhase(projectId, 'QUALITY_ASSESSMENT'),
    ]);
    const assignedByPaper = new Map(assignments.map((assignment) => [String(assignment.paperId), assignment]));
    return papersSnapshot.docs
      .map((doc): { id: string; title?: unknown; status?: unknown } => {
        const paper = doc.data() as Record<string, unknown>;
        return { id: doc.id, ...paper } as { id: string; title?: unknown; status?: unknown };
      })
      .filter((paper) => {
        const assignment = assignedByPaper.get(paper.id);
        return assignment?.status !== 'REVOKED'
          && (userRole === 'OWNER' || userRole === 'VIEWER' || assignment?.reviewerIds?.includes(requestingUserId));
      })
      .map((paper) => ({
        paperId: paper.id,
        title: String(paper.title || 'Untitled Paper'),
        status: String(paper.status || 'IMPORTED'),
        assigned: assignedByPaper.get(paper.id)?.reviewerIds?.includes(requestingUserId) || userRole === 'OWNER',
      }));
  }

  async getProgress(projectId: string) {
    const papers = await this.listAssignedPapers(projectId, '', 'OWNER');
    let submitted = 0;
    let resolved = 0;
    for (const paper of papers) {
      const assessments = await this.getAssessments(projectId, paper.paperId, '', 'OWNER');
      if (assessments.length) submitted += 1;
      const consensus = await this.getConsensus(projectId, paper.paperId);
      if (consensus.status === 'RESOLVED') resolved += 1;
    }
    return {
      totalAssignedPapers: papers.length,
      submittedPapers: submitted,
      resolvedPapers: resolved,
      completionPercentage: papers.length ? Math.round((resolved / papers.length) * 100) : 0,
    };
  }

  async exportSnapshot(projectId: string) {
    const papers = await this.listAssignedPapers(projectId, '', 'OWNER');
    const rows = [];
    for (const paper of papers) {
      rows.push({
        paperId: paper.paperId,
        title: paper.title,
        assessments: await this.getAssessments(projectId, paper.paperId, '', 'OWNER'),
        consensus: await this.getConsensus(projectId, paper.paperId),
      });
    }
    const exportRef = db.collection('projects').doc(projectId).collection('qualityExports').doc();
    const snapshot = { id: exportRef.id, projectId, generatedAt: new Date().toISOString(), rows };
    await exportRef.set(snapshot);
    return snapshot;
  }
}
