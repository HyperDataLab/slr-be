import { createHash, randomUUID } from 'node:crypto';
import axios from 'axios';
import { FieldValue, type Transaction } from 'firebase-admin/firestore';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { db } from '../../config/firebase.js';
import {
  agentTaskRef,
  getScopedTask,
  getTask,
  requireAgentToken,
  type AgentRequest,
  type AgentTask,
} from '../agent-access/agent-access.routes.js';
import { ConflictError, ForbiddenError, NotFoundError, BadRequestError } from '../../shared/errors/app-error.js';
import {
  extractionData,
  indexExtractionFields,
  loadExtractionPaperContext,
  validateExtractionValues,
} from './extraction.workflow.shared.js';
import { buildExtractionCitation, isExtractionDocumentData } from './extraction.persistence.js';
import { isWorkRepositoryPublicId, projectPapersPrefix } from '../papers/paper-storage-paths.js';
import { paperArtifactDeliveryUrl } from '../papers/paper-assets.js';
import { ExtractionWorkflowService } from './extraction.workflow.service.js';
import type {
  ExtractionConsensusAnalysis,
  ExtractionConsensusFieldAnalysis,
} from './extraction.types.js';

import { papersForProject } from '../papers/paper-collection.js';
const router = Router();
router.use(requireAgentToken);
const extractionWorkflow = new ExtractionWorkflowService();

const valuesSchema = z.record(z.string(), z.unknown());
const evidenceSchema = z.object({
  fieldId: z.string().trim().min(1),
  sourceAssetId: z.string().trim().min(1),
  sourceRevision: z.string().trim().min(1),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  startOffset: z.number().int().min(0),
  endOffset: z.number().int().min(1),
  quote: z.string().trim().min(1).max(4000),
  quoteHash: z.string().regex(/^[a-f0-9]{64}$/),
  section: z.string().trim().max(500).optional(),
  paragraph: z.number().int().min(0).optional(),
  pdfPage: z.number().int().min(1).optional(),
}).strict();
const draftSchema = z.object({
  templateId: z.string().trim().min(1),
  templateVersion: z.number().int().min(1),
  sourceAssetId: z.string().trim().min(1),
  sourceRevision: z.string().trim().min(1),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  values: valuesSchema,
  evidence: z.array(evidenceSchema).max(500).default([]),
  expectedVersion: z.number().int().min(0),
}).strict();
const challengeSchema = z.object({
  challengeId: z.string().trim().min(1),
  payloadDigest: z.string().regex(/^[a-f0-9]{64}$/),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
}).strict();
const findingSchema = z.object({
  findingId: z.string().trim().min(1),
  fieldId: z.string().trim().min(1),
  kind: z.enum(['VALUE_DISAGREEMENT', 'MISSING_REQUIRED', 'AI_SUGGESTION']),
  status: z.enum(['PENDING', 'RESOLVED', 'DISMISSED']),
  reviewer1Value: z.unknown().optional(),
  reviewer2Value: z.unknown().optional(),
  proposedValue: z.unknown().optional(),
  resolution: z.unknown().optional(),
  reason: z.string().optional(),
}).strict();
const consensusChallengeBody = z.object({
  expectedVersion: z.number().int().min(0),
  values: valuesSchema,
  findings: z.array(findingSchema).max(500),
}).strict();
const consensusFieldAnalysisSchema = z.object({
  fieldId: z.string().trim().min(1),
  fieldName: z.string().optional(),
  sectionName: z.string().optional(),
  isRequired: z.boolean().optional(),
  status: z.enum(['AGREE', 'SEMANTIC_AGREE', 'CONFLICT', 'MISSING']),
  reviewer1Value: z.unknown().optional(),
  reviewer2Value: z.unknown().optional(),
  reviewer1Evidence: z.array(evidenceSchema).optional(),
  reviewer2Evidence: z.array(evidenceSchema).optional(),
  recommendedValue: z.unknown().optional(),
  reason: z.string().trim().min(1).max(4000),
  checks: z.array(z.string()).optional(),
}).strict();
const consensusAnalysisSchema = z.object({
  schemaVersion: z.literal('leader-consensus-v1'),
  status: z.enum(['READY', 'CONFLICT']),
  fields: z.array(consensusFieldAnalysisSchema).max(500),
  summary: z.string().trim().min(1).max(8000),
  generatedAt: z.string().optional(),
  sourceRevision: z.string().optional(),
  sourceHash: z.string().optional(),
}).strict();
const leaderConsensusDraftBody = z.object({
  expectedVersion: z.number().int().min(0),
  values: valuesSchema,
  findings: z.array(findingSchema).max(500),
  analysis: consensusAnalysisSchema,
}).strict();
const leaderConsensusSubmitChallengeBody = z.object({
  expectedVersion: z.number().int().min(1),
}).strict();

type Evidence = z.infer<typeof evidenceSchema>;
type AgentExtractionDraft = {
  taskId: string;
  agentId: string;
  reviewerId: string;
  projectId: string;
  paperId: string;
  templateId: string;
  templateVersion: number;
  values: Record<string, unknown>;
  evidence: Evidence[];
  baseVersion: number;
  version: number;
  status: 'DRAFT';
  sourceAssetId: string;
  sourceRevision: string;
  sourceHash: string;
  lastProposalId?: string;
  lastSubmittedVersion?: number;
  lastCheck?: { draftVersion: number; status: 'PASS' | 'WARN' | 'BLOCK'; checkedAt: string };
  createdAt: string;
  updatedAt: string;
};
type Challenge = {
  id: string;
  action: 'SUBMIT' | 'CONSENSUS_PROPOSAL' | 'CONSENSUS_DRAFT' | 'CONSENSUS_OFFICIAL';
  taskId: string;
  agentId: string;
  projectId: string;
  paperId: string;
  reviewerId?: string;
  payload: Record<string, unknown>;
  payloadDigest: string;
  expiresAt: string;
  claimedAt?: string;
  usedAt?: string;
  result?: unknown;
  idempotencyKey?: string;
};

const send = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
const wrap = (handler: (req: AgentRequest, res: Response) => Promise<unknown>) => (req: AgentRequest, res: Response, next: (error?: unknown) => void) => {
  Promise.resolve(handler(req, res)).catch(next);
};
const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new BadRequestError(result.error.issues.map(issue => {
      const path = issue.path.length ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message}`;
    }).join('; '));
  }
  return result.data;
};
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
function canonicalDigestValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalDigestValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, canonicalDigestValue(nested)]));
  }
  return value;
}

const stablePayloadDigest = (value: unknown) => sha256(JSON.stringify(canonicalDigestValue(value)));
const draftRef = (projectId: string, paperId: string, taskId: string, agentId: string) => papersForProject(db.collection('projects').doc(projectId)).doc(paperId).collection('agentExtractionDrafts').doc(taskId).collection('agents').doc(agentId);
const projectRef = (projectId: string) => db.collection('projects').doc(projectId);
const paperRef = (projectId: string, paperId: string) => papersForProject(projectRef(projectId)).doc(paperId);
const assignmentRef = (projectId: string, paperId: string) => projectRef(projectId).collection('extractionAssignments').doc(paperId);
const reviewerRecordRef = (projectId: string, paperId: string, reviewerId: string) => paperRef(projectId, paperId).collection('extractionRecords').doc(reviewerId);
const consensusRecordRef = (projectId: string, paperId: string) => paperRef(projectId, paperId).collection('extractionRecords').doc('consensus');
const proposalRef = (projectId: string, paperId: string, proposalId: string) => papersForProject(db.collection('projects').doc(projectId)).doc(paperId).collection('agentExtractionProposals').doc(proposalId);
const idempotencyRef = (projectId: string, paperId: string, agentId: string, action: Challenge['action'], key: string) => papersForProject(db.collection('projects').doc(projectId)).doc(paperId).collection('agentExtractionReceipts').doc(sha256(`${agentId}:${action}:${key}`));
const challengeRef = (projectId: string, paperId: string, challengeId: string) => papersForProject(db.collection('projects').doc(projectId)).doc(paperId).collection('agentExtractionChallenges').doc(challengeId);

type LeaderConsensusInput = z.infer<typeof leaderConsensusDraftBody>;

function reviewerEvidenceForField(evidence: Evidence[] | undefined, fieldId: string): Evidence[] {
  return (evidence ?? []).filter((item) => item.fieldId === fieldId);
}

function consensusFieldIds(template: Awaited<ReturnType<typeof loadExtractionPaperContext>>['template']): string[] {
  return [...indexExtractionFields(template).keys()];
}

function buildLeaderConsensusAnalysis(
  template: Awaited<ReturnType<typeof loadExtractionPaperContext>>['template'],
  reviewer1: Record<string, unknown>,
  reviewer2: Record<string, unknown>,
  reviewer1Evidence: Evidence[] | undefined,
  reviewer2Evidence: Evidence[] | undefined,
  sourceRevision: string,
  sourceHash: string,
  generatedAt = new Date().toISOString(),
): ExtractionConsensusAnalysis {
  const fields: ExtractionConsensusFieldAnalysis[] = consensusFieldIds(template).map((fieldId) => {
    const fieldContext = indexExtractionFields(template).get(fieldId);
    if (!fieldContext) throw new BadRequestError(`Field ${fieldId} is not part of the assigned template`, 'FIELD_NOT_IN_TEMPLATE');
    const hasReviewer1 = Object.prototype.hasOwnProperty.call(reviewer1, fieldId);
    const hasReviewer2 = Object.prototype.hasOwnProperty.call(reviewer2, fieldId);
    const reviewer1Value = reviewer1[fieldId];
    const reviewer2Value = reviewer2[fieldId];
    let status: ExtractionConsensusFieldAnalysis['status'] = 'AGREE';
    let reason = 'Both reviewers provided the same canonical value.';
    if (!hasReviewer1 || !hasReviewer2) {
      status = 'MISSING';
      reason = !hasReviewer1 && !hasReviewer2
        ? 'Both reviewers omitted this field.'
        : `Reviewer ${hasReviewer1 ? '2' : '1'} omitted this field.`;
    } else if (JSON.stringify(reviewer1Value) !== JSON.stringify(reviewer2Value)) {
      status = 'CONFLICT';
      reason = 'Reviewer values differ and require semantic/evidence review.';
    }
    const reviewer1FieldEvidence = reviewerEvidenceForField(reviewer1Evidence, fieldId);
    const reviewer2FieldEvidence = reviewerEvidenceForField(reviewer2Evidence, fieldId);
    const sourceBound = (items: Evidence[]) => items.every((item) => item.sourceRevision === sourceRevision && item.sourceHash === sourceHash);
    const checks = [
      status === 'AGREE' ? 'VALUE_EXACT_MATCH' : status === 'MISSING' ? 'VALUE_MISSING' : 'VALUE_DIFFERENCE',
      fieldContext.field.isRequired ? 'REQUIRED_FIELD' : 'OPTIONAL_FIELD',
      reviewer1FieldEvidence.length ? 'R1_EVIDENCE_PRESENT' : 'R1_EVIDENCE_MISSING',
      reviewer2FieldEvidence.length ? 'R2_EVIDENCE_PRESENT' : 'R2_EVIDENCE_MISSING',
      reviewer1FieldEvidence.length && sourceBound(reviewer1FieldEvidence) ? 'R1_SOURCE_BOUND' : 'R1_SOURCE_BINDING_UNCONFIRMED',
      reviewer2FieldEvidence.length && sourceBound(reviewer2FieldEvidence) ? 'R2_SOURCE_BOUND' : 'R2_SOURCE_BINDING_UNCONFIRMED',
    ];
    return {
      fieldId,
      fieldName: fieldContext.field.name,
      sectionName: fieldContext.section.name,
      isRequired: fieldContext.field.isRequired,
      status,
      ...(hasReviewer1 ? { reviewer1Value } : {}),
      ...(hasReviewer2 ? { reviewer2Value } : {}),
      reviewer1Evidence: reviewer1FieldEvidence,
      reviewer2Evidence: reviewer2FieldEvidence,
      ...(status === 'AGREE' ? { recommendedValue: reviewer1Value } : {}),
      reason,
      checks,
    };
  });
  const hasConflict = fields.some((field) => field.status === 'CONFLICT');
  return {
    schemaVersion: 'leader-consensus-v1',
    status: hasConflict ? 'CONFLICT' : 'READY',
    fields,
    summary: hasConflict ? 'Reviewer submissions contain one or more conflicting fields.' : 'Reviewer submissions are compatible for consensus.',
    generatedAt,
    sourceRevision,
    sourceHash,
  };
}

function mergeAgentAnalysis(
  submitted: z.infer<typeof consensusAnalysisSchema>,
  serverAnalysis: ExtractionConsensusAnalysis,
  template: Awaited<ReturnType<typeof loadExtractionPaperContext>>['template'],
): ExtractionConsensusAnalysis {
  const knownFields = new Set(consensusFieldIds(template));
  const seen = new Set<string>();
  if (submitted.fields.length !== knownFields.size) {
    throw new ConflictError('Consensus analysis must include every template field', 'CONSENSUS_ANALYSIS_INCOMPLETE');
  }
  const fields = submitted.fields.map((field) => {
    if (!knownFields.has(field.fieldId) || seen.has(field.fieldId)) {
      throw new BadRequestError(`Consensus analysis references an invalid or duplicate field: ${field.fieldId}`, 'INVALID_CONSENSUS_ANALYSIS');
    }
    seen.add(field.fieldId);
    const current = serverAnalysis.fields.find((candidate) => candidate.fieldId === field.fieldId);
    if (!current) throw new BadRequestError(`Consensus analysis field ${field.fieldId} is unavailable`, 'INVALID_CONSENSUS_ANALYSIS');
    if (field.status === 'AGREE' && current.status !== 'AGREE') {
      throw new ConflictError(`Field ${field.fieldId} is not an exact agreement`, 'CONSENSUS_ANALYSIS_MISMATCH');
    }
    if (field.status === 'SEMANTIC_AGREE' && (current.reviewer1Value === undefined || current.reviewer2Value === undefined)) {
      throw new ConflictError(`Field ${field.fieldId} cannot be semantically agreed while a reviewer value is missing`, 'CONSENSUS_ANALYSIS_MISMATCH');
    }
    if (field.status === 'MISSING' && current.status !== 'MISSING') {
      throw new ConflictError(`Field ${field.fieldId} is not missing from the submitted records`, 'CONSENSUS_ANALYSIS_MISMATCH');
    }
    return {
      ...current,
      status: field.status,
      ...(field.recommendedValue !== undefined ? { recommendedValue: field.recommendedValue } : {}),
      reason: field.reason,
    };
  });
  const missingIds = [...knownFields].filter((fieldId) => !seen.has(fieldId));
  if (missingIds.length) throw new ConflictError(`Consensus analysis is missing fields: ${missingIds.join(', ')}`, 'CONSENSUS_ANALYSIS_INCOMPLETE');
  const hasConflict = fields.some((field) => field.status === 'CONFLICT');
  const hasRequiredMissing = fields.some((field) => field.status === 'MISSING'
    && indexExtractionFields(template).get(field.fieldId)?.field.isRequired);
  return {
    ...serverAnalysis,
    status: hasConflict || hasRequiredMissing || submitted.status === 'CONFLICT' ? 'CONFLICT' : 'READY',
    fields,
    summary: submitted.summary,
  };
}

function analysisHasBlockingConflict(analysis: ExtractionConsensusAnalysis): boolean {
  return analysis.status === 'CONFLICT' || analysis.fields.some((field) => field.status === 'CONFLICT');
}

function hasPendingConsensusFinding(findings: unknown): boolean {
  return Array.isArray(findings) && findings.some((finding) => (
    isExtractionDocumentData(finding) && finding.status === 'PENDING'
  ));
}

function buildAgentConsensusFindings(
  analysis: ExtractionConsensusAnalysis,
  supplied: Array<z.infer<typeof findingSchema>>,
): Array<z.infer<typeof findingSchema>> {
  const suppliedByField = new Map(supplied.map((finding) => [finding.fieldId, finding]));
  return analysis.fields
    .filter((field) => field.status !== 'AGREE')
    .map((field) => suppliedByField.get(field.fieldId) ?? ({
      findingId: `agent_consensus_${field.fieldId}`,
      fieldId: field.fieldId,
      kind: field.status === 'MISSING' ? 'MISSING_REQUIRED' : 'VALUE_DISAGREEMENT',
      status: field.status === 'SEMANTIC_AGREE' || field.status === 'MISSING' ? 'RESOLVED' : 'PENDING',
      ...(field.reviewer1Value !== undefined ? { reviewer1Value: field.reviewer1Value } : {}),
      ...(field.reviewer2Value !== undefined ? { reviewer2Value: field.reviewer2Value } : {}),
      ...(field.recommendedValue !== undefined ? { proposedValue: field.recommendedValue } : {}),
      reason: field.reason,
    }));
}

function extractionTask(task: AgentTask): AgentTask {
  if (task.taskKind !== 'extraction') throw new ConflictError('This task is not an extraction task', 'EXTRACTION_TASK_REQUIRED');
  if (!task.reviewerId) throw new ForbiddenError('Extraction tasks require a reviewer-scoped agent token');
  return task;
}

async function getLeaderExtractionTask(req: AgentRequest, taskId: string): Promise<AgentTask> {
  if (req.projectAccess?.reviewerId || !req.projectAccess?.agentCapabilities?.includes('extraction:leader')) {
    throw new ForbiddenError('Consensus proposals require a leader-scoped agent token', 'LEADER_CAPABILITY_REQUIRED');
  }
  const task = await getTask(req.agent!.id, taskId);
  if (task.agentId !== req.agent!.id || task.projectId !== req.projectAccess!.projectId
    || task.agentCapability !== 'extraction:leader' || task.reviewerId) throw new NotFoundError('Task not found');
  if (task.taskKind !== 'extraction') throw new ConflictError('This task is not an extraction task', 'EXTRACTION_TASK_REQUIRED');
  try { await loadExtractionPaperContext(task.projectId, task.paperId); } catch { throw new NotFoundError('Extraction task is unavailable'); }
  return task;
}

function coordinateMap(markdown: string) {
  const coordinates: Array<{ paragraph: number; startOffset: number; endOffset: number; lineStart: number; lineEnd: number; section?: string }> = [];
  let paragraph = 0;
  let segmentStart = 0;
  let section: string | undefined;
  const addSegment = (start: number, end: number) => {
    const chunk = markdown.slice(start, end);
    const trimmed = chunk.trim();
    if (trimmed) {
      const heading = chunk.match(/^\s{0,3}#{1,6}\s+(.+)$/m);
      if (heading?.[1]) section = heading[1].trim();
      const leading = chunk.indexOf(trimmed);
      const startOffset = start + Math.max(leading, 0);
      const endOffset = startOffset + trimmed.length;
      const lineStart = markdown.slice(0, startOffset).split('\n').length;
      const lineEnd = markdown.slice(0, endOffset).split('\n').length;
      coordinates.push({ paragraph, startOffset, endOffset, lineStart, lineEnd, ...(section ? { section } : {}) });
      paragraph += 1;
    }
  };
  const delimiter = /\n{2,}/g;
  let match: RegExpExecArray | null;
  while ((match = delimiter.exec(markdown))) {
    addSegment(segmentStart, match.index);
    segmentStart = match.index + match[0].length;
  }
  addSegment(segmentStart, markdown.length);
  return coordinates;
}

async function loadFullText(projectId: string, paperId: string) {
  const context = await loadExtractionPaperContext(projectId, paperId);
  const { paper } = context;
  const pdf = extractionData(paper.pdf);
  const status = String(pdf.processingStatus || 'UNAVAILABLE');
  if (status === 'PENDING' || status === 'PROCESSING') {
    return { blocked: status, retryAfter: 10 } as const;
  }
  if (status !== 'COMPLETED' || extractionData(pdf.fullText).status !== 'COMPLETED') {
    const fullTextStatus = String(extractionData(pdf.fullText).status || status || 'UNAVAILABLE');
    if (fullTextStatus === 'PARTIAL' || status === 'PARTIAL') {
      throw new ConflictError('Full-text extraction is partial and cannot be used for extraction', 'FULLTEXT_PARTIAL');
    }
    throw new ConflictError(`Full-text extraction is ${fullTextStatus.toLowerCase()}`, 'FULLTEXT_UNAVAILABLE');
  }
  const assetId = typeof extractionData(paper.metadataFile).publicId === 'string'
    ? String(extractionData(paper.metadataFile).publicId)
    : '';
  const prefix = projectPapersPrefix(projectId);
  const workId = typeof paper.workId === 'string' ? paper.workId : undefined;
  if (!assetId || (!assetId.startsWith(prefix) && !isWorkRepositoryPublicId(workId, assetId))) {
    throw new ConflictError('Full-text Markdown is unavailable', 'FULLTEXT_UNAVAILABLE');
  }
  const metadataAsset = extractionData(paper.metadataFile);
  const url = paperArtifactDeliveryUrl({
    publicId: assetId,
    deliveryType: typeof metadataAsset.deliveryType === 'string' ? metadataAsset.deliveryType : 'upload',
    fileName: typeof metadataAsset.fileName === 'string' ? metadataAsset.fileName : 'fulltext.md',
  });
  let response;
  try {
    response = await axios.get<string>(url, {
      responseType: 'text', timeout: 20000, maxContentLength: 20 * 1024 * 1024,
    });
  } catch {
    throw new ConflictError('Full-text Markdown could not be loaded', 'FULLTEXT_FETCH_FAILED');
  }
  const markdown = String(response.data).replace(/\r\n?/g, '\n');
  const sourceHash = sha256(markdown);
  const sourceRevision = `${assetId}:${String(paper.updatedAt || extractionData(pdf.fullText).extractedAt || sourceHash)}`;
  return {
    status: 'COMPLETED' as const,
    templateId: context.assignment.templateId,
    templateVersion: context.assignment.templateVersion,
    markdown,
    sourceAssetId: assetId,
    sourceRevision,
    sourceHash,
    coordinateMap: coordinateMap(markdown),
  };
}

function sourceMatchesPaper(paper: Record<string, unknown>, source: { sourceAssetId: string; sourceRevision: string; sourceHash: string }): boolean {
  const pdf = extractionData(paper.pdf);
  const assetId = typeof extractionData(paper.metadataFile).publicId === 'string'
    ? String(extractionData(paper.metadataFile).publicId)
    : '';
  const fullText = extractionData(pdf.fullText);
  const sourceRevision = `${assetId}:${String(paper.updatedAt || fullText.extractedAt || source.sourceHash || '')}`;
  return assetId === source.sourceAssetId && sourceRevision === source.sourceRevision;
}

async function assertBothReviewerSubmissions(projectId: string, paperId: string, reviewerIds: [string, string], templateId: string, templateVersion: number): Promise<void> {
  const snapshots = await Promise.all(reviewerIds.map(reviewerId => reviewerRecordRef(projectId, paperId, reviewerId).get()));
  if (snapshots.some(snapshot => {
    const record = extractionData(snapshot.data());
    return !snapshot.exists || record.status !== 'SUBMITTED' || !record.values || typeof record.values !== 'object'
      || record.templateId !== templateId || record.templateVersion !== templateVersion;
  })) {
    throw new ConflictError('Both assigned reviewers must submit before consensus', 'CONSENSUS_SUBMISSIONS_REQUIRED');
  }
}

type LeaderReviewerSubmission = {
  reviewerId: string;
  status: string;
  version: number;
  values: Record<string, unknown>;
  evidence: Evidence[];
  submittedAt?: string;
};

async function getLeaderReviewerSubmissions(
  projectId: string,
  paperId: string,
  reviewerIds: [string, string],
): Promise<[LeaderReviewerSubmission, LeaderReviewerSubmission]> {
  const snapshots = await Promise.all(reviewerIds.map((reviewerId) => reviewerRecordRef(projectId, paperId, reviewerId).get()));
  return reviewerIds.map((reviewerId, index) => {
    const record = extractionData(snapshots[index].data());
    return {
      reviewerId,
      status: typeof record.status === 'string' ? record.status : 'DRAFT',
      version: typeof record.version === 'number' ? record.version : 0,
      values: record.values && typeof record.values === 'object' && !Array.isArray(record.values)
        ? record.values as Record<string, unknown> : {},
      evidence: Array.isArray(record.evidence) ? record.evidence as Evidence[] : [],
      ...(typeof record.submittedAt === 'string' ? { submittedAt: record.submittedAt } : {}),
    };
  }) as [LeaderReviewerSubmission, LeaderReviewerSubmission];
}

function missingLeaderReviewers(submissions: [LeaderReviewerSubmission, LeaderReviewerSubmission]): string[] {
  return submissions.filter((submission) => submission.status !== 'SUBMITTED' || Object.keys(submission.values).length === 0)
    .map((submission) => submission.reviewerId);
}

function consensusDraftAudit(
  transaction: Transaction,
  projectId: string,
  paperId: string,
  actorId: string,
  action: string,
  fieldIds: string[],
  version: number,
  reason: string,
): void {
  const id = randomUUID();
  transaction.set(paperRef(projectId, paperId).collection('extractionAuditLogs').doc(id), {
    id, projectId, paperId, actorId, action, fieldIds, version, reason, createdAt: new Date().toISOString(),
  });
}

function validateEvidence(evidence: Evidence[], markdown: string, sourceAssetId: string, sourceRevision: string, sourceHash: string, fieldIds: Set<string>) {
  const issues: string[] = [];
  const coordinates = coordinateMap(markdown);
  for (const item of evidence) {
    if (!fieldIds.has(item.fieldId)) issues.push(`Evidence references unknown field ${item.fieldId}`);
    if (item.sourceAssetId !== sourceAssetId || item.sourceRevision !== sourceRevision || item.sourceHash !== sourceHash) {
      issues.push(`Evidence for ${item.fieldId} does not match the current full-text source`);
      continue;
    }
    if (item.endOffset <= item.startOffset || item.endOffset > markdown.length) {
      issues.push(`Evidence for ${item.fieldId} has invalid offsets`);
      continue;
    }
    const quote = markdown.slice(item.startOffset, item.endOffset);
    if (quote !== item.quote || sha256(item.quote) !== item.quoteHash) issues.push(`Evidence quote for ${item.fieldId} does not match its coordinates`);
    if (item.paragraph !== undefined) {
      const coordinate = coordinates.find(value => value.paragraph === item.paragraph);
      if (!coordinate || item.startOffset < coordinate.startOffset || item.endOffset > coordinate.endOffset) {
        issues.push(`Evidence for ${item.fieldId} is outside its paragraph coordinate`);
      } else if (item.section && coordinate.section !== item.section) {
        issues.push(`Evidence for ${item.fieldId} does not match its section coordinate`);
      }
    }
  }
  return issues;
}

async function currentCanonicalVersion(projectId: string, paperId: string, reviewerId: string): Promise<number> {
  const snapshot = await papersForProject(db.collection('projects').doc(projectId)).doc(paperId)
    .collection('extractionRecords').doc(reviewerId).get();
  const value = extractionData(snapshot.data());
  return typeof value.version === 'number' ? value.version : 0;
}

async function getDraft(task: AgentTask): Promise<AgentExtractionDraft> {
  const snapshot = await draftRef(task.projectId, task.paperId, task.id, task.agentId).get();
  if (!snapshot.exists) throw new NotFoundError('Extraction draft not found', 'EXTRACTION_DRAFT_NOT_FOUND');
  const draft = snapshot.data() as AgentExtractionDraft;
  if (draft.taskId !== task.id || draft.agentId !== task.agentId || draft.reviewerId !== task.reviewerId
    || draft.projectId !== task.projectId || draft.paperId !== task.paperId) {
    throw new ConflictError('Extraction draft provenance does not match the task scope', 'DRAFT_SCOPE_MISMATCH');
  }
  return draft;
}

router.get('/tasks/:taskId/context', wrap(async (req, res) => {
  const task = extractionTask(await getScopedTask(req, req.params.taskId));
  const context = await loadExtractionPaperContext(task.projectId, task.paperId);
  let draft: AgentExtractionDraft | null = null;
  try { draft = await getDraft(task); } catch (error) { if (!(error instanceof NotFoundError)) throw error; }
  send(res, {
    task,
    assignment: context.assignment,
    templateSnapshot: context.template,
    paper: { id: task.paperId, title: String(context.paper.title || task.paperTitle || ''), abstract: String(context.paper.abstract || '') },
    draft: draft ? { version: draft.version, baseVersion: draft.baseVersion, status: draft.status, values: draft.values, evidence: draft.evidence } : null,
  });
}));

router.get('/tasks/:taskId/fulltext', wrap(async (req, res) => {
  const task = extractionTask(await getScopedTask(req, req.params.taskId));
  const fullText = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in fullText) {
    res.set('Retry-After', String(fullText.retryAfter));
    return send(res, { status: fullText.blocked, message: 'Full-text extraction is still running' }, 202);
  }
  return send(res, fullText);
}));

router.put('/tasks/:taskId/draft', wrap(async (req, res) => {
  const task = extractionTask(await getScopedTask(req, req.params.taskId));
  const input = parse(draftSchema, req.body);
  const evidence = input.evidence ?? [];
  const context = await loadExtractionPaperContext(task.projectId, task.paperId);
  if (input.templateId !== context.assignment.templateId || input.templateVersion !== context.assignment.templateVersion) {
    throw new ConflictError('Extraction template is stale', 'STALE_TEMPLATE_VERSION');
  }
  validateExtractionValues(context.template, input.values, true);
  const fullText = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in fullText) throw new ConflictError('Full-text is not ready for extraction', 'FULLTEXT_UNAVAILABLE');
  if ((input.sourceAssetId && input.sourceAssetId !== fullText.sourceAssetId)
    || (input.sourceRevision && input.sourceRevision !== fullText.sourceRevision)
    || (input.sourceHash && input.sourceHash !== fullText.sourceHash)) {
    throw new ConflictError('Draft source revision is stale', 'SOURCE_REVISION_MISMATCH');
  }
  const evidenceIssues = validateEvidence(evidence, fullText.markdown, fullText.sourceAssetId, fullText.sourceRevision, fullText.sourceHash, new Set(indexExtractionFields(context.template).keys()));
  if (evidenceIssues.length) throw new BadRequestError(evidenceIssues.join('; '), 'INVALID_EVIDENCE');
  const reference = draftRef(task.projectId, task.paperId, task.id, task.agentId);
  const snapshot = await reference.get();
  const current = snapshot.exists ? snapshot.data() as AgentExtractionDraft : null;
  const currentVersion = current?.version ?? 0;
  if (input.expectedVersion !== currentVersion) throw new ConflictError('Extraction draft version is stale', 'STALE_EXTRACTION_DRAFT_VERSION');
  if (current && (current.sourceAssetId !== fullText.sourceAssetId || current.sourceRevision !== fullText.sourceRevision || current.sourceHash !== fullText.sourceHash)) {
    throw new ConflictError('Draft source revision is stale', 'SOURCE_REVISION_MISMATCH');
  }
  const now = new Date().toISOString();
  const next: AgentExtractionDraft = {
    taskId: task.id, agentId: task.agentId, reviewerId: task.reviewerId!, projectId: task.projectId, paperId: task.paperId,
    templateId: input.templateId,
    templateVersion: input.templateVersion, values: input.values, evidence,
    sourceAssetId: fullText.sourceAssetId, sourceRevision: fullText.sourceRevision, sourceHash: fullText.sourceHash,
    // A subsequent explicit draft save is the agent's rebase point. Keep the
    // isolated draft's content/version concurrency check above, but root the
    // new draft at the canonical reviewer version that exists now. Submission
    // still rechecks this value inside its transaction to protect against a
    // concurrent canonical write between save and submit.
    baseVersion: await currentCanonicalVersion(task.projectId, task.paperId, task.reviewerId!),
    version: currentVersion + 1, status: 'DRAFT', createdAt: current?.createdAt || now, updatedAt: now,
  };
  await reference.set(next);
  send(res, { draft: next, canonicalRecordUntouched: true }, 200);
}));

router.post('/tasks/:taskId/check', wrap(async (req, res) => {
  const task = extractionTask(await getScopedTask(req, req.params.taskId));
  const draft = await getDraft(task);
  const context = await loadExtractionPaperContext(task.projectId, task.paperId);
  const issues: Array<{ code: string; severity: 'WARN' | 'BLOCK'; message: string }> = [];
  if (draft.templateId !== context.assignment.templateId || draft.templateVersion !== context.assignment.templateVersion) {
    issues.push({ code: 'STALE_TEMPLATE_VERSION', severity: 'BLOCK', message: 'Draft template version is stale' });
  }
  try { validateExtractionValues(context.template, draft.values, true); } catch (error) {
    issues.push({ code: 'INVALID_VALUES', severity: 'BLOCK', message: error instanceof Error ? error.message : 'Values are invalid' });
  }
  const fullText = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in fullText) issues.push({ code: 'FULLTEXT_UNAVAILABLE', severity: 'BLOCK', message: 'Full-text is not ready' });
  else {
    if (draft.sourceAssetId !== fullText.sourceAssetId || draft.sourceRevision !== fullText.sourceRevision || draft.sourceHash !== fullText.sourceHash) {
      issues.push({ code: 'SOURCE_REVISION_MISMATCH', severity: 'BLOCK', message: 'Draft source revision is stale' });
    }
    if (!draft.evidence.length) issues.push({ code: 'EVIDENCE_MISSING', severity: 'WARN', message: 'No evidence coordinates were supplied' });
    issues.push(...validateEvidence(draft.evidence, fullText.markdown, fullText.sourceAssetId, fullText.sourceRevision, fullText.sourceHash, new Set(indexExtractionFields(context.template).keys()))
      .map(message => ({ code: 'INVALID_EVIDENCE', severity: 'BLOCK' as const, message })));
  }
  const status = issues.some(issue => issue.severity === 'BLOCK') ? 'BLOCK' : issues.length ? 'WARN' : 'PASS';
  const checkedAt = new Date().toISOString();
  await draftRef(task.projectId, task.paperId, task.id, task.agentId).update({ lastCheck: { draftVersion: draft.version, status, checkedAt }, updatedAt: checkedAt });
  send(res, {
    schemaVersion: 'extraction-check-v1', status, issues, draftVersion: draft.version,
    model: { status: 'NOT_CONFIGURED', provider: null, findings: [] }, checkedAt,
  });
}));

router.post('/tasks/:taskId/submit-challenge', wrap(async (req, res) => {
  const task = extractionTask(await getScopedTask(req, req.params.taskId));
  const draft = await getDraft(task);
  if (!draft.lastCheck || draft.lastCheck.draftVersion !== draft.version || draft.lastCheck.status === 'BLOCK') {
    throw new ConflictError('Run a non-blocking extraction check for the current draft before confirmation', 'EXTRACTION_CHECK_REQUIRED');
  }
  const fullText = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in fullText) throw new ConflictError('Full-text is not ready for submission', 'FULLTEXT_UNAVAILABLE');
  if (draft.templateId !== fullText.templateId || draft.templateVersion !== fullText.templateVersion) {
    throw new ConflictError('Draft template is stale', 'STALE_TEMPLATE_VERSION');
  }
  if (draft.sourceAssetId !== fullText.sourceAssetId || draft.sourceRevision !== fullText.sourceRevision || draft.sourceHash !== fullText.sourceHash) {
    throw new ConflictError('Draft source revision is stale', 'SOURCE_REVISION_MISMATCH');
  }
  const payload = {
    taskId: task.id, draftVersion: draft.version, baseVersion: draft.baseVersion, templateVersion: draft.templateVersion,
    sourceAssetId: draft.sourceAssetId, sourceRevision: draft.sourceRevision, sourceHash: draft.sourceHash,
    values: draft.values, evidence: draft.evidence,
  };
  const id = randomUUID();
  const challenge: Challenge = {
    id, action: 'SUBMIT', taskId: task.id, agentId: task.agentId, projectId: task.projectId, paperId: task.paperId, reviewerId: task.reviewerId,
    payload, payloadDigest: stablePayloadDigest(payload), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  };
  await challengeRef(task.projectId, task.paperId, id).create(challenge);
  send(res, { challengeId: id, payloadDigest: challenge.payloadDigest, expiresAt: challenge.expiresAt, payload, confirmation: 'Required before submission' });
}));

router.post('/tasks/:taskId/submit', wrap(async (req, res) => {
  const task = extractionTask(await getScopedTask(req, req.params.taskId));
  const input = parse(challengeSchema, req.body);
  if (!input.idempotencyKey) throw new BadRequestError('idempotencyKey is required after confirmation');
  const currentSource = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in currentSource) throw new ConflictError('Full-text is not ready for submission', 'FULLTEXT_UNAVAILABLE');
  const result = await db.runTransaction(async transaction => {
    const reference = challengeRef(task.projectId, task.paperId, input.challengeId);
    const receiptReference = idempotencyRef(task.projectId, task.paperId, task.agentId, 'SUBMIT', input.idempotencyKey!);
    const receiptSnapshot = await transaction.get(receiptReference);
    if (receiptSnapshot.exists) {
      const receipt = receiptSnapshot.data() as { taskId?: string; payloadDigest?: string; result?: unknown };
      if (receipt.taskId !== task.id || receipt.payloadDigest !== input.payloadDigest || !receipt.result) {
        throw new ConflictError('Idempotency key is already bound to another extraction payload', 'IDEMPOTENCY_KEY_REUSED');
      }
      return receipt.result;
    }
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) throw new NotFoundError('Confirmation challenge not found', 'CONFIRMATION_NOT_FOUND');
    const challenge = snapshot.data() as Challenge;
    if (challenge.action !== 'SUBMIT' || challenge.taskId !== task.id || challenge.agentId !== task.agentId || challenge.payloadDigest !== input.payloadDigest) {
      throw new ConflictError('Confirmation challenge does not match the proposed payload', 'CONFIRMATION_MISMATCH');
    }
    if (challenge.usedAt) {
      if (challenge.idempotencyKey === input.idempotencyKey && challenge.result) return challenge.result;
      throw new ConflictError('Confirmation challenge has already been used', 'CONFIRMATION_USED');
    }
    if (Date.parse(challenge.expiresAt) <= Date.now()) throw new ConflictError('Confirmation challenge has expired', 'CONFIRMATION_EXPIRED');
    const draftReference = draftRef(task.projectId, task.paperId, task.id, task.agentId);
    const canonicalReference = reviewerRecordRef(task.projectId, task.paperId, task.reviewerId!);
    const currentAssignmentReference = assignmentRef(task.projectId, task.paperId);
    const currentPaperReference = paperRef(task.projectId, task.paperId);
    const draftSnapshot = await transaction.get(draftReference);
    const canonicalSnapshot = await transaction.get(canonicalReference);
    const assignmentSnapshot = await transaction.get(currentAssignmentReference);
    const paperSnapshot = await transaction.get(currentPaperReference);
    if (!draftSnapshot.exists) throw new NotFoundError('Extraction draft not found', 'EXTRACTION_DRAFT_NOT_FOUND');
    const draft = draftSnapshot.data() as AgentExtractionDraft;
    if (draft.taskId !== task.id || draft.agentId !== task.agentId || draft.reviewerId !== task.reviewerId
      || draft.projectId !== task.projectId || draft.paperId !== task.paperId) throw new ConflictError('Extraction draft provenance does not match the task scope', 'DRAFT_SCOPE_MISMATCH');
    if (draft.sourceAssetId !== currentSource.sourceAssetId || draft.sourceRevision !== currentSource.sourceRevision || draft.sourceHash !== currentSource.sourceHash) {
      throw new ConflictError('Draft source revision is stale', 'SOURCE_REVISION_MISMATCH');
    }
    const assignment = extractionData(assignmentSnapshot.data());
    const canonicalVersion = typeof extractionData(canonicalSnapshot.data()).version === 'number'
      ? Number(extractionData(canonicalSnapshot.data()).version) : 0;
    if (draft.templateId !== assignment.templateId || draft.templateVersion !== assignment.templateVersion || !Array.isArray(assignment.reviewerIds)
      || !assignment.reviewerIds.includes(task.reviewerId) || draft.templateVersion !== currentSource.templateVersion) {
      throw new ConflictError('Draft template version is stale', 'STALE_TEMPLATE_VERSION');
    }
    if (canonicalVersion !== draft.baseVersion) throw new ConflictError('Canonical reviewer record changed after draft creation', 'STALE_EXTRACTION_VERSION');
    if (!paperSnapshot.exists || !sourceMatchesPaper(extractionData(paperSnapshot.data()), currentSource)) {
      throw new ConflictError('Full-text source changed after confirmation', 'SOURCE_REVISION_MISMATCH');
    }
    const currentPayload = {
      taskId: task.id, draftVersion: draft.version, baseVersion: draft.baseVersion, templateVersion: draft.templateVersion,
      sourceAssetId: draft.sourceAssetId, sourceRevision: draft.sourceRevision, sourceHash: draft.sourceHash,
      values: draft.values, evidence: draft.evidence,
    };
    if (stablePayloadDigest(currentPayload) !== input.payloadDigest) throw new ConflictError('Draft changed after confirmation; create a new challenge', 'CONFIRMATION_MISMATCH');
    const now = new Date().toISOString();
    const canonicalResult = await extractionWorkflow.submitReviewerRecordInTransaction(
      transaction,
      task.projectId,
      task.paperId,
      task.reviewerId!,
      {
        templateVersion: draft.templateVersion,
        values: draft.values,
        evidence: draft.evidence,
        expectedVersion: draft.baseVersion,
      },
    );
    const response = {
      submissionId: canonicalResult.submissionId, taskId: task.id, status: canonicalResult.status,
      version: canonicalResult.version,
      draftVersion: draft.version, baseVersion: draft.baseVersion, evidence: draft.evidence, confirmationConsumed: true,
      canonicalRecordUntouched: false, requiresHumanFinalize: false, directSubmission: true,
    };
    transaction.update(reference, { usedAt: now, idempotencyKey: input.idempotencyKey, result: response });
    transaction.set(receiptReference, { taskId: task.id, action: 'SUBMIT', payloadDigest: input.payloadDigest, idempotencyKey: input.idempotencyKey, result: response, createdAt: now });
    transaction.update(draftReference, { lastSubmittedVersion: draft.version, updatedAt: now });
    transaction.update(agentTaskRef(task.agentId, task.id), {
      status: 'COMPLETED',
      completedAt: now,
      agentProposalStatus: FieldValue.delete(),
      agentProposalId: FieldValue.delete(),
    });
    return response;
  });
  return send(res, result);
}));

router.get('/tasks/:taskId/consensus', wrap(async (req, res) => {
  const task = await getLeaderExtractionTask(req, req.params.taskId);
  const context = await loadExtractionPaperContext(task.projectId, task.paperId);
  const submissions = await getLeaderReviewerSubmissions(task.projectId, task.paperId, context.assignment.reviewerIds);
  const missingReviewerIds = missingLeaderReviewers(submissions);
  const base = {
    schemaVersion: 'leader-consensus-v1',
    taskId: task.id,
    projectId: task.projectId,
    paperId: task.paperId,
    reviewerIds: context.assignment.reviewerIds,
    reviewerStatuses: submissions.map((submission) => ({ reviewerId: submission.reviewerId, status: submission.status, version: submission.version })),
    missingReviewerIds,
    assignment: context.assignment,
    templateSnapshot: context.template,
    reviewerSubmissions: submissions,
  };
  if (missingReviewerIds.length) return send(res, { ...base, status: 'WAITING_FOR_REVIEWERS', message: 'Both assigned reviewers must submit before consensus.' });
  const fullText = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in fullText) {
    res.set('Retry-After', String(fullText.retryAfter));
    return send(res, { ...base, status: fullText.blocked, message: 'Full-text is still processing.' }, 202);
  }
  const analysis = buildLeaderConsensusAnalysis(
    context.template,
    submissions[0].values,
    submissions[1].values,
    submissions[0].evidence,
    submissions[1].evidence,
    fullText.sourceRevision,
    fullText.sourceHash,
  );
  const consensusSnapshot = await consensusRecordRef(task.projectId, task.paperId).get();
  return send(res, {
    ...base,
    status: 'READY',
    source: { sourceAssetId: fullText.sourceAssetId, sourceRevision: fullText.sourceRevision, sourceHash: fullText.sourceHash },
    analysis,
    leaderDraft: consensusSnapshot.exists ? extractionData(consensusSnapshot.data()) : null,
  });
}));

router.post('/tasks/:taskId/consensus-draft-challenge', wrap(async (req, res) => {
  const task = await getLeaderExtractionTask(req, req.params.taskId);
  const input = parse(leaderConsensusDraftBody, req.body);
  const context = await loadExtractionPaperContext(task.projectId, task.paperId);
  const submissions = await getLeaderReviewerSubmissions(task.projectId, task.paperId, context.assignment.reviewerIds);
  const missingReviewerIds = missingLeaderReviewers(submissions);
  if (missingReviewerIds.length) {
    throw new ConflictError(`Reviewer submission required: ${missingReviewerIds.join(', ')}`, 'CONSENSUS_SUBMISSIONS_REQUIRED');
  }
  const fullText = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in fullText) throw new ConflictError('Full-text is not ready for consensus', 'FULLTEXT_UNAVAILABLE');
  const serverAnalysis = buildLeaderConsensusAnalysis(
    context.template,
    submissions[0].values,
    submissions[1].values,
    submissions[0].evidence,
    submissions[1].evidence,
    fullText.sourceRevision,
    fullText.sourceHash,
  );
  const analysis = mergeAgentAnalysis(input.analysis, serverAnalysis, context.template);
  validateExtractionValues(context.template, input.values, true);
  const fieldMap = indexExtractionFields(context.template);
  for (const field of analysis.fields) {
    if ((field.status === 'SEMANTIC_AGREE' || field.status === 'AGREE') && field.recommendedValue !== undefined
      && JSON.stringify(input.values[field.fieldId]) !== JSON.stringify(field.recommendedValue)) {
      throw new ConflictError(`Consensus value for field ${field.fieldId} does not match the analyzed recommendation`, 'CONSENSUS_ANALYSIS_MISMATCH');
    }
    if (field.status === 'MISSING' && fieldMap.get(field.fieldId)?.field.isRequired) {
      throw new ConflictError(`Required field ${field.fieldId} is missing from a reviewer submission`, 'CONSENSUS_REQUIRED_FIELD_MISSING');
    }
  }
  const evidenceIssues = [
    ...validateEvidence(submissions[0].evidence, fullText.markdown, fullText.sourceAssetId, fullText.sourceRevision, fullText.sourceHash, new Set(fieldMap.keys())),
    ...validateEvidence(submissions[1].evidence, fullText.markdown, fullText.sourceAssetId, fullText.sourceRevision, fullText.sourceHash, new Set(fieldMap.keys())),
  ];
  if (evidenceIssues.length) throw new BadRequestError(evidenceIssues.join('; '), 'INVALID_EVIDENCE');
  const normalizedFindings = buildAgentConsensusFindings(analysis, input.findings);
  const payload = {
    taskId: task.id,
    expectedVersion: input.expectedVersion,
    templateId: context.assignment.templateId,
    templateVersion: context.assignment.templateVersion,
    sourceAssetId: fullText.sourceAssetId,
    sourceRevision: fullText.sourceRevision,
    sourceHash: fullText.sourceHash,
    reviewerVersions: { [submissions[0].reviewerId]: submissions[0].version, [submissions[1].reviewerId]: submissions[1].version },
    values: input.values,
    findings: normalizedFindings,
    analysis,
  };
  const id = randomUUID();
  const challenge: Challenge = {
    id, action: 'CONSENSUS_DRAFT', taskId: task.id, agentId: task.agentId, projectId: task.projectId, paperId: task.paperId,
    payload, payloadDigest: stablePayloadDigest(payload), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  };
  await challengeRef(task.projectId, task.paperId, id).create(challenge);
  return send(res, { challengeId: id, payloadDigest: challenge.payloadDigest, expiresAt: challenge.expiresAt, payload, confirmation: 'Required before saving the leader consensus draft' });
}));

router.post('/tasks/:taskId/consensus-draft', wrap(async (req, res) => {
  const task = await getLeaderExtractionTask(req, req.params.taskId);
  const input = parse(challengeSchema, req.body);
  if (!input.idempotencyKey) throw new BadRequestError('idempotencyKey is required after confirmation');
  const currentSource = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in currentSource) throw new ConflictError('Full-text is not ready for consensus', 'FULLTEXT_UNAVAILABLE');
  const result = await db.runTransaction(async (transaction) => {
    const reference = challengeRef(task.projectId, task.paperId, input.challengeId);
    const receiptReference = idempotencyRef(task.projectId, task.paperId, task.agentId, 'CONSENSUS_DRAFT', input.idempotencyKey!);
    const receiptSnapshot = await transaction.get(receiptReference);
    if (receiptSnapshot.exists) {
      const receipt = receiptSnapshot.data() as { taskId?: string; payloadDigest?: string; result?: unknown };
      if (receipt.taskId !== task.id || receipt.payloadDigest !== input.payloadDigest || !receipt.result) {
        throw new ConflictError('Idempotency key is already bound to another consensus draft', 'IDEMPOTENCY_KEY_REUSED');
      }
      return receipt.result;
    }
    const challengeSnapshot = await transaction.get(reference);
    const assignmentSnapshot = await transaction.get(assignmentRef(task.projectId, task.paperId));
    const paperSnapshot = await transaction.get(paperRef(task.projectId, task.paperId));
    const consensusSnapshot = await transaction.get(consensusRecordRef(task.projectId, task.paperId));
    if (!challengeSnapshot.exists) throw new NotFoundError('Confirmation challenge not found', 'CONFIRMATION_NOT_FOUND');
    const challenge = challengeSnapshot.data() as Challenge;
    if (challenge.action !== 'CONSENSUS_DRAFT' || challenge.taskId !== task.id || challenge.agentId !== task.agentId || challenge.payloadDigest !== input.payloadDigest) {
      throw new ConflictError('Confirmation challenge does not match the consensus draft', 'CONFIRMATION_MISMATCH');
    }
    if (challenge.usedAt) {
      if (challenge.idempotencyKey === input.idempotencyKey && challenge.result) return challenge.result;
      throw new ConflictError('Confirmation challenge has already been used', 'CONFIRMATION_USED');
    }
    if (Date.parse(challenge.expiresAt) <= Date.now()) throw new ConflictError('Confirmation challenge has expired', 'CONFIRMATION_EXPIRED');
    const payload = challenge.payload as LeaderConsensusInput & Record<string, unknown>;
    if (stablePayloadDigest(payload) !== input.payloadDigest) throw new ConflictError('Consensus draft changed after confirmation', 'CONFIRMATION_MISMATCH');
    if (payload.sourceAssetId !== currentSource.sourceAssetId || payload.sourceRevision !== currentSource.sourceRevision || payload.sourceHash !== currentSource.sourceHash) {
      throw new ConflictError('Consensus source revision is stale', 'SOURCE_REVISION_MISMATCH');
    }
    const assignment = extractionData(assignmentSnapshot.data());
    if (assignment.templateId !== payload.templateId || assignment.templateVersion !== payload.templateVersion || !Array.isArray(assignment.reviewerIds)) {
      throw new ConflictError('Consensus template version is stale', 'STALE_TEMPLATE_VERSION');
    }
    const reviewerSnapshots = await Promise.all((assignment.reviewerIds as string[]).map((reviewerId) => transaction.get(reviewerRecordRef(task.projectId, task.paperId, reviewerId))));
    const reviewerVersions = payload.reviewerVersions as Record<string, unknown>;
    if (reviewerSnapshots.some((snapshot, index) => {
      const reviewer = extractionData(snapshot.data());
      const reviewerId = (assignment.reviewerIds as string[])[index];
      return !snapshot.exists || reviewer.status !== 'SUBMITTED' || !reviewer.values
        || reviewer.templateId !== assignment.templateId || reviewer.templateVersion !== assignment.templateVersion
        || Number(reviewer.version || 0) !== Number(reviewerVersions?.[reviewerId] || 0);
    })) throw new ConflictError('Both reviewer submissions must remain unchanged after confirmation', 'STALE_SUBMISSION_VERSION');
    if (!paperSnapshot.exists || !sourceMatchesPaper(extractionData(paperSnapshot.data()), currentSource)) {
      throw new ConflictError('Full-text source changed after confirmation', 'SOURCE_REVISION_MISMATCH');
    }
    const current = extractionData(consensusSnapshot.data());
    const currentVersion = typeof current.version === 'number' ? Number(current.version) : 0;
    if (currentVersion !== payload.expectedVersion) throw new ConflictError('Consensus version is stale', 'STALE_CONSENSUS_VERSION');
    const now = new Date().toISOString();
    const analysis = payload.analysis as ExtractionConsensusAnalysis;
    const response = {
      taskId: task.id,
      status: analysisHasBlockingConflict(analysis) ? 'CONFLICT' as const : 'DRAFT' as const,
      consensusStatus: 'DRAFT' as const,
      version: currentVersion + 1,
      confirmationConsumed: true,
      canonicalConsensusFinalized: false,
      analysis,
    };
    transaction.set(consensusRecordRef(task.projectId, task.paperId), {
      id: 'consensus', projectId: task.projectId, paperId: task.paperId,
      templateId: payload.templateId, templateVersion: payload.templateVersion,
      reviewerIds: assignment.reviewerIds, citation: buildExtractionCitation(extractionData(paperSnapshot.data())),
      values: payload.values, findings: payload.findings, agentAnalysis: analysis,
      sourceAssetId: payload.sourceAssetId, sourceRevision: payload.sourceRevision, sourceHash: payload.sourceHash,
      status: 'DRAFT', version: currentVersion + 1, createdAt: typeof current.createdAt === 'string' ? current.createdAt : now,
      updatedAt: now, finalizedByAgentId: task.agentId, finalizedByTaskId: task.id,
    });
    consensusDraftAudit(transaction, task.projectId, task.paperId, `agent:${task.agentId}`, 'AGENT_CONSENSUS_DRAFT_SAVED', Object.keys(payload.values), currentVersion + 1, response.status);
    transaction.update(reference, { usedAt: now, idempotencyKey: input.idempotencyKey, result: response });
    transaction.set(receiptReference, { taskId: task.id, action: 'CONSENSUS_DRAFT', payloadDigest: input.payloadDigest, idempotencyKey: input.idempotencyKey, result: response, createdAt: now });
    return response;
  });
  return send(res, result);
}));

router.post('/tasks/:taskId/consensus-submit-challenge', wrap(async (req, res) => {
  const task = await getLeaderExtractionTask(req, req.params.taskId);
  const input = parse(leaderConsensusSubmitChallengeBody, req.body);
  const context = await loadExtractionPaperContext(task.projectId, task.paperId);
  const fullText = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in fullText) throw new ConflictError('Full-text is not ready for consensus', 'FULLTEXT_UNAVAILABLE');
  const consensusSnapshot = await consensusRecordRef(task.projectId, task.paperId).get();
  const consensus = extractionData(consensusSnapshot.data());
  if (!consensusSnapshot.exists || consensus.status !== 'DRAFT') throw new ConflictError('Save a consensus draft before submitting', 'CONSENSUS_DRAFT_REQUIRED');
  const analysis = consensus.agentAnalysis as ExtractionConsensusAnalysis | undefined;
  if (!analysis || analysisHasBlockingConflict(analysis)) throw new ConflictError('Resolve all consensus conflicts before submitting', 'CONSENSUS_CONFLICT');
  if (hasPendingConsensusFinding(consensus.findings)) throw new ConflictError('Resolve all consensus findings before submitting', 'CONSENSUS_FINDINGS_INCOMPLETE');
  if (consensus.sourceAssetId !== fullText.sourceAssetId || consensus.sourceRevision !== fullText.sourceRevision || consensus.sourceHash !== fullText.sourceHash
    || analysis.sourceRevision !== fullText.sourceRevision || analysis.sourceHash !== fullText.sourceHash) {
    throw new ConflictError('Consensus draft source revision is stale', 'SOURCE_REVISION_MISMATCH');
  }
  if (typeof consensus.version !== 'number' || consensus.version !== input.expectedVersion) throw new ConflictError('Consensus version is stale', 'STALE_CONSENSUS_VERSION');
  validateExtractionValues(context.template, consensus.values as Record<string, unknown>, true);
  const payload = {
    taskId: task.id, expectedVersion: input.expectedVersion, draftVersion: consensus.version,
    templateId: context.assignment.templateId, templateVersion: context.assignment.templateVersion,
    sourceAssetId: fullText.sourceAssetId, sourceRevision: fullText.sourceRevision, sourceHash: fullText.sourceHash,
    values: consensus.values, findings: consensus.findings, analysisDigest: stablePayloadDigest(analysis),
  };
  const id = randomUUID();
  const challenge: Challenge = {
    id, action: 'CONSENSUS_OFFICIAL', taskId: task.id, agentId: task.agentId, projectId: task.projectId, paperId: task.paperId,
    payload, payloadDigest: stablePayloadDigest(payload), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  };
  await challengeRef(task.projectId, task.paperId, id).create(challenge);
  return send(res, { challengeId: id, payloadDigest: challenge.payloadDigest, expiresAt: challenge.expiresAt, payload, confirmation: 'Required before official consensus submission' });
}));

router.post('/tasks/:taskId/consensus-submit', wrap(async (req, res) => {
  const task = await getLeaderExtractionTask(req, req.params.taskId);
  const input = parse(challengeSchema, req.body);
  if (!input.idempotencyKey) throw new BadRequestError('idempotencyKey is required after confirmation');
  const currentSource = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in currentSource) throw new ConflictError('Full-text is not ready for consensus', 'FULLTEXT_UNAVAILABLE');
  const result = await db.runTransaction(async (transaction) => {
    const reference = challengeRef(task.projectId, task.paperId, input.challengeId);
    const receiptReference = idempotencyRef(task.projectId, task.paperId, task.agentId, 'CONSENSUS_OFFICIAL', input.idempotencyKey!);
    const receiptSnapshot = await transaction.get(receiptReference);
    if (receiptSnapshot.exists) {
      const receipt = receiptSnapshot.data() as { taskId?: string; payloadDigest?: string; result?: unknown };
      if (receipt.taskId !== task.id || receipt.payloadDigest !== input.payloadDigest || !receipt.result) {
        throw new ConflictError('Idempotency key is already bound to another official consensus', 'IDEMPOTENCY_KEY_REUSED');
      }
      return receipt.result;
    }
    const challengeSnapshot = await transaction.get(reference);
    const assignmentSnapshot = await transaction.get(assignmentRef(task.projectId, task.paperId));
    const paperSnapshot = await transaction.get(paperRef(task.projectId, task.paperId));
    const consensusSnapshot = await transaction.get(consensusRecordRef(task.projectId, task.paperId));
    if (!challengeSnapshot.exists) throw new NotFoundError('Confirmation challenge not found', 'CONFIRMATION_NOT_FOUND');
    const challenge = challengeSnapshot.data() as Challenge;
    if (challenge.action !== 'CONSENSUS_OFFICIAL' || challenge.taskId !== task.id || challenge.agentId !== task.agentId || challenge.payloadDigest !== input.payloadDigest) {
      throw new ConflictError('Confirmation challenge does not match the official consensus', 'CONFIRMATION_MISMATCH');
    }
    if (challenge.usedAt) {
      if (challenge.idempotencyKey === input.idempotencyKey && challenge.result) return challenge.result;
      throw new ConflictError('Confirmation challenge has already been used', 'CONFIRMATION_USED');
    }
    if (Date.parse(challenge.expiresAt) <= Date.now()) throw new ConflictError('Confirmation challenge has expired', 'CONFIRMATION_EXPIRED');
    const payload = challenge.payload as Record<string, unknown>;
    if (stablePayloadDigest(payload) !== input.payloadDigest) throw new ConflictError('Official consensus changed after confirmation', 'CONFIRMATION_MISMATCH');
    if (payload.sourceAssetId !== currentSource.sourceAssetId || payload.sourceRevision !== currentSource.sourceRevision || payload.sourceHash !== currentSource.sourceHash) {
      throw new ConflictError('Consensus source revision is stale', 'SOURCE_REVISION_MISMATCH');
    }
    const assignment = extractionData(assignmentSnapshot.data());
    const currentConsensus = extractionData(consensusSnapshot.data());
    if (!Array.isArray(assignment.reviewerIds) || assignment.templateId !== payload.templateId || assignment.templateVersion !== payload.templateVersion) {
      throw new ConflictError('Consensus template version is stale', 'STALE_TEMPLATE_VERSION');
    }
    if (!consensusSnapshot.exists || currentConsensus.status !== 'DRAFT' || Number(currentConsensus.version || 0) !== Number(payload.expectedVersion)) {
      throw new ConflictError('Consensus draft is stale or unavailable', 'STALE_CONSENSUS_VERSION');
    }
    if (stablePayloadDigest(currentConsensus.values) !== stablePayloadDigest(payload.values)
      || stablePayloadDigest(currentConsensus.findings) !== stablePayloadDigest(payload.findings)
      || stablePayloadDigest(currentConsensus.agentAnalysis) !== String(payload.analysisDigest)) {
      throw new ConflictError('Consensus draft changed after confirmation', 'CONFIRMATION_MISMATCH');
    }
    if (analysisHasBlockingConflict(currentConsensus.agentAnalysis as ExtractionConsensusAnalysis)) {
      throw new ConflictError('Resolve all consensus conflicts before submitting', 'CONSENSUS_CONFLICT');
    }
    if (hasPendingConsensusFinding(currentConsensus.findings)) {
      throw new ConflictError('Resolve all consensus findings before submitting', 'CONSENSUS_FINDINGS_INCOMPLETE');
    }
    const currentAnalysis = currentConsensus.agentAnalysis as ExtractionConsensusAnalysis;
    if (currentConsensus.sourceAssetId !== currentSource.sourceAssetId
      || currentConsensus.sourceRevision !== currentSource.sourceRevision
      || currentConsensus.sourceHash !== currentSource.sourceHash
      || currentAnalysis.sourceRevision !== currentSource.sourceRevision
      || currentAnalysis.sourceHash !== currentSource.sourceHash) {
      throw new ConflictError('Consensus draft source revision is stale', 'SOURCE_REVISION_MISMATCH');
    }
    const reviewerSnapshots = await Promise.all((assignment.reviewerIds as string[]).map((reviewerId: string) => transaction.get(reviewerRecordRef(task.projectId, task.paperId, reviewerId))));
    if (reviewerSnapshots.some((snapshot) => {
      const reviewer = extractionData(snapshot.data());
      return !snapshot.exists || reviewer.status !== 'SUBMITTED' || !reviewer.values
        || reviewer.templateId !== assignment.templateId || reviewer.templateVersion !== assignment.templateVersion;
    })) throw new ConflictError('Both assigned reviewers must submit before consensus', 'CONSENSUS_SUBMISSIONS_REQUIRED');
    if (!paperSnapshot.exists || !sourceMatchesPaper(extractionData(paperSnapshot.data()), currentSource)) {
      throw new ConflictError('Full-text source changed after confirmation', 'SOURCE_REVISION_MISMATCH');
    }
    const now = new Date().toISOString();
    const finalRecord = {
      ...currentConsensus,
      status: 'COMPLETED' as const,
      version: Number(currentConsensus.version) + 1,
      updatedAt: now,
      completedAt: now,
      finalizedByAgentId: task.agentId,
      finalizedByTaskId: task.id,
    };
    transaction.set(consensusRecordRef(task.projectId, task.paperId), finalRecord);
    consensusDraftAudit(transaction, task.projectId, task.paperId, `agent:${task.agentId}`, 'AGENT_CONSENSUS_FINALIZED', Object.keys(payload.values as Record<string, unknown>), finalRecord.version, 'MCP leader consensus submitted');
    const response = {
      taskId: task.id, status: 'COMPLETED' as const, version: finalRecord.version,
      official: true, confirmationConsumed: true, canonicalConsensusFinalized: true,
    };
    transaction.update(reference, { usedAt: now, idempotencyKey: input.idempotencyKey, result: response });
    transaction.set(receiptReference, { taskId: task.id, action: 'CONSENSUS_OFFICIAL', payloadDigest: input.payloadDigest, idempotencyKey: input.idempotencyKey, result: response, createdAt: now });
    transaction.update(agentTaskRef(task.agentId, task.id), { status: 'COMPLETED', completedAt: now, agentConsensusStatus: 'COMPLETED' });
    return response;
  });
  return send(res, result);
}));

router.post('/tasks/:taskId/consensus-challenge', wrap(async (req, res) => {
  const task = await getLeaderExtractionTask(req, req.params.taskId);
  const input = parse(consensusChallengeBody, req.body);
  const context = await loadExtractionPaperContext(task.projectId, task.paperId);
  await assertBothReviewerSubmissions(task.projectId, task.paperId, context.assignment.reviewerIds, context.assignment.templateId, context.assignment.templateVersion);
  validateExtractionValues(context.template, input.values, true);
  const fullText = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in fullText) throw new ConflictError('Full-text is not ready for consensus proposal', 'FULLTEXT_UNAVAILABLE');
  const payload = {
    taskId: task.id, expectedVersion: input.expectedVersion, templateId: context.assignment.templateId, templateVersion: context.assignment.templateVersion,
    sourceAssetId: fullText.sourceAssetId, sourceRevision: fullText.sourceRevision, sourceHash: fullText.sourceHash,
    values: input.values, findings: input.findings,
  };
  const id = randomUUID();
  const challenge: Challenge = {
    id, action: 'CONSENSUS_PROPOSAL', taskId: task.id, agentId: task.agentId, projectId: task.projectId, paperId: task.paperId,
    payload, payloadDigest: stablePayloadDigest(payload), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  };
  await challengeRef(task.projectId, task.paperId, id).create(challenge);
  send(res, { challengeId: id, payloadDigest: challenge.payloadDigest, expiresAt: challenge.expiresAt, payload, confirmation: 'Required before consensus proposal' });
}));

router.post('/tasks/:taskId/consensus-proposal', wrap(async (req, res) => {
  const task = await getLeaderExtractionTask(req, req.params.taskId);
  const input = parse(challengeSchema, req.body);
  if (!input.idempotencyKey) throw new BadRequestError('idempotencyKey is required after confirmation');
  const currentSource = await loadFullText(task.projectId, task.paperId);
  if ('blocked' in currentSource) throw new ConflictError('Full-text is not ready for consensus proposal', 'FULLTEXT_UNAVAILABLE');
  const result = await db.runTransaction(async transaction => {
    const reference = challengeRef(task.projectId, task.paperId, input.challengeId);
    const receiptReference = idempotencyRef(task.projectId, task.paperId, task.agentId, 'CONSENSUS_PROPOSAL', input.idempotencyKey!);
    const receiptSnapshot = await transaction.get(receiptReference);
    if (receiptSnapshot.exists) {
      const receipt = receiptSnapshot.data() as { taskId?: string; payloadDigest?: string; result?: unknown };
      if (receipt.taskId !== task.id || receipt.payloadDigest !== input.payloadDigest || !receipt.result) {
        throw new ConflictError('Idempotency key is already bound to another consensus payload', 'IDEMPOTENCY_KEY_REUSED');
      }
      return receipt.result;
    }
    const snapshot = await transaction.get(reference);
    const currentAssignmentSnapshot = await transaction.get(assignmentRef(task.projectId, task.paperId));
    const currentConsensusSnapshot = await transaction.get(consensusRecordRef(task.projectId, task.paperId));
    const currentPaperSnapshot = await transaction.get(paperRef(task.projectId, task.paperId));
    if (!snapshot.exists) throw new NotFoundError('Confirmation challenge not found', 'CONFIRMATION_NOT_FOUND');
    const challenge = snapshot.data() as Challenge;
    if (challenge.action !== 'CONSENSUS_PROPOSAL' || challenge.taskId !== task.id || challenge.agentId !== task.agentId || challenge.payloadDigest !== input.payloadDigest) {
      throw new ConflictError('Confirmation challenge does not match the proposed payload', 'CONFIRMATION_MISMATCH');
    }
    if (challenge.usedAt) {
      if (challenge.idempotencyKey === input.idempotencyKey && challenge.result) return challenge.result;
      throw new ConflictError('Confirmation challenge has already been used', 'CONFIRMATION_USED');
    }
    if (Date.parse(challenge.expiresAt) <= Date.now()) throw new ConflictError('Confirmation challenge has expired', 'CONFIRMATION_EXPIRED');
    const payload = challenge.payload as z.infer<typeof consensusChallengeBody> & { taskId: string; templateId: string; templateVersion: number; sourceAssetId: string; sourceRevision: string; sourceHash: string };
    if (stablePayloadDigest(payload) !== input.payloadDigest) throw new ConflictError('Consensus payload changed after confirmation', 'CONFIRMATION_MISMATCH');
    if (payload.sourceAssetId !== currentSource.sourceAssetId || payload.sourceRevision !== currentSource.sourceRevision || payload.sourceHash !== currentSource.sourceHash) {
      throw new ConflictError('Consensus source revision is stale', 'SOURCE_REVISION_MISMATCH');
    }
    const assignment = extractionData(currentAssignmentSnapshot.data());
    if (assignment.templateVersion !== payload.templateVersion || assignment.templateId !== payload.templateId || !Array.isArray(assignment.reviewerIds)
      || assignment.reviewerIds.length !== 2) {
      throw new ConflictError('Consensus template version is stale', 'STALE_TEMPLATE_VERSION');
    }
    const reviewerSnapshots = await Promise.all((assignment.reviewerIds as string[]).map(reviewerId => transaction.get(reviewerRecordRef(task.projectId, task.paperId, reviewerId))));
    if (reviewerSnapshots.some(reviewerSnapshot => {
      const reviewer = extractionData(reviewerSnapshot.data());
      return !reviewerSnapshot.exists || reviewer.status !== 'SUBMITTED' || !reviewer.values || typeof reviewer.values !== 'object'
        || reviewer.templateId !== assignment.templateId || reviewer.templateVersion !== assignment.templateVersion;
    })) throw new ConflictError('Both assigned reviewers must submit before consensus', 'CONSENSUS_SUBMISSIONS_REQUIRED');
    const consensusVersion = typeof extractionData(currentConsensusSnapshot.data()).version === 'number'
      ? Number(extractionData(currentConsensusSnapshot.data()).version) : 0;
    if (consensusVersion !== payload.expectedVersion) throw new ConflictError('Consensus version is stale', 'STALE_CONSENSUS_VERSION');
    if (!currentPaperSnapshot.exists || !sourceMatchesPaper(extractionData(currentPaperSnapshot.data()), currentSource)) {
      throw new ConflictError('Full-text source changed after confirmation', 'SOURCE_REVISION_MISMATCH');
    }
    const now = new Date().toISOString();
    const response = {
      proposalId: challenge.id, taskId: task.id, status: 'PENDING_HUMAN_PROMOTION' as const,
      expectedVersion: payload.expectedVersion, confirmationConsumed: true,
      canonicalRecordUntouched: true, requiresHumanFinalize: true,
    };
    transaction.set(proposalRef(task.projectId, task.paperId, challenge.id), {
      ...response, kind: 'CONSENSUS_PROPOSAL', action: 'CONSENSUS_PROPOSAL', agentId: task.agentId,
      projectId: task.projectId, paperId: task.paperId, templateId: payload.templateId, templateVersion: payload.templateVersion,
      sourceAssetId: payload.sourceAssetId, sourceRevision: payload.sourceRevision, sourceHash: payload.sourceHash,
      values: payload.values, findings: payload.findings,
      idempotencyKey: input.idempotencyKey, createdAt: now, updatedAt: now,
    });
    transaction.update(reference, { usedAt: now, idempotencyKey: input.idempotencyKey, result: response });
    transaction.set(receiptReference, { taskId: task.id, action: 'CONSENSUS_PROPOSAL', payloadDigest: input.payloadDigest, idempotencyKey: input.idempotencyKey, result: response, createdAt: now });
    return response;
  });
  return send(res, result);
}));

export default router;
