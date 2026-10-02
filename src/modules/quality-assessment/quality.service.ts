import { db } from '../../config/firebase.js';
import { QualityAssessment, QualityTemplate } from './quality.types.js';
import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';

export class QualityService {
  async createTemplate(
    projectId: string,
    data: { name: string; criteria: any[] }
  ): Promise<QualityTemplate> {
    const templateRef = db
      .collection('projects')
      .doc(projectId)
      .collection('qualityTemplates')
      .doc();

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
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('qualityTemplates')
      .get();

    return snapshot.docs.map((doc: QueryDocumentSnapshot) => doc.data() as QualityTemplate);
  }

  async submitAssessment(
    projectId: string,
    paperId: string,
    reviewerId: string,
    data: {
      templateId?: string;
      scores: Record<string, { score: number; comment?: string }>;
      totalScore: number;
    }
  ): Promise<QualityAssessment> {
    const assessmentRef = db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId)
      .collection('qualityAssessments')
      .doc(reviewerId);

    const now = new Date().toISOString();
    const assessment: QualityAssessment = {
      id: assessmentRef.id,
      projectId,
      paperId,
      reviewerId,
      templateId: data.templateId,
      scores: data.scores,
      totalScore: data.totalScore,
      createdAt: now,
      updatedAt: now,
    };

    await assessmentRef.set(assessment, { merge: true });
    return assessment;
  }

  async getAssessments(projectId: string, paperId: string): Promise<QualityAssessment[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId)
      .collection('qualityAssessments')
      .get();

    return snapshot.docs.map((doc: QueryDocumentSnapshot) => doc.data() as QualityAssessment);
  }
}
