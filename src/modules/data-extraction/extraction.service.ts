import { db } from '../../config/firebase.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { ExtractionConsensus, ExtractionRecord, ExtractionTemplate } from './extraction.types.js';

function stableValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, nested]) => `${JSON.stringify(key)}:${stableValue(nested)}`).join(',')}}`;
}

export function buildFieldConflicts(records: Pick<ExtractionRecord, 'reviewerId' | 'values'>[]): Record<string, { reviewerValues: Record<string, any> }> {
  const fieldIds = new Set(records.flatMap((record) => Object.keys(record.values || {})));
  const conflicts: Record<string, { reviewerValues: Record<string, any> }> = {};
  fieldIds.forEach((fieldId) => {
    const values = records.map((record) => ({ reviewerId: record.reviewerId, value: record.values?.[fieldId] }));
    if (new Set(values.map(({ value }) => stableValue(value))).size > 1) {
      conflicts[fieldId] = {
        reviewerValues: Object.fromEntries(values.map(({ reviewerId, value }) => [reviewerId, value])),
      };
    }
  });
  return conflicts;
}

export function getExtractionStatus(recordCount: number, fieldConflicts: Record<string, unknown>): ExtractionRecord['status'] {
  if (recordCount < 2) return 'SUBMITTED';
  return Object.keys(fieldConflicts).length ? 'AWAITING_CONSENSUS' : 'RESOLVED';
}

export class ExtractionService {
  async createTemplate(projectId: string, data: { name: string; fields: any[] }): Promise<ExtractionTemplate> {
    const templateRef = db.collection('projects').doc(projectId).collection('extractionTemplates').doc();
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
    const snapshot = await db.collection('projects').doc(projectId).collection('extractionTemplates').get();
    return snapshot.docs.map((doc) => doc.data() as ExtractionTemplate);
  }

  async submitRecord(
    projectId: string,
    paperId: string,
    reviewerId: string,
    data: { templateId?: string; values: Record<string, any> },
  ): Promise<ExtractionRecord> {
    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);
    const recordRef = paperRef.collection('extractionRecords').doc(reviewerId);

    return db.runTransaction(async (transaction) => {
      const paperDoc = await transaction.get(paperRef);
      const recordsSnapshot = await transaction.get(paperRef.collection('extractionRecords'));
      if (!paperDoc.exists) throw new NotFoundError('Paper not found');

      const now = new Date().toISOString();
      const currentRecords = recordsSnapshot.docs
        .filter((doc) => doc.id !== reviewerId)
        .map((doc) => doc.data() as ExtractionRecord);
      const provisional = { reviewerId, values: data.values };
      const allRecords = [...currentRecords, provisional];
      const fieldConflicts = buildFieldConflicts(allRecords);
      const status = getExtractionStatus(allRecords.length, fieldConflicts);
      const previous = recordsSnapshot.docs.find((doc) => doc.id === reviewerId)?.data() as ExtractionRecord | undefined;
      const record: ExtractionRecord = {
        id: recordRef.id,
        projectId,
        paperId,
        reviewerId,
        templateId: data.templateId,
        values: data.values,
        status,
        fieldConflicts: Object.keys(fieldConflicts).length ? fieldConflicts : undefined,
        submittedAt: now,
        createdAt: previous?.createdAt || now,
        updatedAt: now,
      };

      transaction.set(recordRef, record, { merge: true });
      recordsSnapshot.docs
        .filter((doc) => doc.id !== reviewerId)
        .forEach((doc) => transaction.update(doc.ref, {
          status,
          fieldConflicts: Object.keys(fieldConflicts).length ? fieldConflicts : null,
          updatedAt: now,
        }));
      return record;
    });
  }

  async getRecords(projectId: string, paperId: string, requestingUserId: string, userRole: string | undefined): Promise<ExtractionRecord[]> {
    const snapshot = await db.collection('projects').doc(projectId).collection('papers').doc(paperId).collection('extractionRecords').get();
    const records = snapshot.docs.map((doc) => doc.data() as ExtractionRecord);
    if (userRole === 'OWNER') return records;
    if (userRole === 'REVIEWER') return records.filter((record) => record.reviewerId === requestingUserId);
    return [];
  }

  async getConsensus(projectId: string, paperId: string): Promise<ExtractionConsensus> {
    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);
    const [paperDoc, consensusDoc, recordsSnapshot] = await Promise.all([
      paperRef.get(),
      paperRef.collection('extractionConsensus').doc('current').get(),
      paperRef.collection('extractionRecords').get(),
    ]);
    if (!paperDoc.exists) throw new NotFoundError('Paper not found');
    if (consensusDoc.exists) return consensusDoc.data() as ExtractionConsensus;
    const records = recordsSnapshot.docs.map((doc) => doc.data() as ExtractionRecord);
    const fieldConflicts = buildFieldConflicts(records);
    const derivedStatus = getExtractionStatus(records.length, fieldConflicts);
    return {
      id: 'current',
      projectId,
      paperId,
      status: derivedStatus === 'RESOLVED' ? 'RESOLVED' : 'AWAITING_CONSENSUS',
      values: Object.keys(fieldConflicts).length ? {} : records[0]?.values || {},
      fieldConflicts,
      updatedAt: new Date().toISOString(),
    };
  }

  async saveDraft(projectId: string, paperId: string, reviewerId: string, data: { templateId?: string; values: Record<string, any> }) {
    const submitted = await this.submitRecord(projectId, paperId, reviewerId, data);
    const draft = { ...submitted, status: 'DRAFT' as const, updatedAt: new Date().toISOString() };
    await db.collection('projects').doc(projectId).collection('papers').doc(paperId)
      .collection('extractionRecords').doc(reviewerId).set(draft, { merge: true });
    return draft;
  }

  async listAssignedPapers(projectId: string, requestingUserId: string, userRole: string | undefined) {
    const projectRef = db.collection('projects').doc(projectId);
    const [papersSnapshot, assignmentsSnapshot] = await Promise.all([
      projectRef.collection('papers').get(),
      projectRef.collection('reviewAssignments').where('phase', '==', 'DATA_EXTRACTION').get(),
    ]);
    const assignments = assignmentsSnapshot.docs.map((doc) => doc.data() as { paperId?: string; reviewerIds?: string[]; status?: string });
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

  async addComment(projectId: string, paperId: string, reviewerId: string, text: string) {
    const recordRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId)
      .collection('extractionRecords').doc(reviewerId);
    const recordDoc = await recordRef.get();
    if (!recordDoc.exists) throw new NotFoundError('Extraction record not found');
    const record = recordDoc.data() as ExtractionRecord;
    const comment = { authorId: reviewerId, text, createdAt: new Date().toISOString() };
    const comments = [...(record.comments || []), comment];
    await recordRef.set({ comments, updatedAt: comment.createdAt }, { merge: true });
    return { ...record, comments, updatedAt: comment.createdAt };
  }

  async resolveConsensus(
    projectId: string,
    paperId: string,
    resolverId: string,
    data: { values: Record<string, any>; comment?: string },
  ): Promise<ExtractionConsensus> {
    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);
    const consensusRef = paperRef.collection('extractionConsensus').doc('current');
    return db.runTransaction(async (transaction) => {
      const paperDoc = await transaction.get(paperRef);
      const recordsSnapshot = await transaction.get(paperRef.collection('extractionRecords'));
      if (!paperDoc.exists) throw new NotFoundError('Paper not found');
      if (recordsSnapshot.docs.length < 2) {
        throw new ConflictError('At least two reviewer records are required before resolving extraction', 'EXTRACTION_CONSENSUS_NOT_READY');
      }

      const records = recordsSnapshot.docs.map((doc) => doc.data() as ExtractionRecord);
      const now = new Date().toISOString();
      const consensus: ExtractionConsensus = {
        id: 'current',
        projectId,
        paperId,
        status: 'RESOLVED',
        values: data.values,
        fieldConflicts: buildFieldConflicts(records),
        resolvedBy: resolverId,
        resolutionComment: data.comment,
        resolvedAt: now,
        updatedAt: now,
      };
      transaction.set(consensusRef, consensus, { merge: true });
      recordsSnapshot.docs.forEach((doc) => transaction.update(doc.ref, {
        status: 'RESOLVED',
        resolvedBy: resolverId,
        updatedAt: now,
      }));
      return consensus;
    });
  }

  async getProgress(projectId: string) {
    const projectRef = db.collection('projects').doc(projectId);
    const [papersSnapshot, assignmentsSnapshot] = await Promise.all([
      projectRef.collection('papers').get(),
      projectRef.collection('reviewAssignments').where('phase', '==', 'DATA_EXTRACTION').get(),
    ]);
    const paperIds = new Set(assignmentsSnapshot.docs.map((doc) => String(doc.data().paperId || '').trim()).filter(Boolean));
    if (!paperIds.size) papersSnapshot.docs.forEach((doc) => paperIds.add(doc.id));
    let submittedRecords = 0;
    let resolvedRecords = 0;
    for (const paperId of paperIds) {
      const snapshot = await projectRef.collection('papers').doc(paperId).collection('extractionRecords').get();
      if (!snapshot.empty) submittedRecords += 1;
      if (snapshot.docs.some((doc) => ['RESOLVED'].includes(String(doc.data().status)))) resolvedRecords += 1;
    }
    return {
      totalAssignedPapers: paperIds.size,
      submittedPapers: submittedRecords,
      resolvedPapers: resolvedRecords,
      completionPercentage: paperIds.size ? Math.round((resolvedRecords / paperIds.size) * 100) : 0,
    };
  }

  async exportSnapshot(projectId: string) {
    const projectRef = db.collection('projects').doc(projectId);
    const papersSnapshot = await projectRef.collection('papers').get();
    const rows: Array<Record<string, any>> = [];
    for (const paperDoc of papersSnapshot.docs) {
      const recordsSnapshot = await paperDoc.ref.collection('extractionRecords').get();
      recordsSnapshot.docs.forEach((doc) => rows.push({ paperId: paperDoc.id, ...doc.data() }));
    }
    const exportRef = projectRef.collection('extractionExports').doc();
    const snapshot = { id: exportRef.id, projectId, generatedAt: new Date().toISOString(), rows };
    await exportRef.set(snapshot);
    return snapshot;
  }
}
