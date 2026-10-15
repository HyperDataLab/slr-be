import { createHash, randomUUID } from 'node:crypto';
import axios from 'axios';
import { FieldValue } from 'firebase-admin/firestore';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { db } from '../../config/firebase.js';
import { cloudinary } from '../../config/cloudinary.js';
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
import { ExtractionWorkflowService } from './extraction.workflow.service.js';

const router = Router();
router.use(requireAgentToken);
const extractionWorkflow = new ExtractionWorkflowService();

const valuesSchema = z.record(z.unknown());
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
  action: 'SUBMIT' | 'CONSENSUS_PROPOSAL';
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
const stablePayloadDigest = (value: unknown) => sha256(JSON.stringify(value));
const draftRef = (projectId: string, paperId: string, taskId: string, agentId: string) => db.collection('projects').doc(projectId)
  .collection('papers').doc(paperId).collection('agentExtractionDrafts').doc(taskId).collection('agents').doc(agentId);
const projectRef = (projectId: string) => db.collection('projects').doc(projectId);
const paperRef = (projectId: string, paperId: string) => projectRef(projectId).collection('papers').doc(paperId);
const assignmentRef = (projectId: string, paperId: string) => projectRef(projectId).collection('extractionAssignments').doc(paperId);
const reviewerRecordRef = (projectId: string, paperId: string, reviewerId: string) => paperRef(projectId, paperId).collection('extractionRecords').doc(reviewerId);
const consensusRecordRef = (projectId: string, paperId: string) => paperRef(projectId, paperId).collection('extractionRecords').doc('consensus');
const proposalRef = (projectId: string, paperId: string, proposalId: string) => db.collection('projects').doc(projectId)
  .collection('papers').doc(paperId).collection('agentExtractionProposals').doc(proposalId);
const idempotencyRef = (projectId: string, paperId: string, agentId: string, action: Challenge['action'], key: string) => db.collection('projects').doc(projectId)
  .collection('papers').doc(paperId).collection('agentExtractionReceipts').doc(sha256(`${agentId}:${action}:${key}`));
const challengeRef = (projectId: string, paperId: string, challengeId: string) => db.collection('projects').doc(projectId)
  .collection('papers').doc(paperId).collection('agentExtractionChallenges').doc(challengeId);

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
  const prefix = `slr-system/projects/${projectId}/papers/`;
  if (!assetId || !assetId.startsWith(prefix)) throw new ConflictError('Full-text Markdown is unavailable', 'FULLTEXT_UNAVAILABLE');
  let response;
  try {
    response = await axios.get<string>(cloudinary.url(assetId, { resource_type: 'raw', secure: true }), {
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
  const snapshot = await db.collection('projects').doc(projectId).collection('papers').doc(paperId)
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
    baseVersion: current?.baseVersion ?? await currentCanonicalVersion(task.projectId, task.paperId, task.reviewerId!),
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
