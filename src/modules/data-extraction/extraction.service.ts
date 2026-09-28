import { db } from '../../config/firebase.js';
import { ExtractionRecord, ExtractionTemplate } from './extraction.types.js';

export class ExtractionService {
  async createTemplate(
    projectId: string,
    data: { name: string; fields: any[] }
  ): Promise<ExtractionTemplate> {
    const templateRef = db
      .collection('projects')
      .doc(projectId)
      .collection('extractionTemplates')
      .doc();

    const template: ExtractionTemplate = {
      id: templateRef.id,
      projectId,
      name: data.name,
      fields: data.fields,
      createdAt: new Date().toISOString(),
    };

    await templateRef.set(template);
    return template;
  }

  async listTemplates(projectId: string): Promise<ExtractionTemplate[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('extractionTemplates')
      .get();

    return snapshot.docs.map((doc) => doc.data() as ExtractionTemplate);
  }

  async submitRecord(
    projectId: string,
    paperId: string,
    reviewerId: string,
    data: {
      templateId?: string;
      values: Record<string, any>;
    }
  ): Promise<ExtractionRecord> {
    const recordRef = db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId)
      .collection('extractionRecords')
      .doc(reviewerId);

    const now = new Date().toISOString();
    const record: ExtractionRecord = {
      id: recordRef.id,
      projectId,
      paperId,
      reviewerId,
      templateId: data.templateId,
      values: data.values,
      createdAt: now,
      updatedAt: now,
    };

    await recordRef.set(record, { merge: true });
    return record;
  }

  async getRecords(projectId: string, paperId: string): Promise<ExtractionRecord[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId)
      .collection('extractionRecords')
      .get();

    return snapshot.docs.map((doc) => doc.data() as ExtractionRecord);
  }
}
