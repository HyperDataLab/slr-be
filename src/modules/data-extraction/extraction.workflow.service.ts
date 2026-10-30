import { randomUUID } from 'node:crypto';
import type { Transaction } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import {
  buildExtractionCitation,
  extractionTemplateVersionRef,
  isExtractionDocumentData,
  mergeExtractionValues,
  readExtractionAssignment,
  readExtractionTemplate,
} from './extraction.persistence.js';
import {
  extractionData,
  extractionValuesEqual,
  indexExtractionFields,
  loadExtractionPaperContext,
  validateExtractionValues,
} from './extraction.workflow.shared.js';
import type {
  ExtractionAssignment,
  ExtractionConsensusAnalysis,
  ExtractionConsensusRecord,
  ExtractionEvidence,
  ExtractionField,
  ExtractionFinding,
  ExtractionReviewerWorkflowRecord,
  ExtractionSection,
  ExtractionTemplate,
} from './extraction.types.js';

import { papersForProject } from '../papers/paper-collection.js';
export interface ExtractionRecordVersionInput {
  templateVersion: number;
  values: Record<string, unknown>;
  expectedVersion: number;
  evidence?: ExtractionEvidence[];
}


function recordVersion(value: unknown): number {
  return isExtractionDocumentData(value) && typeof value.version === 'number' ? value.version : 0;
}

function reviewerRecord(value: unknown): ExtractionReviewerWorkflowRecord | null {
  if (!isExtractionDocumentData(value) || typeof value.reviewerId !== 'string'
    || typeof value.templateId !== 'string' || typeof value.templateVersion !== 'number') return null;
  const status = value.status === 'SUBMITTED' || value.status === 'REOPENED' ? value.status : 'DRAFT';
  return {
    id: typeof value.id === 'string' ? value.id : value.reviewerId,
    projectId: typeof value.projectId === 'string' ? value.projectId : '',
    paperId: typeof value.paperId === 'string' ? value.paperId : '',
    reviewerId: value.reviewerId,
    templateId: value.templateId,
    templateVersion: value.templateVersion,
    citation: isExtractionDocumentData(value.citation) ? buildExtractionCitation(value.citation) : { title: 'Untitled Paper', authors: [] },
    draftValues: isExtractionDocumentData(value.draftValues) ? value.draftValues : {},
    ...(Array.isArray(value.evidence) ? { evidence: value.evidence as ExtractionEvidence[] } : {}),
    ...(isExtractionDocumentData(value.values) ? { values: value.values } : {}),
    status,
    version: recordVersion(value),
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
    ...(typeof value.submittedAt === 'string' ? { submittedAt: value.submittedAt } : {}),
  };
}

function consensusRecord(value: unknown): ExtractionConsensusRecord | null {
  if (!isExtractionDocumentData(value) || !Array.isArray(value.reviewerIds) || value.reviewerIds.length !== 2
    || typeof value.templateId !== 'string' || typeof value.templateVersion !== 'number') return null;
  const [reviewer1Id, reviewer2Id] = value.reviewerIds;
  if (typeof reviewer1Id !== 'string' || typeof reviewer2Id !== 'string') return null;
  const findings = Array.isArray(value.findings) ? value.findings as ExtractionFinding[] : [];
  return {
    id: 'consensus',
    projectId: typeof value.projectId === 'string' ? value.projectId : '',
    paperId: typeof value.paperId === 'string' ? value.paperId : '',
    templateId: value.templateId,
    templateVersion: value.templateVersion,
    reviewerIds: [reviewer1Id, reviewer2Id],
    citation: isExtractionDocumentData(value.citation) ? buildExtractionCitation(value.citation) : { title: 'Untitled Paper', authors: [] },
    values: isExtractionDocumentData(value.values) ? value.values : {},
    findings,
    ...(typeof value.sourceAssetId === 'string' ? { sourceAssetId: value.sourceAssetId } : {}),
    ...(typeof value.sourceRevision === 'string' ? { sourceRevision: value.sourceRevision } : {}),
    ...(typeof value.sourceHash === 'string' ? { sourceHash: value.sourceHash } : {}),
    status: value.status === 'COMPLETED' || value.status === 'REOPENED' ? value.status : 'DRAFT',
    version: recordVersion(value),
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
    ...(typeof value.completedAt === 'string' ? { completedAt: value.completedAt } : {}),
    ...(isExtractionDocumentData(value.agentAnalysis) ? { agentAnalysis: value.agentAnalysis as unknown as ExtractionConsensusAnalysis } : {}),
    ...(typeof value.finalizedByAgentId === 'string' ? { finalizedByAgentId: value.finalizedByAgentId } : {}),
    ...(typeof value.finalizedByTaskId === 'string' ? { finalizedByTaskId: value.finalizedByTaskId } : {}),
  };
}

type ConsensusAnswerDetail = {
  optionId: string | null;
  stringValue: string | null;
  numericValue: number | null;
  booleanValue: boolean | null;
  isNotReported?: boolean;
  displayValue: string;
  evidenceCoordinates?: string | null;
};

const hasOwnValue = (values: Record<string, unknown>, fieldId: string) =>
  Object.prototype.hasOwnProperty.call(values, fieldId);

function toConsensusAnswerDetail(field: ExtractionField, value: unknown): ConsensusAnswerDetail | null {
  if (value === undefined || value === null) return null;

  const raw = isExtractionDocumentData(value) ? value : {};
  const optionId = typeof raw.optionId === 'string' ? raw.optionId : null;
  const stringValue = typeof raw.stringValue === 'string'
    ? raw.stringValue
    : typeof value === 'string' ? value : null;
  const numericValue = typeof raw.numericValue === 'number'
    ? raw.numericValue
    : typeof value === 'number' ? value : null;
  const booleanValue = typeof raw.booleanValue === 'boolean'
    ? raw.booleanValue
    : typeof value === 'boolean' ? value : null;
  const isNotReported = raw.isNotReported === true;
  const selectedOption = field.options.find((option) => option.optionId === optionId);
  const displayValue = isNotReported
    ? 'NR'
    : selectedOption?.value
      ?? stringValue
      ?? (numericValue === null ? null : String(numericValue))
      ?? (booleanValue === null ? null : String(booleanValue))
      ?? '';

  return {
    optionId,
    stringValue,
    numericValue,
    booleanValue,
    ...(isNotReported ? { isNotReported: true } : {}),
    displayValue,
    evidenceCoordinates: typeof raw.evidenceCoordinates === 'string' ? raw.evidenceCoordinates : null,
  };
}

function buildConsensusSections(
  template: ExtractionTemplate,
  reviewer1: ExtractionReviewerWorkflowRecord,
  reviewer2: ExtractionReviewerWorkflowRecord,
  leaderDraft: ExtractionConsensusRecord | null,
) {
  const reviewer1Values = reviewer1.values ?? {};
  const reviewer2Values = reviewer2.values ?? {};
  const finalValues = leaderDraft?.values ?? {};

  const mapField = (field: ExtractionField): ExtractionField & {
    answers: Array<{
      matrixColumnId: null;
      matrixRowIndex: null;
      reviewer1Answer: ConsensusAnswerDetail | null;
      reviewer2Answer: ConsensusAnswerDetail | null;
      finalAnswer?: ConsensusAnswerDetail | null;
    }>;
  } => {
    const fieldId = field.fieldId || '';
    const answers = fieldId
      ? [{
        matrixColumnId: null,
        matrixRowIndex: null,
        reviewer1Answer: toConsensusAnswerDetail(field, reviewer1Values[fieldId]),
        reviewer2Answer: toConsensusAnswerDetail(field, reviewer2Values[fieldId]),
        ...(hasOwnValue(finalValues, fieldId)
          ? { finalAnswer: toConsensusAnswerDetail(field, finalValues[fieldId]) }
          : {}),
      }]
      : [];

    return {
      ...field,
      fieldId,
      answers,
      subFields: (field.subFields || []).map(mapField),
    } as ExtractionField & {
      answers: Array<{
        matrixColumnId: null;
        matrixRowIndex: null;
        reviewer1Answer: ConsensusAnswerDetail | null;
        reviewer2Answer: ConsensusAnswerDetail | null;
        finalAnswer?: ConsensusAnswerDetail | null;
      }>;
    };
  };

  return template.sections.map((section: ExtractionSection) => ({
    ...section,
    sectionId: section.sectionId || '',
    fields: section.fields.map(mapField),
  }));
}

function buildConsensusFindings(
  template: ExtractionTemplate,
  reviewer1: ExtractionReviewerWorkflowRecord,
  reviewer2: ExtractionReviewerWorkflowRecord,
): ExtractionFinding[] {
  const findings: ExtractionFinding[] = [];
  const reviewer1Values = reviewer1.values ?? {};
  const reviewer2Values = reviewer2.values ?? {};

  for (const [fieldId] of indexExtractionFields(template)) {
    const reviewer1Value = reviewer1Values[fieldId];
    const reviewer2Value = reviewer2Values[fieldId];
    if (extractionValuesEqual(reviewer1Value, reviewer2Value)) continue;

    findings.push({
      findingId: `finding_${fieldId}_disagreement`,
      fieldId,
      kind: 'VALUE_DISAGREEMENT',
      status: 'PENDING',
      reviewer1Value,
      reviewer2Value,
    });
  }

  return findings;
}

function updateMatrixCell(existing: unknown, columnId: string, value: unknown, row?: number): unknown {
  if (Array.isArray(existing)) {
    const cells = existing.map((cell) => isExtractionDocumentData(cell) ? { ...cell } : cell);
    const existingIndex = cells.findIndex((cell) => isExtractionDocumentData(cell)
      && (cell.matrixColumnId === columnId || cell.columnId === columnId)
      && (row === undefined || cell.matrixRowIndex === row));
    const nextCell = { matrixColumnId: columnId, ...(row === undefined ? {} : { matrixRowIndex: row }), value };
    if (existingIndex < 0) cells.push(nextCell);
    else cells[existingIndex] = { ...extractionData(cells[existingIndex]), ...nextCell };
    return cells;
  }
  return { ...extractionData(existing), [columnId]: value };
}

export class ExtractionWorkflowService {

  async promoteAgentProposal(
    projectId: string,
    paperId: string,
    proposalId: string,
    actorId: string,
    actorRole: 'OWNER' | 'LECTURER' | 'REVIEWER',
  ) {
    const proposalRef = papersForProject(db.collection('projects').doc(projectId)).doc(paperId)
      .collection('agentExtractionProposals').doc(proposalId);
    const snapshot = await proposalRef.get();
    if (!snapshot.exists) throw new NotFoundError('Agent extraction proposal not found', 'AGENT_PROPOSAL_NOT_FOUND');
    const proposal = extractionData(snapshot.data());
    if (proposal.projectId !== projectId || proposal.paperId !== paperId) throw new NotFoundError('Agent extraction proposal not found');
    if (proposal.status === 'PROMOTED') return proposal;
    if (proposal.status !== 'PENDING_HUMAN_PROMOTION') throw new ConflictError('Agent extraction proposal is not pending promotion', 'AGENT_PROPOSAL_NOT_PENDING');

    if (proposal.kind === 'REVIEWER_SUBMISSION') {
      if (proposal.reviewerId !== actorId || !proposal.agentId) throw new ForbiddenError('Only the assigned reviewer can promote this extraction proposal');
      const result = await this.submitReviewerRecord(projectId, paperId, actorId, {
        templateVersion: Number(proposal.templateVersion),
        values: extractionData(proposal.values),
        evidence: Array.isArray(proposal.evidence) ? proposal.evidence as ExtractionEvidence[] : [],
        expectedVersion: Number(proposal.baseVersion ?? 0),
      });
      const promotedAt = new Date().toISOString();
      await proposalRef.update({ status: 'PROMOTED', promotedBy: actorId, promotedAt, canonicalResult: result, updatedAt: promotedAt });
      return { ...result, proposalId, status: 'PROMOTED' as const, promotedBy: actorId, promotedAt };
    }

    if (proposal.kind === 'CONSENSUS_PROPOSAL') {
      if (actorRole !== 'LECTURER' && actorRole !== 'OWNER') throw new ForbiddenError('Only a project leader can promote a consensus proposal');
      const result = await this.saveConsensusDraft(projectId, paperId, actorId, {
        expectedVersion: Number(proposal.expectedVersion ?? 0),
        values: extractionData(proposal.values),
        findings: Array.isArray(proposal.findings) ? proposal.findings as ExtractionFinding[] : [],
      });
      const promotedAt = new Date().toISOString();
      await proposalRef.update({ status: 'PROMOTED', promotedBy: actorId, promotedAt, canonicalResult: result, updatedAt: promotedAt });
      return { ...result, proposalId, status: 'PROMOTED' as const, promotedBy: actorId, promotedAt };
    }

    throw new ConflictError('Unsupported agent proposal kind', 'AGENT_PROPOSAL_KIND_INVALID');
  }


  private async getReviewerSubmissions(projectId: string, paperId: string, assignment: ExtractionAssignment) {
    const paperRef = papersForProject(db.collection('projects').doc(projectId)).doc(paperId);
    const snapshots = await Promise.all(assignment.reviewerIds.map((reviewerId) => (
      paperRef.collection('extractionRecords').doc(reviewerId).get()
    )));
    const records = snapshots.map((snapshot) => reviewerRecord(snapshot.data()));
    if (records.some((record) => !record || record.status !== 'SUBMITTED' || !record.values)) {
      throw new ConflictError('Both assigned reviewers must submit before consensus', 'CONSENSUS_SUBMISSIONS_REQUIRED');
    }
    return records as [ExtractionReviewerWorkflowRecord, ExtractionReviewerWorkflowRecord];
  }

  private async getReviewerSubmissionsInTransaction(
    transaction: FirebaseFirestore.Transaction,
    projectId: string,
    paperId: string,
    assignment: ExtractionAssignment,
  ): Promise<[ExtractionReviewerWorkflowRecord, ExtractionReviewerWorkflowRecord]> {
    const paperRef = papersForProject(db.collection('projects').doc(projectId)).doc(paperId);
    const snapshots = await Promise.all(assignment.reviewerIds.map((reviewerId) => transaction.get(
      paperRef.collection('extractionRecords').doc(reviewerId),
    )));
    const records = snapshots.map((snapshot) => reviewerRecord(snapshot.data()));
    if (records.some((record) => !record || record.status !== 'SUBMITTED' || !record.values)) {
      throw new ConflictError('Both assigned reviewers must submit before consensus', 'CONSENSUS_SUBMISSIONS_REQUIRED');
    }
    return records as [ExtractionReviewerWorkflowRecord, ExtractionReviewerWorkflowRecord];
  }

  async getReviewerWorkspace(projectId: string, paperId: string, reviewerId: string) {
    const { assignment, template } = await loadExtractionPaperContext(projectId, paperId);
    if (!assignment.reviewerIds.includes(reviewerId)) throw new NotFoundError('Extraction assignment not found');
    const recordSnapshot = await papersForProject(db.collection('projects').doc(projectId)).doc(paperId)
      .collection('extractionRecords').doc(reviewerId).get();
    const record = reviewerRecord(recordSnapshot.data());
    return {
      templateSnapshot: template,
      ownDraft: record ? { values: record.draftValues, evidence: record.evidence || [], status: record.status, version: record.version } : null,
      ownSubmission: record?.status === 'SUBMITTED' && record.values
        ? { values: record.values, evidence: record.evidence || [], submittedAt: record.submittedAt, version: record.version }
        : null,
      version: record?.version ?? 0,
    };
  }

  async saveReviewerDraft(
    projectId: string,
    paperId: string,
    reviewerId: string,
    input: ExtractionRecordVersionInput,
  ): Promise<{ draft: { values: Record<string, unknown> }; status: 'DRAFT'; version: number }> {
    const result = await this.writeReviewerRecord(projectId, paperId, reviewerId, input, false);
    if (!('draft' in result)) throw new Error('Reviewer draft transition returned an invalid result');
    return result;
  }

  async submitReviewerRecord(
    projectId: string,
    paperId: string,
    reviewerId: string,
    input: ExtractionRecordVersionInput,
  ): Promise<{ submissionId: string; status: 'SUBMITTED'; version: number }> {
    const result = await db.runTransaction((transaction) => this.submitReviewerRecordInTransaction(
      transaction, projectId, paperId, reviewerId, input,
    ));
    if (!('submissionId' in result)) throw new Error('Reviewer submission transition returned an invalid result');
    return result;
  }

  async submitReviewerRecordInTransaction(
    transaction: Transaction,
    projectId: string,
    paperId: string,
    reviewerId: string,
    input: ExtractionRecordVersionInput,
  ): Promise<{ submissionId: string; status: 'SUBMITTED'; version: number }> {
    const result = await this.writeReviewerRecordInTransaction(transaction, projectId, paperId, reviewerId, input, true);
    if (!('submissionId' in result)) throw new Error('Reviewer submission transition returned an invalid result');
    return result;
  }

  private async writeReviewerRecord(
    projectId: string,
    paperId: string,
    reviewerId: string,
    input: ExtractionRecordVersionInput,
    submit: boolean,
  ): Promise<{ draft: { values: Record<string, unknown> }; status: 'DRAFT'; version: number }
    | { submissionId: string; status: 'SUBMITTED'; version: number }> {
    return db.runTransaction((transaction) => this.writeReviewerRecordInTransaction(
      transaction, projectId, paperId, reviewerId, input, submit,
    ));
  }

  private async writeReviewerRecordInTransaction(
    transaction: Transaction,
    projectId: string,
    paperId: string,
    reviewerId: string,
    input: ExtractionRecordVersionInput,
    submit: boolean,
  ): Promise<{ draft: { values: Record<string, unknown> }; status: 'DRAFT'; version: number }
    | { submissionId: string; status: 'SUBMITTED'; version: number }> {
    const projectRef = db.collection('projects').doc(projectId);
    const paperRef = papersForProject(projectRef).doc(paperId);
    const assignmentRef = projectRef.collection('extractionAssignments').doc(paperId);
    const recordRef = paperRef.collection('extractionRecords').doc(reviewerId);
    const [paperSnapshot, assignmentSnapshot, recordSnapshot] = await Promise.all([
      transaction.get(paperRef), transaction.get(assignmentRef), transaction.get(recordRef),
    ]);
    if (!paperSnapshot.exists || paperSnapshot.data()?.status !== 'INCLUDED') throw new NotFoundError('Extraction paper not found');
    const assignment = assignmentSnapshot.exists
      ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data())
      : null;
    if (!assignment || !assignment.reviewerIds.includes(reviewerId)) throw new NotFoundError('Extraction assignment not found');

    const templateRef = projectRef.collection('extractionTemplates').doc(assignment.templateId);
    const templateSnapshot = await transaction.get(extractionTemplateVersionRef(templateRef, assignment.templateVersion));
    if (!templateSnapshot.exists) throw new ConflictError('Assigned template snapshot is unavailable', 'TEMPLATE_SNAPSHOT_NOT_FOUND');
    const template = readExtractionTemplate(projectId, assignment.templateId, templateSnapshot.data());
    if (input.templateVersion !== assignment.templateVersion) throw new ConflictError('Template version is stale', 'STALE_TEMPLATE_VERSION');

    const currentData = extractionData(recordSnapshot.data());
    const currentVersion = recordVersion(currentData);
    if (input.expectedVersion !== currentVersion) throw new ConflictError('Reviewer record version is stale', 'STALE_EXTRACTION_VERSION');
    if (currentData.status === 'SUBMITTED') throw new ConflictError('Submitted records must be reopened before editing', 'EXTRACTION_ALREADY_SUBMITTED');
    validateExtractionValues(template, input.values, submit);

    const now = new Date().toISOString();
    const priorRecord = reviewerRecord(currentData);
    const nextVersion = currentVersion + 1;
    const paper = extractionData(paperSnapshot.data());
    const preservedValues = priorRecord?.values
      ?? (isExtractionDocumentData(currentData.values) ? currentData.values : undefined);
    const nextValues = submit ? mergeExtractionValues(preservedValues, input.values) : preservedValues;
    const next: ExtractionReviewerWorkflowRecord = {
        id: reviewerId,
        projectId,
        paperId,
        reviewerId,
        templateId: assignment.templateId,
        templateVersion: assignment.templateVersion,
        citation: buildExtractionCitation(paper),
        draftValues: submit ? priorRecord?.draftValues ?? {} : input.values,
        ...(submit
          ? { evidence: input.evidence ?? priorRecord?.evidence ?? [] }
          : (input.evidence ? { evidence: input.evidence } : (priorRecord?.evidence ? { evidence: priorRecord.evidence } : {}))),
        ...(nextValues !== undefined ? { values: nextValues } : {}),
        ...(submit ? { submittedAt: now } : {}),
        status: submit ? 'SUBMITTED' : priorRecord?.status === 'REOPENED' ? 'REOPENED' : 'DRAFT',
        version: nextVersion,
        createdAt: priorRecord?.createdAt || now,
        updatedAt: now,
      };
    transaction.set(recordRef, next);
    this.writeAudit(transaction, projectRef, {
      paperId, actorId: reviewerId, action: submit ? 'REVIEWER_SUBMITTED' : 'REVIEWER_DRAFT_SAVED',
      fieldIds: Object.keys(input.values), version: nextVersion, createdAt: now,
    });
    if (submit) return { submissionId: reviewerId, status: 'SUBMITTED', version: nextVersion };
    return { draft: { values: input.values }, status: 'DRAFT', version: nextVersion };
  }

  async getConsensus(projectId: string, paperId: string) {
    const { assignment, template } = await loadExtractionPaperContext(projectId, paperId);
    const paperRef = papersForProject(db.collection('projects').doc(projectId)).doc(paperId);
    const reviewerSnapshots = await Promise.all(assignment.reviewerIds.map((reviewerId) => (
      paperRef.collection('extractionRecords').doc(reviewerId).get()
    )));
    const reviewerRecords = reviewerSnapshots.map((snapshot) => reviewerRecord(snapshot.data()));
    const submittedRecords = reviewerRecords.map((record) => (
      record?.status === 'SUBMITTED' && record.values ? record : null
    ));
    const [reviewer1, reviewer2] = assignment.reviewerIds.map((reviewerId, index) => (
      submittedRecords[index] ?? {
        id: reviewerId,
        projectId,
        paperId,
        reviewerId,
        templateId: assignment.templateId,
        templateVersion: assignment.templateVersion,
        citation: { title: 'Not submitted', authors: [] },
        draftValues: {},
        status: 'DRAFT' as const,
        version: 0,
        createdAt: '',
        updatedAt: '',
      }
    )) as [ExtractionReviewerWorkflowRecord, ExtractionReviewerWorkflowRecord];
    const consensusReady = submittedRecords.every((record): record is ExtractionReviewerWorkflowRecord => !!record);
    const consensusSnapshot = await papersForProject(db.collection('projects').doc(projectId)).doc(paperId)
      .collection('extractionRecords').doc('consensus').get();
    const leaderDraft = consensusRecord(consensusSnapshot.data());
    const persistedFindings = leaderDraft?.findings ?? [];
    const findingsByFieldId = new Map(persistedFindings.map((finding) => [finding.fieldId, finding]));
    if (consensusReady) {
      for (const finding of buildConsensusFindings(template, reviewer1, reviewer2)) {
        if (!findingsByFieldId.has(finding.fieldId)) findingsByFieldId.set(finding.fieldId, finding);
      }
    }
    return {
      templateSnapshot: template,
      reviewer1Id: reviewer1.reviewerId,
      reviewer2Id: reviewer2.reviewerId,
      reviewer1Status: reviewerRecords[0]?.status ?? 'DRAFT',
      reviewer2Status: reviewerRecords[1]?.status ?? 'DRAFT',
      consensusReady,
      reviewerSubmissions: [reviewer1, reviewer2],
      leaderDraft,
      findings: [...findingsByFieldId.values()],
      // Keep the section-based shape consumed by the current FE consensus workspace
      // while exposing the canonical reviewer-submission payload above.
      sections: buildConsensusSections(template, reviewer1, reviewer2, leaderDraft),
    };
  }

  async checkConsensus(
    projectId: string,
    paperId: string,
    submissionVersions: Record<string, number>,
  ): Promise<{ findings: ExtractionFinding[]; proposedValues: Record<string, unknown> }> {
    const { assignment, template } = await loadExtractionPaperContext(projectId, paperId);
    const submissions = await this.getReviewerSubmissions(projectId, paperId, assignment);
    for (const submission of submissions) {
      if (submissionVersions[submission.reviewerId] !== submission.version) {
        throw new ConflictError('Reviewer submission version is stale', 'STALE_SUBMISSION_VERSION');
      }
    }

    const fields = indexExtractionFields(template);
    const findings: ExtractionFinding[] = [];
    const proposedValues: Record<string, unknown> = {};
    for (const [fieldId] of fields) {
      const reviewer1Value = submissions[0].values?.[fieldId];
      const reviewer2Value = submissions[1].values?.[fieldId];
      if (extractionValuesEqual(reviewer1Value, reviewer2Value)) {
        if (reviewer1Value !== undefined) proposedValues[fieldId] = reviewer1Value;
        continue;
      }
      findings.push({
        findingId: `finding_${fieldId}_disagreement`, fieldId, kind: 'VALUE_DISAGREEMENT', status: 'PENDING',
        reviewer1Value, reviewer2Value,
      });
      if (reviewer1Value !== undefined) proposedValues[fieldId] = reviewer1Value;
    }
    return { findings, proposedValues };
  }

  async saveConsensusDraft(
    projectId: string,
    paperId: string,
    actorId: string,
    input: { expectedVersion: number; values: Record<string, unknown>; findings: ExtractionFinding[] },
  ): Promise<{ draft: ExtractionConsensusRecord; version: number }> {
    const projectRef = db.collection('projects').doc(projectId);
    const paperRef = papersForProject(projectRef).doc(paperId);
    const assignmentRef = projectRef.collection('extractionAssignments').doc(paperId);
    const consensusRef = paperRef.collection('extractionRecords').doc('consensus');
    return db.runTransaction(async (transaction) => {
      const [paperSnapshot, assignmentSnapshot, consensusSnapshot] = await Promise.all([
        transaction.get(paperRef), transaction.get(assignmentRef), transaction.get(consensusRef),
      ]);
      if (!paperSnapshot.exists || paperSnapshot.data()?.status !== 'INCLUDED') throw new NotFoundError('Extraction paper not found');
      const assignment = assignmentSnapshot.exists
        ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data())
        : null;
      if (!assignment) throw new NotFoundError('Extraction assignment not found');
      const submissions = await this.getReviewerSubmissionsInTransaction(transaction, projectId, paperId, assignment);
      const templateSnapshot = await transaction.get(extractionTemplateVersionRef(
        projectRef.collection('extractionTemplates').doc(assignment.templateId), assignment.templateVersion,
      ));
      if (!templateSnapshot.exists) throw new ConflictError('Assigned template snapshot is unavailable', 'TEMPLATE_SNAPSHOT_NOT_FOUND');
      const template = readExtractionTemplate(projectId, assignment.templateId, templateSnapshot.data());
      const current = consensusRecord(consensusSnapshot.data());
      const currentVersion = recordVersion(consensusSnapshot.data());
      if (input.expectedVersion !== currentVersion) throw new ConflictError('Consensus version is stale', 'STALE_CONSENSUS_VERSION');
      // Project leaders can make a controlled correction to completed consensus data.
      // The route is restricted to LECTURER (project leader) and the next save
      // transitions the record back to DRAFT before it is finalized again.
      const knownFields = indexExtractionFields(template);
      const findingFieldIds = new Set<string>();
      for (const finding of input.findings) {
        if (!knownFields.has(finding.fieldId) || findingFieldIds.has(finding.fieldId)) {
          throw new BadRequestError('Consensus findings must uniquely reference fields in the assigned template', 'INVALID_CONSENSUS_FINDING');
        }
        findingFieldIds.add(finding.fieldId);
      }
      const missingDisagreements = [...knownFields.keys()].filter((fieldId) => (
        !extractionValuesEqual(submissions[0].values?.[fieldId], submissions[1].values?.[fieldId])
        && !input.findings.some((finding) => finding.fieldId === fieldId && finding.kind === 'VALUE_DISAGREEMENT')
      ));
      if (missingDisagreements.length > 0) {
        throw new ConflictError('Every reviewer disagreement must be represented in consensus findings', 'CONSENSUS_FINDINGS_INCOMPLETE');
      }
      const now = new Date().toISOString();
      const nextVersion = currentVersion + 1;
      const draft: ExtractionConsensusRecord = {
        id: 'consensus', projectId, paperId, templateId: assignment.templateId,
        templateVersion: assignment.templateVersion, reviewerIds: assignment.reviewerIds,
        citation: buildExtractionCitation(extractionData(paperSnapshot.data())), values: input.values,
        findings: input.findings, status: 'DRAFT', version: nextVersion,
        createdAt: current?.createdAt || now, updatedAt: now,
        ...(current?.agentAnalysis ? { agentAnalysis: current.agentAnalysis } : {}),
        ...(current?.finalizedByAgentId ? { finalizedByAgentId: current.finalizedByAgentId } : {}),
        ...(current?.finalizedByTaskId ? { finalizedByTaskId: current.finalizedByTaskId } : {}),
        ...(current?.sourceAssetId ? { sourceAssetId: current.sourceAssetId } : {}),
        ...(current?.sourceRevision ? { sourceRevision: current.sourceRevision } : {}),
        ...(current?.sourceHash ? { sourceHash: current.sourceHash } : {}),
      };
      transaction.set(consensusRef, draft);
      this.writeAudit(transaction, projectRef, {
        paperId, actorId, action: 'CONSENSUS_DRAFT_SAVED', fieldIds: Object.keys(input.values), version: nextVersion, createdAt: now,
      });
      return { draft, version: nextVersion };
    });
  }

  async finalizeConsensus(projectId: string, paperId: string, actorId: string, expectedVersion: number): Promise<ExtractionConsensusRecord> {
    const projectRef = db.collection('projects').doc(projectId);
    const paperRef = papersForProject(projectRef).doc(paperId);
    const assignmentRef = projectRef.collection('extractionAssignments').doc(paperId);
    const consensusRef = paperRef.collection('extractionRecords').doc('consensus');
    return db.runTransaction(async (transaction) => {
      const [paperSnapshot, assignmentSnapshot, consensusSnapshot] = await Promise.all([
        transaction.get(paperRef), transaction.get(assignmentRef), transaction.get(consensusRef),
      ]);
      if (!paperSnapshot.exists || paperSnapshot.data()?.status !== 'INCLUDED') throw new NotFoundError('Extraction paper not found');
      const assignment = assignmentSnapshot.exists
        ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data())
        : null;
      if (!assignment) throw new NotFoundError('Extraction assignment not found');
      await this.getReviewerSubmissionsInTransaction(transaction, projectId, paperId, assignment);
      const consensus = consensusRecord(consensusSnapshot.data());
      const currentVersion = recordVersion(consensusSnapshot.data());
      if (expectedVersion !== currentVersion) throw new ConflictError('Consensus version is stale', 'STALE_CONSENSUS_VERSION');
      if (!consensus || consensus.status !== 'DRAFT') throw new ConflictError('A consensus draft is required before finalization', 'CONSENSUS_DRAFT_REQUIRED');
      const templateSnapshot = await transaction.get(extractionTemplateVersionRef(
        projectRef.collection('extractionTemplates').doc(assignment.templateId), assignment.templateVersion,
      ));
      if (!templateSnapshot.exists) throw new ConflictError('Assigned template snapshot is unavailable', 'TEMPLATE_SNAPSHOT_NOT_FOUND');
      const template = readExtractionTemplate(projectId, assignment.templateId, templateSnapshot.data());
      validateExtractionValues(template, consensus.values, true);
      if (consensus.findings.some((finding) => finding.status === 'PENDING')) {
        throw new ConflictError('Resolve all consensus findings before finalization', 'CONSENSUS_FINDINGS_PENDING');
      }

      const now = new Date().toISOString();
      const finalRecord: ExtractionConsensusRecord = {
        ...consensus, reviewerIds: assignment.reviewerIds, citation: buildExtractionCitation(extractionData(paperSnapshot.data())),
        status: 'COMPLETED', version: currentVersion + 1, updatedAt: now, completedAt: now,
      };
      transaction.set(consensusRef, finalRecord);
      this.writeAudit(transaction, projectRef, {
        paperId, actorId, action: 'CONSENSUS_FINALIZED', fieldIds: Object.keys(consensus.values), version: finalRecord.version, createdAt: now,
      });
      return finalRecord;
    });
  }

  async reopen(
    projectId: string,
    paperId: string,
    actorId: string,
    input: { target: 'reviewer1' | 'reviewer2' | 'both'; reason: string; expectedVersion: number },
  ): Promise<{ status: 'REOPENED'; version: number }> {
    const projectRef = db.collection('projects').doc(projectId);
    const paperRef = papersForProject(projectRef).doc(paperId);
    const assignmentRef = projectRef.collection('extractionAssignments').doc(paperId);
    const consensusRef = paperRef.collection('extractionRecords').doc('consensus');
    return db.runTransaction(async (transaction) => {
      const [paperSnapshot, assignmentSnapshot, consensusSnapshot] = await Promise.all([
        transaction.get(paperRef), transaction.get(assignmentRef), transaction.get(consensusRef),
      ]);
      if (!paperSnapshot.exists || paperSnapshot.data()?.status !== 'INCLUDED') throw new NotFoundError('Extraction paper not found');
      const assignment = assignmentSnapshot.exists
        ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data())
        : null;
      const consensus = consensusRecord(consensusSnapshot.data());
      if (!assignment || !consensus || consensus.status !== 'COMPLETED') throw new ConflictError('Only completed consensus can be reopened', 'CONSENSUS_NOT_COMPLETED');
      if (input.expectedVersion !== consensus.version) throw new ConflictError('Consensus version is stale', 'STALE_CONSENSUS_VERSION');

      const reviewerIds = input.target === 'both'
        ? assignment.reviewerIds
        : [assignment.reviewerIds[input.target === 'reviewer1' ? 0 : 1]];
      const reviewerRefs = reviewerIds.map((reviewerId) => paperRef.collection('extractionRecords').doc(reviewerId));
      const reviewerSnapshots = await Promise.all(reviewerRefs.map((reference) => transaction.get(reference)));
      const archiveRef = consensusRef.collection('versions').doc(String(consensus.version));
      const archiveSnapshot = await transaction.get(archiveRef);
      if (archiveSnapshot.exists) throw new ConflictError('Consensus version has already been archived', 'CONSENSUS_VERSION_ARCHIVED');

      const now = new Date().toISOString();
      const nextVersion = consensus.version + 1;
      const reopenedConsensus: ExtractionConsensusRecord = {
        ...consensus, status: 'REOPENED', version: nextVersion, updatedAt: now,
      };
      transaction.set(archiveRef, consensus);
      transaction.set(consensusRef, reopenedConsensus);
      reviewerSnapshots.forEach((snapshot, index) => {
        const current = reviewerRecord(snapshot.data());
        if (!current || current.status !== 'SUBMITTED' || !current.values) {
          throw new ConflictError('Reviewer submission is unavailable', 'REVIEWER_SUBMISSION_NOT_FOUND');
        }
        transaction.set(reviewerRefs[index], {
          ...current,
          draftValues: current.values,
          status: 'REOPENED',
          version: current.version + 1,
          updatedAt: now,
        });
      });
      this.writeAudit(transaction, projectRef, {
        paperId, actorId, action: 'EXTRACTION_REOPENED', fieldIds: [], version: nextVersion, createdAt: now,
        reason: input.reason,
      });
      return { status: 'REOPENED', version: nextVersion };
    });
  }

  async updateGridCell(
    projectId: string,
    paperId: string,
    actorId: string,
    input: { fieldId: string; columnId?: string; row?: number; value: unknown; expectedVersion: number },
  ): Promise<{ cell: { fieldId: string; columnId: string | null; value: unknown }; version: number }> {
    const projectRef = db.collection('projects').doc(projectId);
    const paperRef = papersForProject(projectRef).doc(paperId);
    const assignmentRef = projectRef.collection('extractionAssignments').doc(paperId);
    const consensusRef = paperRef.collection('extractionRecords').doc('consensus');
    return db.runTransaction(async (transaction) => {
      const [paperSnapshot, assignmentSnapshot, consensusSnapshot] = await Promise.all([
        transaction.get(paperRef), transaction.get(assignmentRef), transaction.get(consensusRef),
      ]);
      if (!paperSnapshot.exists || paperSnapshot.data()?.status !== 'INCLUDED') throw new NotFoundError('Extraction paper not found');
      const assignment = assignmentSnapshot.exists
        ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data())
        : null;
      const consensus = consensusRecord(consensusSnapshot.data());
      if (!assignment || !consensus || (consensus.status !== 'DRAFT' && consensus.status !== 'COMPLETED')) {
        throw new ConflictError('A consensus draft or final record is required before grid editing', 'CONSENSUS_NOT_EDITABLE');
      }
      if (consensus.version !== input.expectedVersion) throw new ConflictError('Consensus version is stale', 'STALE_CONSENSUS_VERSION');
      const templateSnapshot = await transaction.get(extractionTemplateVersionRef(
        projectRef.collection('extractionTemplates').doc(assignment.templateId), assignment.templateVersion,
      ));
      if (!templateSnapshot.exists) throw new ConflictError('Assigned template snapshot is unavailable', 'TEMPLATE_SNAPSHOT_NOT_FOUND');
      const template = readExtractionTemplate(projectId, assignment.templateId, templateSnapshot.data());
      const fieldContext = indexExtractionFields(template).get(input.fieldId);
      if (!fieldContext) throw new BadRequestError('Field is not part of the assigned template', 'FIELD_NOT_IN_TEMPLATE');
      if (input.columnId && !fieldContext.section.matrixColumns?.some((column) => column.columnId === input.columnId)) {
        throw new BadRequestError('Matrix column is not part of the assigned template', 'MATRIX_COLUMN_NOT_IN_TEMPLATE');
      }

      const archiveRef = consensusRef.collection('versions').doc(String(consensus.version));
      const archiveSnapshot = consensus.status === 'COMPLETED' ? await transaction.get(archiveRef) : null;
      if (archiveSnapshot?.exists) throw new ConflictError('Consensus version has already been archived', 'CONSENSUS_VERSION_ARCHIVED');
      const values = { ...consensus.values };
      values[input.fieldId] = input.columnId
        ? updateMatrixCell(values[input.fieldId], input.columnId, input.value, input.row)
        : input.value;
      validateExtractionValues(template, values, consensus.status === 'COMPLETED');
      if (consensus.status === 'COMPLETED' && consensus.findings.some((finding) => finding.status === 'PENDING')) {
        throw new ConflictError('Resolve consensus findings before editing final values', 'CONSENSUS_FINDINGS_PENDING');
      }
      const now = new Date().toISOString();
      const updated: ExtractionConsensusRecord = { ...consensus, values, version: consensus.version + 1, updatedAt: now };
      if (archiveRef && archiveSnapshot) transaction.set(archiveRef, consensus);
      transaction.set(consensusRef, updated);
      this.writeAudit(transaction, projectRef, {
        paperId, actorId, action: 'CONSENSUS_GRID_UPDATED', fieldIds: [input.fieldId], version: updated.version, createdAt: now,
      });
      return { cell: { fieldId: input.fieldId, columnId: input.columnId ?? null, value: input.value }, version: updated.version };
    });
  }


  private writeAudit(
    transaction: FirebaseFirestore.Transaction,
    projectRef: FirebaseFirestore.DocumentReference,
    input: { paperId: string; actorId: string; action: string; fieldIds: string[]; version: number; createdAt: string; reason?: string },
  ): void {
    const auditId = randomUUID();
    transaction.set(papersForProject(projectRef).doc(input.paperId).collection('extractionAuditLogs').doc(auditId), {
      id: auditId, projectId: projectRef.id, ...input,
    });
  }
}
