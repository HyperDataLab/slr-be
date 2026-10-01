import { db } from '../../config/firebase.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { ExtractionConsensus, ExtractionRecord, ExtractionTemplate } from './extraction.types.js';
import { ReviewAssignmentsService } from '../review-assignments/review-assignments.service.js';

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
  private reviewAssignmentsService = new ReviewAssignmentsService();
  async createTemplate(projectId: string, data: { templateId?: string; name: string; description?: string; dataExtractionProcessId?: string; fields?: any[]; sections?: any[] }): Promise<ExtractionTemplate> {
    const templatesRef = db.collection('projects').doc(projectId).collection('extractionTemplates');
    const templateRef = data.templateId ? templatesRef.doc(data.templateId) : templatesRef.doc();
    const template: ExtractionTemplate = {
      id: templateRef.id,
      projectId,
      name: data.name,
      fields: data.fields,
      description: data.description,
      dataExtractionProcessId: data.dataExtractionProcessId,
      sections: data.sections,
      createdAt: new Date().toISOString(),
    };
    await templateRef.set(template, { merge: Boolean(data.templateId) });
    return template;
  }

  async listTemplates(projectId: string): Promise<ExtractionTemplate[]> {
    const snapshot = await db.collection('projects').doc(projectId).collection('extractionTemplates').get();
    return snapshot.docs.map((doc) => doc.data() as ExtractionTemplate);
  }

  async getTemplate(projectId: string, templateId: string): Promise<ExtractionTemplate> {
    const snapshot = await db.collection('projects').doc(projectId).collection('extractionTemplates').doc(templateId).get();
    if (!snapshot.exists) throw new NotFoundError('Extraction template not found');
    return snapshot.data() as ExtractionTemplate;
  }

  async deleteTemplate(projectId: string, templateId: string): Promise<void> {
    const templateRef = db.collection('projects').doc(projectId).collection('extractionTemplates').doc(templateId);
    const snapshot = await templateRef.get();
    if (!snapshot.exists) throw new NotFoundError('Extraction template not found');
    await templateRef.delete();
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
    const recordRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId)
      .collection('extractionRecords').doc(reviewerId);
    const previousSnapshot = await recordRef.get();
    const submitted = await this.submitRecord(projectId, paperId, reviewerId, data);
    const draft = { ...submitted, status: 'DRAFT' as const, updatedAt: new Date().toISOString() };
    await recordRef.set(draft, { merge: true });
    const previousValues = (previousSnapshot.data() as ExtractionRecord | undefined)?.values || {};
    const auditBatch = db.batch();
    Object.keys({ ...previousValues, ...data.values }).forEach((fieldId) => {
      const oldValue = stableValue(previousValues[fieldId]);
      const newValue = stableValue(data.values[fieldId]);
      if (oldValue === newValue) return;
      const auditRef = db.collection('projects').doc(projectId).collection('extractionAuditLogs').doc();
      auditBatch.set(auditRef, {
        id: auditRef.id,
        projectId,
        paperId,
        fieldId,
        userId: reviewerId,
        oldValue: previousValues[fieldId] ?? null,
        newValue: data.values[fieldId] ?? null,
        createdAt: draft.updatedAt,
      });
    });
    await auditBatch.commit();
    return draft;
  }

  async getEditableGrid(projectId: string) {
    const projectRef = db.collection('projects').doc(projectId);
    const [papersSnapshot, assignments] = await Promise.all([
      projectRef.collection('papers').get(),
      this.reviewAssignmentsService.listForPhase(projectId, 'DATA_EXTRACTION'),
    ]);
    const assignedPaperIds = new Set(assignments.map((assignment) => String(assignment.paperId)));
    const rows: Array<{ rowId: string; paperTitle: string; citation: string; cells: Record<string, any> }> = [];
    const fieldIds = new Set<string>();
    for (const paperDoc of papersSnapshot.docs) {
      if (assignedPaperIds.size && !assignedPaperIds.has(paperDoc.id)) continue;
      const paper = paperDoc.data() as Record<string, any>;
      const consensus = await paperDoc.ref.collection('extractionConsensus').doc('current').get();
      const records = await paperDoc.ref.collection('extractionRecords').get();
      const values = (consensus.data()?.values || records.docs[0]?.data()?.values || {}) as Record<string, any>;
      Object.keys(values).forEach((fieldId) => fieldIds.add(fieldId));
      rows.push({
        rowId: paperDoc.id,
        paperTitle: String(paper.title || 'Untitled Paper'),
        citation: String(paper.doi || paper.url || ''),
        cells: Object.fromEntries(Object.entries(values).map(([fieldId, value]) => [fieldId, {
          value: value == null ? null : String(value),
          paperId: paperDoc.id,
          fieldId,
          matrixColumnId: null,
          matrixRowIndex: null,
        }])),
      });
    }
    return {
      columns: Array.from(fieldIds).map((fieldId) => ({
        fieldId,
        headerName: fieldId,
        sectionName: 'Extraction',
        displayFieldName: fieldId,
        fieldType: 'TEXT',
        options: [],
      })),
      rows,
    };
  }

  async listAssignedPapers(projectId: string, requestingUserId: string, userRole: string | undefined) {
    const projectRef = db.collection('projects').doc(projectId);
    const [papersSnapshot, assignments] = await Promise.all([
      projectRef.collection('papers').get(),
      this.reviewAssignmentsService.listForPhase(projectId, 'DATA_EXTRACTION'),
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

  async addComment(projectId: string, paperId: string, reviewerId: string, text: string, fieldId?: string) {
    const recordRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId)
      .collection('extractionRecords').doc(reviewerId);
    const recordDoc = await recordRef.get();
    if (!recordDoc.exists) throw new NotFoundError('Extraction record not found');
    const record = recordDoc.data() as ExtractionRecord;
    const comment = { authorId: reviewerId, text, fieldId, createdAt: new Date().toISOString() };
    const comments = [...(record.comments || []), comment];
    await recordRef.set({ comments, updatedAt: comment.createdAt }, { merge: true });
    return { ...record, comments, updatedAt: comment.createdAt };
  }

  async getAuditLogs(projectId: string, paperId: string, fieldId?: string) {
    const snapshot = await db.collection('projects').doc(projectId).collection('extractionAuditLogs').get();
    return snapshot.docs
      .map((doc) => doc.data())
      .filter((log) => String(log.paperId) === paperId && (!fieldId || String(log.fieldId) === fieldId));
  }

  async reopen(projectId: string, paperId: string, actorId: string, target: number) {
    const assignment = (await this.reviewAssignmentsService.listForPhase(projectId, 'DATA_EXTRACTION'))
      .find((item) => item.paperId === paperId);
    const recordsRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId).collection('extractionRecords');
    const recordsSnapshot = await recordsRef.get();
    const reviewerIds = assignment?.reviewerIds || recordsSnapshot.docs.map((doc) => doc.id);
    const selectedReviewerIds = target === 0
      ? reviewerIds.slice(0, 1)
      : target === 1
        ? reviewerIds.slice(1, 2)
        : reviewerIds;
    if (!selectedReviewerIds.length) throw new NotFoundError('No extraction record found to reopen');
    const now = new Date().toISOString();
    const batch = db.batch();
    selectedReviewerIds.forEach((reviewerId) => {
      const recordRef = recordsRef.doc(reviewerId);
      batch.set(recordRef, { status: 'REOPENED', updatedAt: now, resolvedBy: null }, { merge: true });
    });
    const auditRef = db.collection('projects').doc(projectId).collection('auditLogs').doc();
    batch.set(auditRef, {
      id: auditRef.id,
      projectId,
      resourceType: 'ExtractionRecord',
      resourceId: paperId,
      eventType: 'EXTRACTION_REOPENED',
      actorId,
      target,
      reviewerIds: selectedReviewerIds,
      timestamp: now,
    });
    await batch.commit();
    return { paperId, reviewerIds: selectedReviewerIds, status: 'REOPENED' as const };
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
