import { createHash, randomUUID } from 'node:crypto';
import axios from 'axios';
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
  templateVersion: z.number().int().min(1),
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
  templateVersion: number;
  values: Record<string, unknown>;
  evidence: Evidence[];
  baseVersion: number;
  version: number;
  status: 'DRAFT' | 'SUBMITTED';
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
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
  if (!result.success) throw new BadRequestError(result.error.issues.map(issue => issue.message).join('; '));
  return result.data;
};
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const stablePayloadDigest = (value: unknown) => sha256(JSON.stringify(value));
const draftRef = (projectId: string, paperId: string, agentId: string) => db.collection('projects').doc(projectId)
  .collection('papers').doc(paperId).collection('agentExtractionDrafts').doc(agentId);
const challengeRef = (projectId: string, paperId: string, challengeId: string) => db.collection('projects').doc(projectId)
  .collection('papers').doc(paperId).collection('agentExtractionChallenges').doc(challengeId);

function extractionTask(task: AgentTask): AgentTask {
  if (task.taskKind !== 'extraction') throw new ConflictError('This task is not an extraction task', 'EXTRACTION_TASK_REQUIRED');
  if (!task.reviewerId) throw new ForbiddenError('Extraction tasks require a reviewer-scoped agent token');
  return task;
}

async function getLeaderExtractionTask(req: AgentRequest, taskId: string): Promise<AgentTask> {
  if (req.projectAccess?.reviewerId) throw new ForbiddenError('Consensus proposals require a leader-scoped agent token');
  const task = await getTask(req.agent!.id, taskId);
  if (task.projectId !== req.projectAccess!.projectId) throw new NotFoundError('Task not found');
  if (task.taskKind !== 'extraction') throw new ConflictError('This task is not an extraction task', 'EXTRACTION_TASK_REQUIRED');
  return task;
}

function coordinateMap(markdown: string) {
  const coordinates: Array<{ paragraph: number; startOffset: number; endOffset: number; lineStart: number; lineEnd: number }> = [];
  let paragraph = 0;
  let segmentStart = 0;
  const addSegment = (start: number, end: number) => {
    const chunk = markdown.slice(start, end);
    const trimmed = chunk.trim();
    if (trimmed) {
      const leading = chunk.indexOf(trimmed);
      const startOffset = start + Math.max(leading, 0);
      const endOffset = startOffset + trimmed.length;
      const lineStart = markdown.slice(0, startOffset).split('\n').length;
      const lineEnd = markdown.slice(0, endOffset).split('\n').length;
      coordinates.push({ paragraph, startOffset, endOffset, lineStart, lineEnd });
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
  const { paper } = await loadExtractionPaperContext(projectId, paperId);
  const pdf = extractionData(paper.pdf);
  const status = String(pdf.processingStatus || 'UNAVAILABLE');
  if (status === 'PENDING' || status === 'PROCESSING') {
    return { blocked: status, retryAfter: 10 } as const;
  }
  if (status !== 'COMPLETED' || extractionData(pdf.fullText).status !== 'COMPLETED') {
    const fullTextStatus = String(extractionData(pdf.fullText).status || status || 'UNAVAILABLE');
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
    markdown,
    sourceAssetId: assetId,
    sourceRevision,
    sourceHash,
    coordinateMap: coordinateMap(markdown),
  };
}

function validateEvidence(evidence: Evidence[], markdown: string, sourceAssetId: string, sourceRevision: string, sourceHash: string, fieldIds: Set<string>) {
  const issues: string[] = [];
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
  const snapshot = await draftRef(task.projectId, task.paperId, task.agentId).get();
  if (!snapshot.exists) throw new NotFoundError('Extraction draft not found', 'EXTRACTION_DRAFT_NOT_FOUND');
  return snapshot.data() as AgentExtractionDraft;
}

async function claimChallenge(task: AgentTask, action: Challenge['action'], input: z.infer<typeof challengeSchema>): Promise<{ challenge: Challenge; replay: unknown | null }> {
  const reference = challengeRef(task.projectId, task.paperId, input.challengeId);
  return db.runTransaction(async transaction => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) throw new NotFoundError('Confirmation challenge not found', 'CONFIRMATION_NOT_FOUND');
    const challenge = snapshot.data() as Challenge;
    if (challenge.action !== action || challenge.taskId !== task.id || challenge.agentId !== task.agentId
      || challenge.payloadDigest !== input.payloadDigest) throw new ConflictError('Confirmation challenge does not match the proposed payload', 'CONFIRMATION_MISMATCH');
    if (challenge.usedAt) {
      if (input.idempotencyKey && challenge.idempotencyKey === input.idempotencyKey) return { challenge, replay: challenge.result ?? null };
      throw new ConflictError('Confirmation challenge has already been used', 'CONFIRMATION_USED');
    }
    if (challenge.claimedAt) throw new ConflictError('Confirmation challenge is already being processed', 'CONFIRMATION_IN_PROGRESS');
    if (Date.parse(challenge.expiresAt) <= Date.now()) throw new ConflictError('Confirmation challenge has expired', 'CONFIRMATION_EXPIRED');
    transaction.update(reference, { claimedAt: new Date().toISOString(), ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}) });
    return { challenge, replay: null };
  });
}

async function completeChallenge(challenge: Challenge, result: unknown) {
  await challengeRef(challenge.projectId, challenge.paperId, challenge.id).update({ usedAt: new Date().toISOString(), result });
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
  if (input.templateVersion !== context.assignment.templateVersion) throw new ConflictError('Template version is stale', 'STALE_TEMPLATE_VERSION');
  validateExtractionValues(context.template, input.values, false);
  const fullText = evidence.length ? await loadFullText(task.projectId, task.paperId) : null;
  if (fullText && 'blocked' in fullText) throw new ConflictError('Full-text is not ready for evidence capture', 'FULLTEXT_UNAVAILABLE');
  const evidenceIssues = fullText ? validateEvidence(evidence, fullText.markdown, fullText.sourceAssetId, fullText.sourceRevision, fullText.sourceHash, new Set(indexExtractionFields(context.template).keys())) : [];
  if (evidenceIssues.length) throw new BadRequestError(evidenceIssues.join('; '), 'INVALID_EVIDENCE');
  const reference = draftRef(task.projectId, task.paperId, task.agentId);
  const snapshot = await reference.get();
  const current = snapshot.exists ? snapshot.data() as AgentExtractionDraft : null;
  const currentVersion = current?.version ?? 0;
  if (input.expectedVersion !== currentVersion) throw new ConflictError('Extraction draft version is stale', 'STALE_EXTRACTION_DRAFT_VERSION');
  const now = new Date().toISOString();
  const next: AgentExtractionDraft = {
    taskId: task.id, agentId: task.agentId, reviewerId: task.reviewerId!, projectId: task.projectId, paperId: task.paperId,
    templateVersion: input.templateVersion, values: input.values, evidence,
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
  try { validateExtractionValues(context.template, draft.values, false); } catch (error) {
    issues.push({ code: 'INVALID_VALUES', severity: 'BLOCK', message: error instanceof Error ? error.message : 'Values are invalid' });
  }
  if (!draft.evidence.length) issues.push({ code: 'EVIDENCE_MISSING', severity: 'WARN', message: 'No evidence coordinates were supplied' });
  else {
    const fullText = await loadFullText(task.projectId, task.paperId);
    if ('blocked' in fullText) issues.push({ code: 'FULLTEXT_UNAVAILABLE', severity: 'BLOCK', message: 'Full-text is not ready' });
    else issues.push(...validateEvidence(draft.evidence, fullText.markdown, fullText.sourceAssetId, fullText.sourceRevision, fullText.sourceHash, new Set(indexExtractionFields(context.template).keys()))
      .map(message => ({ code: 'INVALID_EVIDENCE', severity: 'BLOCK' as const, message })));
  }
  const status = issues.some(issue => issue.severity === 'BLOCK') ? 'BLOCK' : issues.length ? 'WARN' : 'PASS';
  send(res, { status, issues, draftVersion: draft.version, model: { status: 'NOT_CONFIGURED' }, checkedAt: new Date().toISOString() });
}));

router.post('/tasks/:taskId/submit-challenge', wrap(async (req, res) => {
  const task = extractionTask(await getScopedTask(req, req.params.taskId));
  const draft = await getDraft(task);
  if (draft.status === 'SUBMITTED') throw new ConflictError('Extraction draft has already been submitted', 'EXTRACTION_ALREADY_SUBMITTED');
  const payload = { taskId: task.id, draftVersion: draft.version, baseVersion: draft.baseVersion, values: draft.values, evidence: draft.evidence };
  const id = randomUUID();
  const challenge: Challenge = {
    id, action: 'SUBMIT', taskId: task.id, agentId: task.agentId, projectId: task.projectId, paperId: task.paperId, reviewerId: task.reviewerId,
    payload, payloadDigest: stablePayloadDigest(payload), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  };
  await challengeRef(task.projectId, task.paperId, id).create(challenge);
  send(res, { challengeId: id, payloadDigest: challenge.payloadDigest, expiresAt: challenge.expiresAt, confirmation: 'Required before submission' });
}));

router.post('/tasks/:taskId/submit', wrap(async (req, res) => {
  const task = extractionTask(await getScopedTask(req, req.params.taskId));
  const input = parse(challengeSchema, req.body);
  const claim = await claimChallenge(task, 'SUBMIT', input);
  if (claim.replay) return send(res, claim.replay);
  const draft = await getDraft(task);
  if (stablePayloadDigest({ taskId: task.id, draftVersion: draft.version, baseVersion: draft.baseVersion, values: draft.values, evidence: draft.evidence }) !== input.payloadDigest) {
    throw new ConflictError('Draft changed after confirmation; create a new challenge', 'CONFIRMATION_MISMATCH');
  }
  const workflow = new ExtractionWorkflowService();
  const result = await workflow.submitReviewerRecord(task.projectId, task.paperId, task.reviewerId!, {
    templateVersion: draft.templateVersion, values: draft.values, evidence: draft.evidence, expectedVersion: draft.baseVersion,
  });
  await draftRef(task.projectId, task.paperId, task.agentId).update({ status: 'SUBMITTED', submittedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  await completeChallenge(claim.challenge, result);
  return send(res, { ...result, evidence: draft.evidence, confirmationConsumed: true });
}));

router.post('/tasks/:taskId/consensus-challenge', wrap(async (req, res) => {
  const task = await getLeaderExtractionTask(req, req.params.taskId);
  const input = parse(consensusChallengeBody, req.body);
  const context = await loadExtractionPaperContext(task.projectId, task.paperId);
  validateExtractionValues(context.template, input.values, false);
  const payload = { taskId: task.id, expectedVersion: input.expectedVersion, values: input.values, findings: input.findings };
  const id = randomUUID();
  const challenge: Challenge = {
    id, action: 'CONSENSUS_PROPOSAL', taskId: task.id, agentId: task.agentId, projectId: task.projectId, paperId: task.paperId,
    payload, payloadDigest: stablePayloadDigest(payload), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  };
  await challengeRef(task.projectId, task.paperId, id).create(challenge);
  send(res, { challengeId: id, payloadDigest: challenge.payloadDigest, expiresAt: challenge.expiresAt, confirmation: 'Required before consensus proposal' });
}));

router.post('/tasks/:taskId/consensus-proposal', wrap(async (req, res) => {
  const task = await getLeaderExtractionTask(req, req.params.taskId);
  const input = parse(challengeSchema, req.body);
  const claim = await claimChallenge(task, 'CONSENSUS_PROPOSAL', input);
  if (claim.replay) return send(res, claim.replay);
  const payload = claim.challenge.payload as z.infer<typeof consensusChallengeBody> & { taskId: string };
  if (stablePayloadDigest(payload) !== input.payloadDigest) throw new ConflictError('Consensus payload changed after confirmation', 'CONFIRMATION_MISMATCH');
  const result = await new ExtractionWorkflowService().saveConsensusDraft(task.projectId, task.paperId, `agent:${task.agentId}`, {
    expectedVersion: payload.expectedVersion, values: payload.values, findings: payload.findings,
  });
  const response = { ...result, confirmationConsumed: true, requiresHumanFinalize: true };
  await completeChallenge(claim.challenge, response);
  return send(res, response);
}));

export default router;
