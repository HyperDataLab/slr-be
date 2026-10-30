import axios from 'axios';
import { randomUUID } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { AppError, BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { assertPhasePrerequisites } from '../../shared/utils/phase-order.js';
import {
  buildExtractionCitation,
  extractionTemplateVersionRef,
  isExtractionDocumentData,
  readExtractionAssignment,
  readExtractionTemplate,
} from './extraction.persistence.js';
import { ExtractionAiService } from './extraction-ai.service.js';
import { extractionData, indexExtractionFields, loadExtractionPaperContext, validateExtractionValues } from './extraction.workflow.shared.js';
import type { ExtractionAssignment, ExtractionComment } from './extraction.types.js';

import { papersForProject } from '../papers/paper-collection.js';
function recordVersion(value: unknown): number {
  return isExtractionDocumentData(value) && typeof value.version === 'number' ? value.version : 0;
}

function reviewerIds(assignment: ExtractionAssignment, paperRef: FirebaseFirestore.DocumentReference) {
  return assignment.reviewerIds.map((reviewerId) => paperRef.collection('extractionRecords').doc(reviewerId));
}

export class ExtractionWorkflowAuxiliaryService {
  private readonly aiService = new ExtractionAiService();

  async addComment(
    projectId: string,
    paperId: string,
    fieldId: string,
    reviewerId: string,
    text: string,
    expectedVersion?: number,
  ): Promise<{ comments: ExtractionComment[]; version: number }> {
    const projectRef = db.collection('projects').doc(projectId);
    const paperRef = papersForProject(projectRef).doc(paperId);
    const assignmentRef = projectRef.collection('extractionAssignments').doc(paperId);
    const recordRef = paperRef.collection('extractionRecords').doc(reviewerId);
    const threadId = Buffer.from(`${reviewerId}:${fieldId}`).toString('base64url');
    const threadRef = paperRef.collection('extractionCommentThreads').doc(threadId);
    return db.runTransaction(async (transaction) => {
      const [paperSnapshot, assignmentSnapshot, recordSnapshot, threadSnapshot] = await Promise.all([
        transaction.get(paperRef), transaction.get(assignmentRef), transaction.get(recordRef), transaction.get(threadRef),
      ]);
      const assignment = assignmentSnapshot.exists
        ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data())
        : null;
      if (!paperSnapshot.exists || paperSnapshot.data()?.status !== 'INCLUDED' || !assignment?.reviewerIds.includes(reviewerId)) {
        throw new NotFoundError('Extraction assignment not found');
      }
      const record = extractionData(recordSnapshot.data());
      if (record.status !== 'DRAFT' && record.status !== 'REOPENED') {
        throw new ConflictError('Comments can be added only to the reviewer draft', 'COMMENT_THREAD_CLOSED');
      }
      const templateSnapshot = await transaction.get(extractionTemplateVersionRef(
        projectRef.collection('extractionTemplates').doc(assignment.templateId), assignment.templateVersion,
      ));
      if (!templateSnapshot.exists) throw new ConflictError('Assigned template snapshot is unavailable', 'TEMPLATE_SNAPSHOT_NOT_FOUND');
      const template = readExtractionTemplate(projectId, assignment.templateId, templateSnapshot.data());
      if (!indexExtractionFields(template).has(fieldId)) throw new BadRequestError('Field is not part of the assigned template', 'FIELD_NOT_IN_TEMPLATE');
      const thread = extractionData(threadSnapshot.data());
      const version = recordVersion(thread);
      if (expectedVersion !== undefined && expectedVersion !== version) {
        throw new ConflictError('Comment thread version is stale', 'STALE_COMMENT_VERSION');
      }
      const now = new Date().toISOString();
      const comment: ExtractionComment = {
        id: randomUUID(), projectId, paperId, fieldId, reviewerId, userId: reviewerId, text,
        version: version + 1, createdAt: now, updatedAt: now,
      };
      const comments = Array.isArray(thread.comments) ? thread.comments.filter(isExtractionDocumentData) as unknown as ExtractionComment[] : [];
      transaction.set(threadRef, {
        projectId, paperId, fieldId, reviewerId, comments: [...comments, comment], version: comment.version, updatedAt: now,
      });
      this.writeAudit(transaction, projectRef, paperId, reviewerId, 'COMMENT_ADDED', [fieldId], comment.version, now);
      return { comments: [...comments, comment], version: comment.version };
    });
  }

  async listComments(projectId: string, paperId: string, fieldId: string, viewerId: string, role: string): Promise<ExtractionComment[]> {
    const { assignment } = await loadExtractionPaperContext(projectId, paperId);
    const paperRef = papersForProject(db.collection('projects').doc(projectId)).doc(paperId);
    if (role === 'REVIEWER') {
      if (!assignment.reviewerIds.includes(viewerId)) throw new NotFoundError('Extraction assignment not found');
      const threadId = Buffer.from(`${viewerId}:${fieldId}`).toString('base64url');
      const threadSnapshot = await paperRef.collection('extractionCommentThreads').doc(threadId).get();
      const comments = extractionData(threadSnapshot.data()).comments;
      return Array.isArray(comments) ? comments.filter(isExtractionDocumentData) as unknown as ExtractionComment[] : [];
    }
    if (role !== 'OWNER' && role !== 'LECTURER') throw new NotFoundError('Extraction comments not found');
    await this.requireBothSubmissions(assignment, paperRef);
    const threads = await paperRef.collection('extractionCommentThreads').get();
    return threads.docs.flatMap((document) => {
      const thread = extractionData(document.data());
      return thread.fieldId === fieldId && Array.isArray(thread.comments)
        ? thread.comments.filter(isExtractionDocumentData) as unknown as ExtractionComment[]
        : [];
    });
  }

  async getAiDraft(projectId: string, paperId: string, userId: string, role: string, fieldIds?: string[]) {
    const { paper, assignment, template } = await loadExtractionPaperContext(projectId, paperId);
    if (role === 'REVIEWER' && !assignment.reviewerIds.includes(userId)) throw new NotFoundError('Extraction assignment not found');
    if (role !== 'REVIEWER' && role !== 'OWNER' && role !== 'LECTURER') throw new NotFoundError('Extraction assignment not found');
    if (role !== 'REVIEWER') {
      const paperRef = papersForProject(db.collection('projects').doc(projectId)).doc(paperId);
      await this.requireBothSubmissions(assignment, paperRef);
    }

    const pdf = extractionData(paper.pdf);
    const fullText = extractionData(pdf.fullText);
    const metadataFile = extractionData(paper.metadataFile);
    if (pdf.processingStatus !== 'COMPLETED' || fullText.status !== 'COMPLETED' || typeof metadataFile.url !== 'string') {
      throw new AppError('Completed full text is unavailable for AI extraction', 422, 'FULLTEXT_UNAVAILABLE');
    }
    let sourceUrl: URL;
    try {
      sourceUrl = new URL(metadataFile.url);
    } catch {
      throw new AppError('Stored paper text URL is invalid', 422, 'FULLTEXT_UNAVAILABLE');
    }
    if (sourceUrl.protocol !== 'https:' || sourceUrl.hostname !== 'res.cloudinary.com'
      || sourceUrl.username || sourceUrl.password || (sourceUrl.port && sourceUrl.port !== '443')) {
      throw new AppError('Stored paper text URL is not an approved source', 422, 'FULLTEXT_UNAVAILABLE');
    }
    let markdown: string;
    try {
      const response = await axios.get<unknown>(sourceUrl.toString(), {
        timeout: 30_000, responseType: 'text', maxRedirects: 0,
      });
      if (typeof response.data !== 'string' || response.data.trim().length === 0) throw new Error('Empty full-text response');
      markdown = response.data;
    } catch {
      throw new AppError('Completed full text could not be loaded', 503, 'FULLTEXT_UNAVAILABLE');
    }
    const paperText = markdown.replace(/^```json\r?\n[\s\S]*?\r?\n```\s*/, '').trim();
    return this.aiService.generateDraft({ template, paperText, fieldIds });
  }

  async startPhase(projectId: string, expectedVersion?: number): Promise<{ phaseStatus: 'InProgress'; version: number }> {
    const projectRef = db.collection('projects').doc(projectId);
    return db.runTransaction(async (transaction) => {
      const projectSnapshot = await transaction.get(projectRef);
      if (!projectSnapshot.exists) throw new NotFoundError('Project not found');
      const project = extractionData(projectSnapshot.data());
      const phase = extractionData(project.dataExtraction);
      const currentVersion = recordVersion(phase);
      if (expectedVersion !== undefined && expectedVersion !== currentVersion) throw new ConflictError('Extraction phase version is stale', 'STALE_PHASE_VERSION');
      if (phase.status === 1) throw new ConflictError('Data extraction is already in progress', 'PHASE_ALREADY_STARTED');
      if (phase.status === 2) throw new ConflictError('Completed data extraction cannot be restarted', 'PHASE_ALREADY_COMPLETED');
      assertPhasePrerequisites(project, 'dataExtraction');
      const now = new Date().toISOString();
      const version = currentVersion + 1;
      transaction.set(projectRef, {
        dataExtraction: { ...phase, status: 1, statusText: 'InProgress', startedAt: phase.startedAt || now, updatedAt: now, version },
      }, { merge: true });
      return { phaseStatus: 'InProgress', version };
    });
  }

  async completePhase(projectId: string, expectedVersion?: number): Promise<{ phaseStatus: 'Completed'; version: number }> {
    const projectRef = db.collection('projects').doc(projectId);
    return db.runTransaction(async (transaction) => {
      const projectSnapshot = await transaction.get(projectRef);
      if (!projectSnapshot.exists) throw new NotFoundError('Project not found');
      const project = extractionData(projectSnapshot.data());
      const phase = extractionData(project.dataExtraction);
      const currentVersion = recordVersion(phase);
      if (expectedVersion !== undefined && expectedVersion !== currentVersion) throw new ConflictError('Extraction phase version is stale', 'STALE_PHASE_VERSION');
      if (phase.status === 2) throw new ConflictError('Data extraction is already completed', 'PHASE_ALREADY_COMPLETED');
      const includedPapers = await transaction.get(papersForProject(projectRef).where('status', '==', 'INCLUDED'));
      const validFinalRecords = await Promise.all(includedPapers.docs.map(async (paper) => {
        const paperRef = papersForProject(projectRef).doc(paper.id);
        const [consensusSnapshot, assignmentSnapshot] = await Promise.all([
          transaction.get(paperRef.collection('extractionRecords').doc('consensus')),
          transaction.get(projectRef.collection('extractionAssignments').doc(paper.id)),
        ]);
        const consensus = extractionData(consensusSnapshot.data());
        const assignment = assignmentSnapshot.exists
          ? readExtractionAssignment(projectId, paper.id, assignmentSnapshot.data())
          : null;
        if (consensus.status !== 'COMPLETED' || !assignment
          || consensus.templateId !== assignment.templateId
          || consensus.templateVersion !== assignment.templateVersion
          || !isExtractionDocumentData(consensus.values)
          || !Array.isArray(consensus.findings)
          || consensus.findings.some((finding) => !isExtractionDocumentData(finding) || finding.status === 'PENDING')) {
          return false;
        }
        const reviewerSnapshots = await Promise.all(assignment.reviewerIds.map((reviewerId) => transaction.get(
          paperRef.collection('extractionRecords').doc(reviewerId),
        )));
        if (reviewerSnapshots.some((snapshot) => {
          const reviewerRecord = extractionData(snapshot.data());
          return reviewerRecord.status !== 'SUBMITTED'
            || reviewerRecord.templateId !== assignment.templateId
            || reviewerRecord.templateVersion !== assignment.templateVersion
            || !isExtractionDocumentData(reviewerRecord.values);
        })) return false;

        const templateSnapshot = await transaction.get(extractionTemplateVersionRef(
          projectRef.collection('extractionTemplates').doc(assignment.templateId), assignment.templateVersion,
        ));
        if (!templateSnapshot.exists) return false;
        const template = readExtractionTemplate(projectId, assignment.templateId, templateSnapshot.data());
        try {
          validateExtractionValues(template, consensus.values, true);
        } catch {
          return false;
        }
        return true;
      }));
      if (validFinalRecords.some((valid) => !valid)) {
        throw new ConflictError('Data extraction cannot complete while included papers remain incomplete', 'EXTRACTION_INCOMPLETE');
      }
      const now = new Date().toISOString();
      const version = currentVersion + 1;
      transaction.set(projectRef, {
        dataExtraction: { ...phase, status: 2, statusText: 'Completed', completedAt: now, updatedAt: now, version },
      }, { merge: true });
      return { phaseStatus: 'Completed', version };
    });
  }

  private async requireBothSubmissions(assignment: ExtractionAssignment, paperRef: FirebaseFirestore.DocumentReference): Promise<void> {
    const snapshots = await Promise.all(reviewerIds(assignment, paperRef).map((reference) => reference.get()));
    if (snapshots.some((snapshot) => snapshot.data()?.status !== 'SUBMITTED')) {
      throw new ConflictError('Both assigned reviewers must submit before this operation', 'CONSENSUS_SUBMISSIONS_REQUIRED');
    }
  }

  private writeAudit(
    transaction: FirebaseFirestore.Transaction,
    projectRef: FirebaseFirestore.DocumentReference,
    paperId: string,
    actorId: string,
    action: string,
    fieldIds: string[],
    version: number,
    createdAt: string,
  ): void {
    const auditId = randomUUID();
    transaction.set(papersForProject(projectRef).doc(paperId).collection('extractionAuditLogs').doc(auditId), {
      id: auditId, projectId: projectRef.id, paperId, actorId, action, fieldIds, version, createdAt,
    });
  }
}
