import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import axios from 'axios';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { normalizeProjectRole, requireProjectRole } from '../../middleware/role.middleware.js';
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError, UnauthorizedError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { hydratePaper, paperArtifactDeliveryUrl } from '../papers/paper-assets.js';
import { isWorkRepositoryPublicId, projectPapersPrefix } from '../papers/paper-storage-paths.js';
import type { Paper } from '../papers/papers.types.js';
import type { Query } from 'firebase-admin/firestore';
import { loadExtractionPaperContext } from '../data-extraction/extraction.workflow.shared.js';

import { papersForProject } from '../papers/paper-collection.js';
type Agent = {
  id: string;
  name: string;
  description: string;
  isActive: boolean;
  /** Legacy global credentials are ignored by the project-scoped token middleware. */
  tokenHash?: string;
  tokenCiphertext?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
};

export type ProjectAccess = {
  id: string;
  agentId: string;
  projectId: string;
  reviewerId?: string;
  /** Server-issued capabilities; absence is fail-closed for privileged workflows. */
  agentCapabilities?: string[];
  projectName: string;
  isActive: boolean;
  tokenHash: string;
  tokenCiphertext: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
};

type ReviewerAgentWorkspace = {
  reviewerId: string;
  projectId: string;
  selectedAgentId: string | null;
  updatedAt: string;
};

export type AgentTask = {
  id: string;
  agentId: string;
  projectId: string;
  paperId: string;
  reviewerId?: string;
  taskKind: 'screening' | 'extraction';
  /** Server-owned capability required by the task workflow. */
  agentCapability?: 'screening:review' | 'screening:leader' | 'extraction:review' | 'extraction:leader';
  agentProposalStatus?: 'PENDING_HUMAN_PROMOTION';
  agentProposalId?: string;
  stage?: 'TITLE_ABSTRACT' | 'FULL_TEXT';
  protocolSnapshot?: {
    version: string;
    capturedAt: string;
    researchQuestions: unknown[];
    inclusionCriteria: unknown[];
    exclusionCriteria: unknown[];
  };
  paperTitle?: string;
  projectName?: string;
  instructions: string;
  status: 'ASSIGNED' | 'COMPLETED';
  createdAt: string;
  createdBy: string;
  completedAt?: string;
  result?: {
    decision: string;
    reasoning: string;
    data?: Record<string, unknown>;
    kind?: 'ADVISORY_RECOMMENDATION';
    stage?: 'TITLE_ABSTRACT' | 'FULL_TEXT';
    consensusEligible?: false;
  };
};

export type AgentRequest = Request & { agent?: Agent; projectAccess?: ProjectAccess };

const agents = db.collection('agents');
const createAgentSchema = z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(1000).default('') }).strict();
const updateAgentSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().trim().max(1000).optional(), isActive: z.boolean().optional() }).strict().refine(value => Object.keys(value).length > 0);
const connectAgentSchema = z.object({ agentId: z.string().trim().min(1).max(160).refine(value => !value.includes('/')) }).strict();
const updateAccessSchema = z.object({ isActive: z.boolean() }).strict();
const createTaskSchema = z.object({ paperId: z.string().trim().min(1).max(160), instructions: z.string().trim().max(5000).default('') }).strict();
const createReviewerTaskSchema = createTaskSchema.extend({
  stage: z.enum(['TITLE_ABSTRACT', 'FULL_TEXT']).default('TITLE_ABSTRACT'),
  taskKind: z.enum(['screening', 'extraction']).default('screening'),
});
const submitResultSchema = z.object({
  decision: z.string().trim().min(1).max(100),
  reasoning: z.string().trim().min(1).max(16000),
  data: z.record(z.string(), z.unknown()).optional(),
}).strict();

function effectiveScreeningStage(task: Pick<AgentTask, 'stage' | 'taskKind'>): 'TITLE_ABSTRACT' | 'FULL_TEXT' {
  // Stage-less legacy screening tasks historically exposed Markdown, so keep
  // their interpretation consistent and treat them as Full Text tasks.
  return task.stage || 'FULL_TEXT';
}

const screeningReviewPolicy = (task: Pick<AgentTask, 'stage' | 'taskKind'>) => {
  const stage = effectiveScreeningStage(task);
  return {
    role: 'ADVISORY_ONLY' as const,
    consensusEligible: false,
    humanDecisionRequired: true,
    stage,
    scope: stage === 'TITLE_ABSTRACT'
      ? 'Assess only the title, abstract, and paper.keywords when present. If keywords is null, treat it as unavailable and never infer keywords. Use only evidence in these fields; missing information or silence in the abstract is unclear, not not_met. Recommend EXCLUDE only when the available metadata clearly proves an exclusion criterion or failure of an inclusion criterion. If evidence is insufficient and there is no clear exclusion basis, use UNCERTAIN. ADVANCE_TO_FULL_TEXT requests full-text review and is not final inclusion.'
      : 'Assess the completed full-text Markdown against all inclusion and exclusion criteria. Use only evidence in the full text. Recommend INCLUDE only when the evidence adequately satisfies the inclusion criteria and no exclusion criterion applies. Recommend EXCLUDE only when full-text evidence clearly establishes an exclusion criterion or failure of an inclusion criterion; use UNCERTAIN when evidence is missing or ambiguous, or the full text is failed or unavailable. Wait for Retry-After while extraction is pending or processing. If the source is PARTIAL, do not review or submit a conclusion; wait for a COMPLETED source revision. AI recommendations remain advisory and require the human reviewer vote and any leader resolution.',
    allowedRecommendations: stage === 'TITLE_ABSTRACT'
      ? ['ADVANCE_TO_FULL_TEXT', 'EXCLUDE', 'UNCERTAIN']
      : ['INCLUDE', 'EXCLUDE', 'UNCERTAIN'],
  };
};

function normalizeScreeningRecommendation(task: AgentTask, decision: string): string {
  const normalized = decision.trim().toUpperCase().replace(/[ -]+/g, '_');
  const stage = effectiveScreeningStage(task);
  if (stage === 'TITLE_ABSTRACT') {
    if (normalized === 'ADVANCE_TO_FULL_TEXT') return normalized;
    if (normalized === 'EXCLUDE' || normalized === 'UNCERTAIN') return normalized;
  } else {
    if (normalized === 'INCLUDE' || normalized === 'EXCLUDE' || normalized === 'UNCERTAIN') return normalized;
  }
  throw new BadRequestError(`Invalid recommendation for ${stage}. Allowed values: ${screeningReviewPolicy(task).allowedRecommendations.join(', ')}`);
}

const publicAgent = (agent: Agent) => ({
  id: agent.id,
  name: agent.name,
  description: agent.description,
  isActive: agent.isActive,
  createdAt: agent.createdAt,
  updatedAt: agent.updatedAt,
  createdBy: agent.createdBy,
  hasLegacyToken: Boolean(agent.tokenHash),
});
const publicAccess = (access: ProjectAccess) => ({
  id: access.id,
  agentId: access.agentId,
  projectId: access.projectId,
  projectName: access.projectName,
  isActive: access.isActive,
  agentCapabilities: access.agentCapabilities || [],
  createdAt: access.createdAt,
  updatedAt: access.updatedAt,
  createdBy: access.createdBy,
});
const leaderTaskProgress = (task: AgentTask, agentName: string) => ({
  id: task.id,
  agentId: task.agentId,
  agentName,
  projectId: task.projectId,
  paperId: task.paperId,
  paperTitle: task.paperTitle,
  taskKind: task.taskKind,
  stage: task.stage,
  instructions: task.instructions,
  status: task.status,
  result: task.result,
  createdAt: task.createdAt,
  completedAt: task.completedAt,
});
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const accessIdForProject = (projectId: string) => hash(projectId);
const accessIdForReviewer = (projectId: string, reviewerId: string) => hash(`${projectId}:${reviewerId}`);
const issueToken = (agentId: string, accessId: string) => `slrp_${agentId}.${accessId}.${randomBytes(32).toString('base64url')}`;
const encryptionKey = () => {
  const raw = env.AGENT_TOKEN_ENCRYPTION_KEY?.trim() || '';
  const key = /^[A-Za-z0-9_-]{43}$/.test(raw) ? Buffer.from(raw, 'base64url')
    : /^[a-fA-F0-9]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : null;
  if (!key || key.length !== 32) {
    throw new AppError('Configure AGENT_TOKEN_ENCRYPTION_KEY with a persistent 32-byte key', 503, 'AGENT_TOKEN_KEY_REQUIRED');
  }
  return key;
};
const encryptToken = (scope: string, token: string): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(scope, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.');
};
const decryptToken = (access: ProjectAccess): string => {
  const [version, encodedIv, encodedTag, encodedCiphertext] = access.tokenCiphertext.split('.');
  if (version !== 'v1' || !encodedIv || !encodedTag || !encodedCiphertext) {
    throw new AppError('Stored agent token has an unsupported format', 503, 'AGENT_TOKEN_DECRYPT_FAILED');
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(encodedIv, 'base64url'));
    decipher.setAAD(Buffer.from(`${access.agentId}:${access.id}`, 'utf8'));
    decipher.setAuthTag(Buffer.from(encodedTag, 'base64url'));
    const token = Buffer.concat([decipher.update(Buffer.from(encodedCiphertext, 'base64url')), decipher.final()]).toString('utf8');
    if (hash(token) !== access.tokenHash) throw new Error('Token hash mismatch');
    return token;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('Stored agent token cannot be decrypted with the configured key', 503, 'AGENT_TOKEN_DECRYPT_FAILED');
  }
};
const send = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
const wrap = (handler: (req: any, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(handler(req, res)).catch(next);
};
const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestError(result.error.issues.map(issue => issue.message).join('; '));
  return result.data;
};
const agentRef = (id: string) => agents.doc(id);
const accessRef = (agentId: string, accessId: string) => agentRef(agentId).collection('projectAccess').doc(accessId);
const projectAccessRef = (agentId: string, projectId: string) => accessRef(agentId, accessIdForProject(projectId));
const reviewerAccessRef = (agentId: string, projectId: string, reviewerId: string) =>
  accessRef(agentId, accessIdForReviewer(projectId, reviewerId));
const reviewerWorkspaceRef = (projectId: string, reviewerId: string) =>
  db.collection('projects').doc(projectId).collection('reviewerAiWorkspaces').doc(reviewerId);
const taskRef = (agentId: string, taskId: string) => agentRef(agentId).collection('tasks').doc(taskId);

export const agentTaskRef = taskRef;

function isUnambiguousLegacyScreeningTask(value: Partial<AgentTask>): boolean {
  return !value.taskKind
    && (value.stage === 'TITLE_ABSTRACT' || value.stage === 'FULL_TEXT')
    && typeof value.paperId === 'string'
    && typeof value.projectId === 'string'
    && typeof value.agentId === 'string'
    && !('templateVersion' in value)
    && !('extractionAssignmentId' in value)
    && !('evidence' in value)
    && !('agentCapability' in value);
}

async function resolveStoredTask(reference: ReturnType<typeof taskRef>, value: AgentTask): Promise<AgentTask> {
  if (value.taskKind === 'screening' || value.taskKind === 'extraction') return value;

  if (isUnambiguousLegacyScreeningTask(value)) {
    const taskKindMigratedAt = new Date().toISOString();
    await reference.update({ taskKind: 'screening', taskKindMigratedAt });
    return { ...value, taskKind: 'screening' };
  }

  throw new ConflictError('Task kind is missing or ambiguous; run the bounded task-kind migration', 'TASK_KIND_REQUIRED');
}

async function listTasks(
  agentId: string,
  query: Request['query'],
  projectId?: string,
  reviewerId?: string,
  visibility?: (task: AgentTask) => Promise<boolean>,
) {
  const limitValue = Number(query.limit || 50);
  if (!Number.isInteger(limitValue) || limitValue < 1 || limitValue > 100) throw new BadRequestError('limit must be between 1 and 100');
  const stageFilter = query.stage === undefined
    ? undefined
    : typeof query.stage === 'string' && ['TITLE_ABSTRACT', 'FULL_TEXT'].includes(query.stage)
      ? query.stage as 'TITLE_ABSTRACT' | 'FULL_TEXT'
      : (() => { throw new BadRequestError('stage must be TITLE_ABSTRACT or FULL_TEXT'); })();
  const tasks = agentRef(agentId).collection('tasks');
  // An equality-only project query uses the automatic single-field index.
  const baseQuery: Query = projectId
    ? tasks.where('projectId', '==', projectId)
    : tasks.orderBy('createdAt', 'desc');
  let itemsQuery: Query = reviewerId ? baseQuery.where('reviewerId', '==', reviewerId) : baseQuery;
  const cursorId = typeof query.cursor === 'string' ? query.cursor : undefined;
  if (query.cursor) {
    if (typeof query.cursor !== 'string') throw new BadRequestError('Invalid cursor');
    const cursor = await taskRef(agentId, query.cursor).get();
    if (!cursor.exists
      || (projectId && cursor.data()?.projectId !== projectId)
      || (reviewerId && cursor.data()?.reviewerId !== reviewerId)
      || (stageFilter && (cursor.data()?.stage || 'FULL_TEXT') !== stageFilter)) {
      throw new BadRequestError('Invalid cursor');
    }
    itemsQuery = itemsQuery.startAfter(cursor);
  }
  if (!visibility && !stageFilter) {
    const snapshot = await itemsQuery.limit(limitValue + 1).get();
    const hasMore = snapshot.docs.length > limitValue;
    const docs = snapshot.docs.slice(0, limitValue);
    const items = await Promise.all(docs.map(doc => resolveStoredTask(taskRef(agentId, doc.id), doc.data() as AgentTask)));
    return { items, nextCursor: hasMore ? docs.at(-1)?.id : null, hasMore };
  }

  const collected: AgentTask[] = [];
  let exhausted = false;
  let currentQuery = itemsQuery;
  const batchSize = Math.max(limitValue + 1, 25);
  while (collected.length <= limitValue && !exhausted) {
    const snapshot = await currentQuery.limit(Math.min(batchSize, 100)).get();
    if (!snapshot.docs.length) {
      exhausted = true;
      break;
    }
    const tasks = await Promise.all(snapshot.docs.map(doc => resolveStoredTask(taskRef(agentId, doc.id), doc.data() as AgentTask)));
    const visible = (await Promise.all(tasks.map(async task => ({
      task,
      allowed: (!stageFilter || effectiveScreeningStage(task) === stageFilter)
        && (!visibility || await visibility(task)),
    })))).filter(item => item.allowed).map(item => item.task);
    collected.push(...visible);
    exhausted = snapshot.docs.length < Math.min(batchSize, 100);
    if (!exhausted) currentQuery = itemsQuery.startAfter(snapshot.docs.at(-1));
  }
  const items = collected.slice(0, limitValue);
  const hasMore = collected.length > limitValue || !exhausted;
  return { items, nextCursor: hasMore ? items.at(-1)?.id || cursorId || null : null, hasMore };
}

async function hydrateTaskPage(projectId: string, tasks: AgentTask[]) {
  const projectRef = db.collection('projects').doc(projectId);
  const protocolRef = projectRef.collection('protocol').doc('main');
  const paperRefs = tasks.map(task => papersForProject(projectRef).doc(task.paperId));
  const [projectSnapshot, protocolSnapshot, paperSnapshots] = await Promise.all([
    projectRef.get(),
    protocolRef.get(),
    Promise.all(Array.from({ length: Math.ceil(paperRefs.length / 80) }, async (_, index) =>
      db.getAll(...paperRefs.slice(index * 80, (index + 1) * 80)))),
  ]);
  const projectData = projectSnapshot.data() || {};
  const protocolData = protocolSnapshot.data() || {};
  const rawPapers = paperSnapshots.flat().map((snapshot, index) => ({
    ...(snapshot.data() as Paper | undefined),
    id: tasks[index].paperId,
  }));

  // Hydrate Cloudinary-backed bibliographic metadata with bounded concurrency;
  // keep the task page usable if one paper's metadata asset is temporarily unavailable.
  const hydratedPapers: Paper[] = new Array(rawPapers.length);
  let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(8, rawPapers.length) }, async () => {
    while (nextIndex < rawPapers.length) {
      const index = nextIndex++;
      try {
        hydratedPapers[index] = await hydratePaper(rawPapers[index]) as Paper;
      } catch {
        hydratedPapers[index] = rawPapers[index] as Paper;
      }
    }
  }));

  const papersById = new Map(hydratedPapers.map(paper => [paper.id, paper]));
  return {
    project: {
      id: projectId,
      name: projectData.name || projectData.title || tasks[0]?.projectName || projectId,
      researchQuestions: protocolData.researchQuestions || projectData.researchQuestions || [],
      inclusionCriteria: protocolData.inclusionCriteria || projectData.inclusionCriteria || [],
      exclusionCriteria: protocolData.exclusionCriteria || projectData.exclusionCriteria || [],
    },
    items: tasks.map(task => {
      const paper = papersById.get(task.paperId);
      return {
        ...task,
        ...(task.taskKind === 'screening' ? { stage: effectiveScreeningStage(task) } : {}),
        ...(task.taskKind === 'screening' ? { reviewPolicy: screeningReviewPolicy(task) } : {}),
        ...(task.taskKind === 'screening' && effectiveScreeningStage(task) === 'FULL_TEXT'
          ? { markdownPath: `/api/agent/v1/tasks/${task.id}/markdown` }
          : {}),
        paper: {
          id: task.paperId,
          title: paper?.title || task.paperTitle || '',
          abstract: paper?.abstract || '',
          keywords: normalizePaperKeywords(paper?.keywords),
          authors: paper?.authors || [],
          doi: paper?.doi || null,
          year: paper?.year || null,
          journal: paper?.journal || '',
          source: paper?.source || '',
          fullTextStatus: paperFullTextStatus(paper),
        },
      };
    }),
  };
}

function normalizePaperKeywords(value: unknown): string[] | null {
  const values = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,;]+/)
      : [];
  const keywords = values
    .filter((keyword): keyword is string => typeof keyword === 'string')
    .map(keyword => keyword.trim())
    .filter(Boolean);
  return keywords.length ? keywords : null;
}

function paperFullTextStatus(paper?: Partial<Paper> | null): string {
  const pdf = paper?.pdf;
  if (!pdf) return 'UNAVAILABLE';
  const processingStatus = pdf.processingStatus;
  if (processingStatus === 'PENDING' || processingStatus === 'PROCESSING' || processingStatus === 'FAILED') {
    return processingStatus;
  }
  if (processingStatus === 'COMPLETED') return pdf.fullText?.status || 'UNAVAILABLE';
  return pdf.fullText?.status || processingStatus || 'UNAVAILABLE';
}

function hasCompletedFullText(paper: Partial<Paper>, projectId: string): boolean {
  const assetPrefix = projectPapersPrefix(projectId);
  return paper.pdf?.processingStatus === 'COMPLETED'
    && paper.pdf.fullText?.status === 'COMPLETED'
    && Boolean(paper.metadataFile?.publicId?.startsWith(assetPrefix)
      || isWorkRepositoryPublicId(paper.workId, paper.metadataFile?.publicId));
}

async function getAgent(id: string): Promise<Agent> {
  const snapshot = await agentRef(id).get();
  if (!snapshot.exists) throw new NotFoundError('Agent not found');
  return snapshot.data() as Agent;
}

async function getProjectAccess(agentId: string, projectId: string): Promise<ProjectAccess> {
  const snapshot = await projectAccessRef(agentId, projectId).get();
  if (!snapshot.exists) throw new NotFoundError('Agent is not connected to this project');
  return snapshot.data() as ProjectAccess;
}

export async function getTask(agentId: string, taskId: string): Promise<AgentTask> {
  const reference = taskRef(agentId, taskId);
  const snapshot = await reference.get();
  if (!snapshot.exists) throw new NotFoundError('Task not found');
  return resolveStoredTask(reference, snapshot.data() as AgentTask);
}

async function reviewerHasPaperAssignment(projectId: string, paperId: string, reviewerId: string): Promise<boolean> {
  const projectRef = db.collection('projects').doc(projectId);
  const [assignment, member] = await Promise.all([
    projectRef.collection('reviewProcessPapers').doc(paperId).get(),
    projectRef.collection('members').doc(reviewerId).get(),
  ]);
  const data = assignment.data() || {};
  const reviewerIds = Array.isArray(data.reviewerIds)
    ? data.reviewerIds
    : Array.isArray(data.memberIds)
      ? data.memberIds
      : [];
  return assignment.exists
    && member.exists
    && normalizeProjectRole(member.data()?.role) === 'REVIEWER'
    && reviewerIds.some(id => String(id) === reviewerId);
}

function paperIsAtScreeningStage(paper: Partial<Paper>, stage: 'TITLE_ABSTRACT' | 'FULL_TEXT'): boolean {
  return stage === 'TITLE_ABSTRACT'
    ? paper.status === 'IMPORTED' || paper.status === 'SCREENING_TITLE_ABSTRACT'
    : paper.status === 'SCREENING_FULL_TEXT';
}

async function screeningTaskStageIsActive(task: AgentTask): Promise<boolean> {
  const paper = await papersForProject(db.collection('projects').doc(task.projectId)).doc(task.paperId).get();
  return paper.exists && paperIsAtScreeningStage(paper.data() as Paper, effectiveScreeningStage(task));
}

async function reviewerHasExtractionAssignment(projectId: string, paperId: string, reviewerId: string): Promise<boolean> {
  const projectRef = db.collection('projects').doc(projectId);
  const [member, context] = await Promise.all([
    projectRef.collection('members').doc(reviewerId).get(),
    loadExtractionPaperContext(projectId, paperId).catch(() => null),
  ]);
  return Boolean(context?.assignment.reviewerIds.some(id => String(id) === reviewerId)
    && member.exists
    && normalizeProjectRole(member.data()?.role) === 'REVIEWER');
}

export async function getScopedTask(req: AgentRequest, taskId: string): Promise<AgentTask> {
  const task = await getTask(req.agent!.id, taskId);
  const access = req.projectAccess!;
  const projectTaskCapability = task.taskKind === 'screening' ? 'screening:leader' : 'extraction:leader';
  if (task.agentId !== req.agent!.id
    || task.projectId !== access.projectId
    || (access.reviewerId
      ? task.reviewerId !== access.reviewerId
      : Boolean(task.reviewerId)
        || !access.agentCapabilities?.includes(projectTaskCapability)
        || task.agentCapability !== projectTaskCapability)) {
    throw new NotFoundError('Task not found');
  }
  if (task.reviewerId && !(task.taskKind === 'extraction'
    ? await reviewerHasExtractionAssignment(task.projectId, task.paperId, task.reviewerId)
    : await reviewerHasPaperAssignment(task.projectId, task.paperId, task.reviewerId))) {
    throw new NotFoundError('Task not found');
  }
  if (task.taskKind === 'screening' && task.status === 'ASSIGNED' && !(await screeningTaskStageIsActive(task))) {
    throw new ConflictError('The paper has moved on from this screening stage', 'TASK_STAGE_INACTIVE');
  }
  return task;
}

/** Agent keys are separate from Firebase user tokens and the public upload API key. */
export const requireAgentToken = async (req: AgentRequest, _res: Response, next: NextFunction) => {
  try {
    const authorization = req.headers.authorization || '';
    const match = /^Bearer (slrp_([A-Za-z0-9]{20})\.([a-f0-9]{64})\.([A-Za-z0-9_-]{43}))$/.exec(authorization);
    if (!match) throw new UnauthorizedError('Missing or invalid agent token');
    const [agentSnapshot, accessSnapshot] = await Promise.all([agentRef(match[2]).get(), accessRef(match[2], match[3]).get()]);
    const agent = agentSnapshot.exists ? agentSnapshot.data() as Agent : undefined;
    const access = accessSnapshot.exists ? accessSnapshot.data() as ProjectAccess : undefined;
    const candidate = Buffer.from(hash(match[1]), 'hex');
    const expected = Buffer.from(access?.tokenHash || '0'.repeat(64), 'hex');
    if (!agent?.isActive || !access?.isActive || access.agentId !== agent.id || access.id !== match[3]
      || (access.reviewerId
        ? accessIdForReviewer(access.projectId, access.reviewerId) !== access.id
        : accessIdForProject(access.projectId) !== access.id)
      || expected.length !== candidate.length || !timingSafeEqual(expected, candidate)) {
      throw new UnauthorizedError('Agent token is invalid or no longer active. Copy the current token from the reviewer AI workspace and update the MCP connection.');
    }
    req.agent = agent;
    req.projectAccess = access;
    // QA is a reviewer-scoped capability on the same isolated reviewer token.
    // Add it lazily so existing reviewer connections receive the new workflow
    // without reusing or decrypting a leader token.
    if (access.reviewerId && !access.agentCapabilities?.includes('quality:review')) {
      access.agentCapabilities = [...new Set([...(access.agentCapabilities || []), 'quality:review'])];
      await accessRef(agent.id, access.id).update({ agentCapabilities: access.agentCapabilities, updatedAt: new Date().toISOString() });
    }
    // Leader access records issued before QA consensus was introduced only
    // contain screening/extraction capabilities. Migrate those records lazily
    // after the token has already passed authentication so the existing leader
    // token keeps working and does not need to be copied again.
    const capabilities = access.agentCapabilities || [];
    const isLeaderAccess = !access.reviewerId
      && capabilities.some((capability) => ['screening:leader', 'extraction:leader'].includes(capability));
    if (isLeaderAccess && (
      !capabilities.includes('quality:leader')
      || !capabilities.includes('quality:submit-resolution')
    )) {
      access.agentCapabilities = [...new Set([
        ...capabilities,
        'quality:leader',
        'quality:submit-resolution',
      ])];
      await accessRef(agent.id, access.id).update({
        agentCapabilities: access.agentCapabilities,
        updatedAt: new Date().toISOString(),
      });
    }
    resSetNoStore(_res);
    next();
  } catch (error) {
    next(error);
  }
};

function resSetNoStore(res: Response) { res.set('Cache-Control', 'no-store'); }

export const adminAgentRoutes = Router();
adminAgentRoutes.use(requireAuth, requireGlobalAdmin);

adminAgentRoutes.get('/', wrap(async (_req, res) => {
  const snapshot = await agents.get();
  send(res, snapshot.docs.map(doc => publicAgent(doc.data() as Agent)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
}));

adminAgentRoutes.post('/', wrap(async (req: AuthenticatedRequest, res) => {
  const input = parse(createAgentSchema, req.body);
  const ref = agents.doc();
  const now = new Date().toISOString();
  const agent: Agent = { id: ref.id, name: input.name, description: input.description || '', isActive: true, createdAt: now, updatedAt: now, createdBy: req.user!.uid };
  await ref.create(agent);
  send(res, publicAgent(agent), 201);
}));

adminAgentRoutes.patch('/:agentId', wrap(async (req, res) => {
  const changes = parse(updateAgentSchema, req.body);
  await getAgent(req.params.agentId);
  await agentRef(req.params.agentId).update({ ...changes, updatedAt: new Date().toISOString() });
  send(res, publicAgent(await getAgent(req.params.agentId)));
}));

adminAgentRoutes.post('/:agentId/migrate-task-kinds', wrap(async (req, res) => {
  const agent = await getAgent(req.params.agentId);
  const snapshot = await agentRef(agent.id).collection('tasks').get();
  const batch = db.batch();
  let migrated = 0;
  let rejected = 0;
  const migratedAt = new Date().toISOString();
  for (const taskSnapshot of snapshot.docs) {
    const value = taskSnapshot.data() as AgentTask;
    if (value.taskKind === 'screening' || value.taskKind === 'extraction') continue;
    if (isUnambiguousLegacyScreeningTask(value)) {
      batch.update(taskRef(agent.id, taskSnapshot.id), { taskKind: 'screening', taskKindMigratedAt: migratedAt });
      migrated += 1;
    } else {
      rejected += 1;
    }
  }
  await batch.commit();
  send(res, { agentId: agent.id, migrated, rejected, audited: snapshot.docs.length });
}));

export const projectAgentRoutes = Router({ mergeParams: true });
projectAgentRoutes.use(requireAuth, requireProjectRole('OWNER'));

/** Reviewer-owned AI workspace. Agent access and tasks are isolated by project + reviewer. */
export const reviewerAgentRoutes = Router({ mergeParams: true });
reviewerAgentRoutes.use(requireAuth, requireProjectRole('REVIEWER'));

const reviewerUid = (req: AuthenticatedRequest) => {
  if (req.projectContext?.role !== 'REVIEWER' || !req.user?.uid) {
    throw new ForbiddenError('The AI review workspace is available to project reviewers only');
  }
  return req.user.uid;
};

async function getReviewerAccess(agentId: string, projectId: string, reviewerId: string): Promise<ProjectAccess> {
  const snapshot = await reviewerAccessRef(agentId, projectId, reviewerId).get();
  if (!snapshot.exists) throw new NotFoundError('Agent is not connected to this reviewer workspace');
  return snapshot.data() as ProjectAccess;
}

type ReviewerTokenResult = {
  access: ProjectAccess;
  accessToken: string;
  repaired: boolean;
};

/**
 * Reissue a reviewer-scoped token without reading the old ciphertext.
 * This is the recovery path for records encrypted with a previous backend key.
 */
async function reissueReviewerToken(access: ProjectAccess): Promise<ReviewerTokenResult> {
  const accessToken = issueToken(access.agentId, access.id);
  const updatedAt = new Date().toISOString();
  const tokenCiphertext = encryptToken(`${access.agentId}:${access.id}`, accessToken);
  const updates = {
    tokenHash: hash(accessToken),
    tokenCiphertext,
    updatedAt,
  };
  await reviewerAccessRef(access.agentId, access.projectId, access.reviewerId!).update(updates);
  return { access: { ...access, ...updates }, accessToken, repaired: true };
}

async function revealReviewerToken(access: ProjectAccess): Promise<ReviewerTokenResult> {
  try {
    return { access, accessToken: decryptToken(access), repaired: false };
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'AGENT_TOKEN_DECRYPT_FAILED') throw error;
    return reissueReviewerToken(access);
  }
}

reviewerAgentRoutes.get('/agents', wrap(async (req: AuthenticatedRequest, res) => {
  const reviewerId = reviewerUid(req);
  const projectId = req.params.projectId;
  const [catalog, workspaceSnapshot] = await Promise.all([
    agents.get(),
    reviewerWorkspaceRef(projectId, reviewerId).get(),
  ]);
  let entries = await Promise.all(catalog.docs.map(async doc => {
    const agent = doc.data() as Agent;
    const accessSnapshot = await reviewerAccessRef(agent.id, projectId, reviewerId).get();
    return { agent: publicAgent(agent), access: accessSnapshot.exists ? publicAccess(accessSnapshot.data() as ProjectAccess) : null };
  }));
  const workspace = workspaceSnapshot.exists ? workspaceSnapshot.data() as ReviewerAgentWorkspace : null;
  let selectedAgentId = workspace?.selectedAgentId || null;
  if (!selectedAgentId || !entries.some(entry => entry.agent.id === selectedAgentId && entry.access)) {
    const mostRecentlyUpdated = (candidates: typeof entries) => [...candidates]
      .sort((a, b) => (b.access?.updatedAt || '').localeCompare(a.access?.updatedAt || ''))[0]?.agent.id || null;
    selectedAgentId = mostRecentlyUpdated(entries.filter(entry => entry.access?.isActive))
      || mostRecentlyUpdated(entries.filter(entry => entry.access));
  }

  if (workspace?.selectedAgentId !== selectedAgentId) {
    await reviewerWorkspaceRef(projectId, reviewerId).set({ reviewerId, projectId, selectedAgentId, updatedAt: new Date().toISOString() });
  }
  resSetNoStore(res);
  send(res, { agents: entries, selectedAgentId });
}));

reviewerAgentRoutes.post('/agents', wrap(async (req: AuthenticatedRequest, res) => {
  const reviewerId = reviewerUid(req);
  const { agentId } = parse(connectAgentSchema, req.body);
  const agent = await getAgent(agentId);
  if (!agent.isActive) throw new ConflictError('This agent is disabled in the system catalog');
  const projectId = req.params.projectId;
  const project = await db.collection('projects').doc(projectId).get();
  if (!project.exists) throw new NotFoundError('Project not found');
  const ref = reviewerAccessRef(agentId, projectId, reviewerId);
  const workspaceRef = reviewerWorkspaceRef(projectId, reviewerId);
  const now = new Date().toISOString();
  const connected = await db.runTransaction(async transaction => {
    const [workspaceSnapshot, targetAccessSnapshot] = await Promise.all([
      transaction.get(workspaceRef),
      transaction.get(ref),
    ]);
    const currentAgentId = workspaceSnapshot.exists ? String(workspaceSnapshot.data()?.selectedAgentId || '') : '';

    const previousAccessRef = currentAgentId && currentAgentId !== agentId
      ? reviewerAccessRef(currentAgentId, projectId, reviewerId)
      : null;
    const previousAccessSnapshot = previousAccessRef
      ? await transaction.get(previousAccessRef)
      : null;

    if (currentAgentId === agentId && targetAccessSnapshot.exists && targetAccessSnapshot.data()?.isActive) {
      transaction.set(workspaceRef, { reviewerId, projectId, selectedAgentId: agentId, updatedAt: now });
      return { access: targetAccessSnapshot.data() as ProjectAccess, accessToken: null as string | null, created: false };
    }

    if (previousAccessRef && previousAccessSnapshot?.exists && previousAccessSnapshot.data()?.isActive) {
      transaction.update(previousAccessRef, { isActive: false, updatedAt: now });
    }

    const existingAccess = targetAccessSnapshot.exists ? targetAccessSnapshot.data() as ProjectAccess : null;
    const issuedToken = issueToken(agentId, ref.id);
    const access: ProjectAccess = {
      id: ref.id, agentId, projectId, reviewerId,
      projectName: project.data()?.name || project.data()?.title || projectId,
      isActive: true,
      agentCapabilities: ['screening:review', 'extraction:review', 'quality:review'],
      tokenHash: hash(issuedToken),
      tokenCiphertext: encryptToken(`${agentId}:${ref.id}`, issuedToken),
      createdAt: existingAccess?.createdAt || now,
      updatedAt: now,
      createdBy: existingAccess?.createdBy || reviewerId,
    };
    transaction.set(ref, access);
    transaction.set(workspaceRef, { reviewerId, projectId, selectedAgentId: agentId, updatedAt: now });
    return { access, accessToken: issuedToken, created: true };
  });
  resSetNoStore(res);
  send(res, {
    access: publicAccess(connected.access),
    accessToken: connected.accessToken || (await revealReviewerToken(connected.access)).accessToken,
  }, connected.created ? 201 : 200);
}));

reviewerAgentRoutes.get('/agents/:agentId/token', wrap(async (req: AuthenticatedRequest, res) => {
  const access = await getReviewerAccess(req.params.agentId, req.params.projectId, reviewerUid(req));
  const revealed = await revealReviewerToken(access);
  resSetNoStore(res);
  if (revealed.repaired) res.set('X-Agent-Token-Repaired', 'true');
  send(res, { accessToken: revealed.accessToken, repaired: revealed.repaired });
}));

reviewerAgentRoutes.post('/agents/:agentId/rotate-token', wrap(async (req: AuthenticatedRequest, res) => {
  const access = await getReviewerAccess(req.params.agentId, req.params.projectId, reviewerUid(req));
  const rotated = await reissueReviewerToken(access);
  resSetNoStore(res);
  send(res, { access: publicAccess(rotated.access), accessToken: rotated.accessToken });
}));

reviewerAgentRoutes.patch('/agents/:agentId', wrap(async (req: AuthenticatedRequest, res) => {
  const reviewerId = reviewerUid(req);
  const changes = parse(updateAccessSchema, req.body);
  const access = await getReviewerAccess(req.params.agentId, req.params.projectId, reviewerId);
  const rotatedToken = changes.isActive ? null : issueToken(access.agentId, access.id);
  await reviewerAccessRef(access.agentId, access.projectId, reviewerId).update({
    ...changes,
    ...(rotatedToken ? {
      tokenHash: hash(rotatedToken),
      tokenCiphertext: encryptToken(`${access.agentId}:${access.id}`, rotatedToken),
    } : {}),
    updatedAt: new Date().toISOString(),
  });
  send(res, publicAccess(await getReviewerAccess(access.agentId, access.projectId, reviewerId)));
}));

reviewerAgentRoutes.get('/agents/:agentId/tasks', wrap(async (req: AuthenticatedRequest, res) => {
  const reviewerId = reviewerUid(req);
  await getReviewerAccess(req.params.agentId, req.params.projectId, reviewerId);
  send(res, await listTasks(req.params.agentId, req.query, req.params.projectId, reviewerId));
}));

reviewerAgentRoutes.post('/agents/:agentId/tasks', wrap(async (req: AuthenticatedRequest, res) => {
  const reviewerId = reviewerUid(req);
  const input = parse(createReviewerTaskSchema, req.body);
  const projectId = req.params.projectId;
  const agent = await getAgent(req.params.agentId);
  const access = await getReviewerAccess(agent.id, projectId, reviewerId);
  if (!agent.isActive || !access.isActive) throw new ConflictError('Agent access is disabled');
  if (input.taskKind === 'extraction') {
    const { assignment } = await loadExtractionPaperContext(projectId, input.paperId);
    if (!assignment.reviewerIds.includes(reviewerId)) {
      throw new ForbiddenError('You can only send extraction papers assigned to you');
    }
  }
  const projectRef = db.collection('projects').doc(projectId);
  const [project, protocol, paper] = await Promise.all([
    projectRef.get(),
    projectRef.collection('protocol').doc('main').get(),
    papersForProject(projectRef).doc(input.paperId).get(),
  ]);
  if (!project.exists || !paper.exists) throw new NotFoundError('Project or paper not found');
  const hasAssignment = input.taskKind === 'extraction'
    ? (await loadExtractionPaperContext(projectId, input.paperId)).assignment.reviewerIds.includes(reviewerId)
    : await reviewerHasPaperAssignment(projectId, input.paperId, reviewerId);
  if (!hasAssignment) {
    throw new ForbiddenError('You can only send papers assigned to you for AI review');
  }
  if (input.taskKind === 'screening') {
    const paperData = paper.data() as Paper;
    if (!paperIsAtScreeningStage(paperData, input.stage!)) {
      if (input.stage === 'TITLE_ABSTRACT') {
        throw new ConflictError('The paper is no longer in Title & Abstract screening', 'TASK_STAGE_INACTIVE');
      }
      throw new ConflictError(
        'Full-text agent review is available only after the paper passes Title & Abstract screening',
        'FULLTEXT_STAGE_NOT_READY',
      );
    }
    if (input.stage === 'FULL_TEXT' && !paperData.pdf?.storagePath) {
      throw new ConflictError('Attach a PDF before creating a Full Text agent review task', 'FULLTEXT_NOT_AVAILABLE');
    }
    if (input.stage === 'FULL_TEXT' && !['PENDING', 'PROCESSING', 'COMPLETED'].includes(String(paperData.pdf?.processingStatus || ''))) {
      throw new ConflictError('Full-text extraction is unavailable for this paper', 'FULLTEXT_UNAVAILABLE');
    }
    if (input.stage === 'FULL_TEXT' && paperData.pdf?.processingStatus === 'COMPLETED') {
      if (!hasCompletedFullText(paperData, projectId)) {
        throw new ConflictError('Completed full-text content is unavailable for this paper', 'FULLTEXT_UNAVAILABLE');
      }
    }
  }
  const ref = agentRef(agent.id).collection('tasks').doc();
  const protocolData = protocol.data() || {};
  const capturedAt = new Date().toISOString();
  const task: AgentTask = {
    id: ref.id, agentId: agent.id, projectId, reviewerId,
    taskKind: input.taskKind!,
    agentCapability: input.taskKind === 'extraction' ? 'extraction:review' : 'screening:review',
    stage: input.stage, paperId: input.paperId,
    protocolSnapshot: {
      version: String(protocolData.version || protocolData.updatedAt || protocolData.createdAt || 'unversioned'),
      capturedAt,
      researchQuestions: protocolData.researchQuestions || [],
      inclusionCriteria: protocolData.inclusionCriteria || [],
      exclusionCriteria: protocolData.exclusionCriteria || [],
    },
    projectName: project.data()?.name || project.data()?.title || projectId,
    paperTitle: paper.data()?.title || paper.data()?.pdfFileName || input.paperId,
    instructions: input.instructions ?? '', status: 'ASSIGNED', createdAt: capturedAt, createdBy: reviewerId,
  };
  await ref.create(task);
  send(res, task, 201);
}));

reviewerAgentRoutes.delete('/agents/:agentId/tasks/:taskId', wrap(async (req: AuthenticatedRequest, res) => {
  const reviewerId = reviewerUid(req);
  await getReviewerAccess(req.params.agentId, req.params.projectId, reviewerId);
  const task = await getTask(req.params.agentId, req.params.taskId);
  if (task.projectId !== req.params.projectId || task.reviewerId !== reviewerId) throw new NotFoundError('Task not found');
  if (task.status === 'COMPLETED') throw new ConflictError('Completed AI review tasks cannot be removed');
  await taskRef(req.params.agentId, req.params.taskId).delete();
  res.status(204).end();
}));

reviewerAgentRoutes.get('/tasks', wrap(async (req: AuthenticatedRequest, res) => {
  const reviewerId = reviewerUid(req);
  const rawPaperIds = req.query.paperIds;
  if (typeof rawPaperIds !== 'string') throw new BadRequestError('paperIds is required');
  const paperIds = [...new Set(rawPaperIds.split(',').map(id => id.trim()).filter(Boolean))];
  if (!paperIds.length || paperIds.length > 30 || paperIds.some(id => id.includes('/'))) {
    throw new BadRequestError('paperIds must contain between 1 and 30 valid paper IDs');
  }
  const catalog = await agents.get();
  const groupedTasks = await Promise.all(catalog.docs.map(async doc => {
    const agent = doc.data() as Agent;
    const snapshot = await agentRef(agent.id).collection('tasks').where('paperId', 'in', paperIds).limit(100).get();
    const tasks = await Promise.all(snapshot.docs
      .map(taskDoc => ({ reference: taskRef(agent.id, taskDoc.id), task: taskDoc.data() as AgentTask }))
      .filter(({ task }) => task.projectId === req.params.projectId && task.reviewerId === reviewerId)
      .map(async ({ reference, task }) => ({ ...await resolveStoredTask(reference, task), agentName: agent.name })));
    return tasks;
  }));
  send(res, groupedTasks.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
}));

projectAgentRoutes.get('/', wrap(async (req, res) => {
  const projectId = req.params.projectId;
  const catalog = await agents.get();
  const entries = await Promise.all(catalog.docs.map(async doc => {
    const agent = doc.data() as Agent;
    const accessSnapshot = await projectAccessRef(agent.id, projectId).get();
    return { agent: publicAgent(agent), access: accessSnapshot.exists ? publicAccess(accessSnapshot.data() as ProjectAccess) : null };
  }));
  send(res, entries);
}));

projectAgentRoutes.get('/tasks', wrap(async (req, res) => {
  const rawPaperIds = req.query.paperIds;
  if (typeof rawPaperIds !== 'string') throw new BadRequestError('paperIds is required');
  const paperIds = [...new Set(rawPaperIds.split(',').map(id => id.trim()).filter(Boolean))];
  if (!paperIds.length || paperIds.length > 30 || paperIds.some(id => id.includes('/'))) {
    throw new BadRequestError('paperIds must contain between 1 and 30 valid paper IDs');
  }

  const catalog = await agents.get();
  const groupedTasks = await Promise.all(catalog.docs.map(async doc => {
    const agent = doc.data() as Agent;
    const access = await projectAccessRef(agent.id, req.params.projectId).get();
    const capabilities = access.exists ? (access.data() as ProjectAccess).agentCapabilities || [] : [];
    if (!capabilities.includes('screening:leader')) return [];
    const snapshot = await agentRef(agent.id).collection('tasks')
      .where('paperId', 'in', paperIds).limit(100).get();
    const tasks = await Promise.all(snapshot.docs
      .map(taskDoc => ({ reference: taskRef(agent.id, taskDoc.id), task: taskDoc.data() as AgentTask }))
      .filter(({ task }) => task.projectId === req.params.projectId
        && !task.reviewerId
        && task.taskKind === 'screening'
        && task.agentCapability === 'screening:leader')
      .map(async ({ reference, task }) => leaderTaskProgress(await resolveStoredTask(reference, task), agent.name)));
    return tasks;
  }));
  send(res, groupedTasks.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
}));

projectAgentRoutes.post('/', wrap(async (req: AuthenticatedRequest, res) => {
  void req; void res;
  throw new ForbiddenError('Connect AI agents from the assigned reviewer workspace');
}));

projectAgentRoutes.get('/:agentId/token', wrap(async (req, res) => {
  const access = await getProjectAccess(req.params.agentId, req.params.projectId);
  if (!access.isActive || !access.agentCapabilities?.some((capability) =>
    ['screening:leader', 'extraction:leader', 'quality:leader'].includes(capability))) {
    throw new ForbiddenError('A project leader capability is required', 'LEADER_CAPABILITY_REQUIRED');
  }
  resSetNoStore(res);
  send(res, { accessToken: decryptToken(access) });
}));

/** Issue the separate, project-scoped capability used by the extraction leader flow. */
projectAgentRoutes.post('/:agentId/leader-access', wrap(async (req, res) => {
  const agent = await getAgent(req.params.agentId);
  const projectId = req.params.projectId;
  const project = await db.collection('projects').doc(projectId).get();
  if (!project.exists) throw new NotFoundError('Project not found');
  if (!agent.isActive) throw new ConflictError('Agent access is disabled');
  const ref = projectAccessRef(agent.id, projectId);
  const existing = await ref.get();
  const now = new Date().toISOString();
  const accessToken = issueToken(agent.id, ref.id);
  const existingAccess = existing.exists ? existing.data() as ProjectAccess : undefined;
  const access: ProjectAccess = {
    id: ref.id, agentId: agent.id, projectId,
    projectName: project.data()?.name || project.data()?.title || projectId,
    isActive: true,
    agentCapabilities: [...new Set([...(existingAccess?.agentCapabilities || []), 'extraction:leader', 'quality:leader', 'quality:submit-resolution'])],
    tokenHash: hash(accessToken),
    tokenCiphertext: encryptToken(`${agent.id}:${ref.id}`, accessToken),
    createdAt: existingAccess?.createdAt || now,
    updatedAt: now,
    createdBy: existingAccess?.createdBy || req.user!.uid,
  };
  await ref.set(access);
  resSetNoStore(res);
  send(res, { access: publicAccess(access), accessToken }, existing.exists ? 200 : 201);
}));

/** Issue the project-scoped QA leader capability without requiring extraction access. */
projectAgentRoutes.post('/:agentId/quality-access', wrap(async (req, res) => {
  const agent = await getAgent(req.params.agentId);
  const projectId = req.params.projectId;
  const project = await db.collection('projects').doc(projectId).get();
  if (!project.exists) throw new NotFoundError('Project not found');
  if (!agent.isActive) throw new ConflictError('Agent access is disabled');
  const ref = projectAccessRef(agent.id, projectId);
  const existing = await ref.get();
  const now = new Date().toISOString();
  const accessToken = issueToken(agent.id, ref.id);
  const existingAccess = existing.exists ? existing.data() as ProjectAccess : undefined;
  const access: ProjectAccess = {
    id: ref.id, agentId: agent.id, projectId,
    projectName: project.data()?.name || project.data()?.title || projectId,
    isActive: true,
    agentCapabilities: [...new Set([...(existingAccess?.agentCapabilities || []), 'quality:leader', 'quality:submit-resolution'])],
    tokenHash: hash(accessToken),
    tokenCiphertext: encryptToken(`${agent.id}:${ref.id}`, accessToken),
    createdAt: existingAccess?.createdAt || now,
    updatedAt: now,
    createdBy: existingAccess?.createdBy || req.user!.uid,
  };
  await ref.set(access);
  resSetNoStore(res);
  send(res, { access: publicAccess(access), accessToken }, existing.exists ? 200 : 201);
}));

/** Project owners can connect an agent for advisory screening without assigning it to a human reviewer. */
projectAgentRoutes.post('/:agentId/screening-access', wrap(async (req: AuthenticatedRequest, res) => {
  const agent = await getAgent(req.params.agentId);
  const projectId = req.params.projectId;
  const project = await db.collection('projects').doc(projectId).get();
  if (!project.exists) throw new NotFoundError('Project not found');
  if (!agent.isActive) throw new ConflictError('Agent access is disabled');
  const ref = projectAccessRef(agent.id, projectId);
  const existing = await ref.get();
  const existingAccess = existing.exists ? existing.data() as ProjectAccess : undefined;
  if (existingAccess?.isActive && existingAccess.agentCapabilities?.includes('screening:leader')) {
    resSetNoStore(res);
    return send(res, { access: publicAccess(existingAccess), accessToken: decryptToken(existingAccess) });
  }

  const now = new Date().toISOString();
  const accessToken = issueToken(agent.id, ref.id);
  const access: ProjectAccess = {
    id: ref.id, agentId: agent.id, projectId,
    projectName: project.data()?.name || project.data()?.title || projectId,
    isActive: true,
    agentCapabilities: [...new Set([...(existingAccess?.agentCapabilities || []), 'screening:leader'])],
    tokenHash: hash(accessToken),
    tokenCiphertext: encryptToken(`${agent.id}:${ref.id}`, accessToken),
    createdAt: existingAccess?.createdAt || now,
    updatedAt: now,
    createdBy: existingAccess?.createdBy || req.user!.uid,
  };
  await ref.set(access);
  resSetNoStore(res);
  send(res, { access: publicAccess(access), accessToken }, existing.exists ? 200 : 201);
}));

projectAgentRoutes.post('/:agentId/screening-tasks', wrap(async (req: AuthenticatedRequest, res) => {
  const input = parse(createReviewerTaskSchema, req.body);
  if (input.taskKind !== 'screening') throw new BadRequestError('Project leader AI tasks must be screening tasks');
  const stage = input.stage || 'TITLE_ABSTRACT';
  const agent = await getAgent(req.params.agentId);
  const access = await getProjectAccess(agent.id, req.params.projectId);
  if (!agent.isActive || !access.isActive || !access.agentCapabilities?.includes('screening:leader')) {
    throw new ForbiddenError('A project screening capability is required', 'SCREENING_CAPABILITY_REQUIRED');
  }

  const projectRef = db.collection('projects').doc(req.params.projectId);
  const [project, protocol, paper] = await Promise.all([
    projectRef.get(),
    projectRef.collection('protocol').doc('main').get(),
    papersForProject(projectRef).doc(input.paperId).get(),
  ]);
  if (!project.exists || !paper.exists) throw new NotFoundError('Project or paper not found');
  const paperData = paper.data() as Paper;
  if (!paperIsAtScreeningStage(paperData, stage)) {
    throw new ConflictError('The paper is no longer at this screening stage', 'TASK_STAGE_INACTIVE');
  }
  if (stage === 'FULL_TEXT') {
    if (!paperData.pdf?.storagePath) throw new ConflictError('Attach a PDF before creating a Full Text agent review task', 'FULLTEXT_NOT_AVAILABLE');
    if (!['PENDING', 'PROCESSING', 'COMPLETED'].includes(String(paperData.pdf.processingStatus || ''))) {
      throw new ConflictError('Full-text extraction is unavailable for this paper', 'FULLTEXT_UNAVAILABLE');
    }
    if (paperData.pdf.processingStatus === 'COMPLETED' && !hasCompletedFullText(paperData, req.params.projectId)) {
      throw new ConflictError('Completed full-text content is unavailable for this paper', 'FULLTEXT_UNAVAILABLE');
    }
  }

  const ref = agentRef(agent.id).collection('tasks').doc();
  const protocolData = protocol.data() || {};
  const createdAt = new Date().toISOString();
  const task: AgentTask = {
    id: ref.id, agentId: agent.id, projectId: req.params.projectId, paperId: input.paperId,
    taskKind: 'screening', agentCapability: 'screening:leader', stage,
    protocolSnapshot: {
      version: String(protocolData.version || protocolData.updatedAt || protocolData.createdAt || 'unversioned'),
      capturedAt: createdAt,
      researchQuestions: protocolData.researchQuestions || [],
      inclusionCriteria: protocolData.inclusionCriteria || [],
      exclusionCriteria: protocolData.exclusionCriteria || [],
    },
    projectName: project.data()?.name || project.data()?.title || req.params.projectId,
    paperTitle: paperData.title || paperData.pdfFileName || input.paperId,
    instructions: input.instructions || '', status: 'ASSIGNED', createdAt, createdBy: req.user!.uid,
  };
  await ref.create(task);
  send(res, task, 201);
}));

/** Create a server-owned leader task; reviewer-scoped tasks can never be used for consensus proposals. */
projectAgentRoutes.post('/:agentId/leader-tasks', wrap(async (req, res) => {
  const input = parse(createTaskSchema, req.body);
  const agent = await getAgent(req.params.agentId);
  const access = await getProjectAccess(agent.id, req.params.projectId);
  if (!agent.isActive || !access.isActive || !access.agentCapabilities?.includes('extraction:leader')) {
    throw new ForbiddenError('A leader capability is required to create extraction consensus tasks', 'LEADER_CAPABILITY_REQUIRED');
  }
  const projectRef = db.collection('projects').doc(req.params.projectId);
  const [project, protocol, paper] = await Promise.all([
    projectRef.get(), projectRef.collection('protocol').doc('main').get(), papersForProject(projectRef).doc(input.paperId).get(),
  ]);
  if (!project.exists || !paper.exists) throw new NotFoundError('Project or paper not found');
  await loadExtractionPaperContext(req.params.projectId, input.paperId);
  const ref = agentRef(agent.id).collection('tasks').doc();
  const protocolData = protocol.data() || {};
  const createdAt = new Date().toISOString();
  const task: AgentTask = {
    id: ref.id, agentId: agent.id, projectId: req.params.projectId, paperId: input.paperId,
    taskKind: 'extraction', agentCapability: 'extraction:leader', stage: 'FULL_TEXT',
    protocolSnapshot: {
      version: String(protocolData.version || protocolData.updatedAt || protocolData.createdAt || 'unversioned'),
      capturedAt: createdAt, researchQuestions: protocolData.researchQuestions || [],
      inclusionCriteria: protocolData.inclusionCriteria || [], exclusionCriteria: protocolData.exclusionCriteria || [],
    },
    projectName: project.data()?.name || project.data()?.title || req.params.projectId,
    paperTitle: paper.data()?.title || paper.data()?.pdfFileName || input.paperId,
    instructions: input.instructions || '', status: 'ASSIGNED', createdAt, createdBy: req.user!.uid,
  };
  await ref.create(task);
  send(res, task, 201);
}));

projectAgentRoutes.post('/:agentId/rotate-token', wrap(async (req, res) => {
  void req; void res;
  throw new ForbiddenError('Agent credentials are managed by each reviewer in their workspace');
}));

projectAgentRoutes.patch('/:agentId', wrap(async (req, res) => {
  void req; void res;
  throw new ForbiddenError('Agent access is managed by each reviewer in their workspace');
}));

projectAgentRoutes.get('/:agentId/tasks', wrap(async (req, res) => {
  const agent = await getAgent(req.params.agentId);
  const access = await getProjectAccess(req.params.agentId, req.params.projectId);
  const hasScreening = access.agentCapabilities?.includes('screening:leader');
  const hasExtraction = access.agentCapabilities?.includes('extraction:leader');
  const page = await listTasks(req.params.agentId, req.query, req.params.projectId, undefined, async task =>
    Boolean(!task.reviewerId && (hasScreening && task.taskKind === 'screening' && task.agentCapability === 'screening:leader'
      || hasExtraction && task.taskKind === 'extraction' && task.agentCapability === 'extraction:leader')));
  send(res, {
    ...page,
    items: page.items.map(task => leaderTaskProgress(task, agent.name)),
  });
}));

projectAgentRoutes.post('/:agentId/tasks', wrap(async (req: AuthenticatedRequest, res) => {
  void req; void res;
  throw new ForbiddenError('Assign AI review tasks from the assigned reviewer workspace');
}));

projectAgentRoutes.delete('/:agentId/tasks/:taskId', wrap(async (req, res) => {
  const access = await getProjectAccess(req.params.agentId, req.params.projectId);
  if (!access.isActive || !access.agentCapabilities?.includes('screening:leader')) {
    throw new ForbiddenError('A project screening capability is required', 'SCREENING_CAPABILITY_REQUIRED');
  }
  const task = await getTask(req.params.agentId, req.params.taskId);
  if (task.projectId !== req.params.projectId
    || task.reviewerId
    || task.taskKind !== 'screening'
    || task.agentCapability !== 'screening:leader') {
    throw new NotFoundError('Task not found');
  }
  if (task.status !== 'ASSIGNED' || task.result) {
    throw new ConflictError('Only pending AI screening tasks can be removed');
  }
  await taskRef(req.params.agentId, req.params.taskId).delete();
  res.status(204).end();
}));

export const externalAgentRoutes = Router();
externalAgentRoutes.use(requireAgentToken);

/**
 * Provision server-owned extraction tasks for the leader only after both
 * assigned human reviewers have submitted. This keeps the task id internal to
 * the agent workflow: the MCP client can discover it without asking a leader
 * to copy an opaque id from the UI.
 */
async function ensureLeaderExtractionTasks(agent: Agent, access: ProjectAccess): Promise<Array<{
  paperId: string;
  paperTitle: string;
  reviewerIds: string[];
  submittedReviewerIds: string[];
  missingReviewers: Array<{ slot: 'R1' | 'R2'; reviewerId: string }>;
  status: 'READY' | 'WAITING_FOR_REVIEWERS';
}>> {
  if (access.reviewerId || !access.agentCapabilities?.includes('extraction:leader')) return [];

  const projectRef = db.collection('projects').doc(access.projectId);
  const [projectSnapshot, protocolSnapshot, assignmentsSnapshot, existingTasksSnapshot] = await Promise.all([
    projectRef.get(),
    projectRef.collection('protocol').doc('main').get(),
    projectRef.collection('extractionAssignments').get(),
    agentRef(agent.id).collection('tasks').get(),
  ]);
  if (!projectSnapshot.exists) return [];

  const existingLeaderPapers = new Set(existingTasksSnapshot.docs
    .map(snapshot => snapshot.data() as AgentTask)
    .filter(task => task.projectId === access.projectId
      && !task.reviewerId
      && task.taskKind === 'extraction'
      && task.agentCapability === 'extraction:leader')
    .map(task => task.paperId));
  const protocolData = protocolSnapshot.data() || {};
  const projectData = projectSnapshot.data() || {};
  const readiness: Array<{
    paperId: string;
    paperTitle: string;
    reviewerIds: string[];
    submittedReviewerIds: string[];
    missingReviewers: Array<{ slot: 'R1' | 'R2'; reviewerId: string }>;
    status: 'READY' | 'WAITING_FOR_REVIEWERS';
  }> = [];

  for (const assignmentSnapshot of assignmentsSnapshot.docs) {
    const assignment = assignmentSnapshot.data() as { paperId?: string; reviewerIds?: unknown };
    const paperId = assignment.paperId || assignmentSnapshot.id;
    const reviewerIds = Array.isArray(assignment.reviewerIds)
      ? assignment.reviewerIds.map(String).filter(Boolean)
      : [];
    const paperRef = papersForProject(projectRef).doc(paperId);
    const [paperSnapshot, reviewerSnapshots] = await Promise.all([
      paperRef.get(),
      Promise.all(reviewerIds.slice(0, 2).map(reviewerId => paperRef.collection('extractionRecords').doc(reviewerId).get())),
    ]);
    if (!paperSnapshot.exists) continue;

    const assignedReviewerIds = reviewerIds.slice(0, 2);
    const submittedReviewerIds = assignedReviewerIds.filter((_, index) => {
      const snapshot = reviewerSnapshots[index];
      return Boolean(snapshot?.exists && snapshot.data()?.status === 'SUBMITTED');
    });
    const missingReviewers = assignedReviewerIds
      .map((reviewerId, index) => ({ slot: index === 0 ? 'R1' as const : 'R2' as const, reviewerId }))
      .filter(({ reviewerId }) => !submittedReviewerIds.includes(reviewerId));
    const paperData = paperSnapshot.data() || {};
    readiness.push({
      paperId,
      paperTitle: paperData.title || paperData.pdfFileName || paperId,
      reviewerIds: assignedReviewerIds,
      submittedReviewerIds,
      missingReviewers,
      status: assignedReviewerIds.length === 2 && missingReviewers.length === 0
        ? 'READY'
        : 'WAITING_FOR_REVIEWERS',
    });
    if (assignedReviewerIds.length < 2 || missingReviewers.length > 0 || existingLeaderPapers.has(paperId)) continue;

    // Reuse the same eligibility checks used by the extraction workflow.
    try { await loadExtractionPaperContext(access.projectId, paperId); } catch { continue; }

    const taskId = `leader-consensus-${hash(`${access.projectId}:${paperId}`).slice(0, 32)}`;
    const taskReference = taskRef(agent.id, taskId);
    const existing = await taskReference.get();
    if (existing.exists) {
      existingLeaderPapers.add(paperId);
      continue;
    }
    const createdAt = new Date().toISOString();
    const task: AgentTask = {
      id: taskId,
      agentId: agent.id,
      projectId: access.projectId,
      paperId,
      taskKind: 'extraction',
      agentCapability: 'extraction:leader',
      stage: 'FULL_TEXT',
      protocolSnapshot: {
        version: String(protocolData.version || protocolData.updatedAt || protocolData.createdAt || 'unversioned'),
        capturedAt: createdAt,
        researchQuestions: protocolData.researchQuestions || [],
        inclusionCriteria: protocolData.inclusionCriteria || [],
        exclusionCriteria: protocolData.exclusionCriteria || [],
      },
      projectName: projectData.name || projectData.title || access.projectId,
      paperTitle: paperData.title || paperData.pdfFileName || paperId,
      instructions: 'Compare the two submitted reviewer extraction records and prepare the project consensus.',
      status: 'ASSIGNED',
      createdAt,
      createdBy: 'system:leader-consensus',
    };
    try {
      await taskReference.create(task);
      existingLeaderPapers.add(paperId);
    } catch (error) {
      // A concurrent list call may have won the create race; surface other
      // failures instead of silently hiding provisioning problems.
      const code = (error as { code?: number | string }).code;
      if (code !== 6 && code !== '6' && code !== 'ALREADY_EXISTS') throw error;
    }
  }
  return readiness;
}

externalAgentRoutes.get('/tasks', wrap(async (req: AgentRequest, res) => {
  await ensureLeaderExtractionTasks(req.agent!, req.projectAccess!);
  const projectCapabilities = req.projectAccess!.agentCapabilities || [];
  if (req.query.stage !== undefined
    && !req.projectAccess!.reviewerId
    && !projectCapabilities.includes('screening:leader')) {
    throw new BadRequestError('stage filtering is available only for screening task lists');
  }
  const page = await listTasks(
    req.agent!.id,
    req.query,
    req.projectAccess!.projectId,
    req.projectAccess!.reviewerId,
    async task => {
      if (req.projectAccess!.reviewerId) {
        if (task.reviewerId !== req.projectAccess!.reviewerId) return false;
        if (task.taskKind === 'extraction') {
          return await reviewerHasExtractionAssignment(task.projectId, task.paperId, req.projectAccess!.reviewerId);
        }
        return task.taskKind === 'screening'
          && await reviewerHasPaperAssignment(task.projectId, task.paperId, req.projectAccess!.reviewerId)
          && (task.status === 'COMPLETED' || await screeningTaskStageIsActive(task));
      }
      if (task.reviewerId) return false;
      if (task.taskKind === 'screening') {
        return projectCapabilities.includes('screening:leader')
          && task.agentCapability === 'screening:leader'
          && (task.status === 'COMPLETED' || await screeningTaskStageIsActive(task));
      }
      return projectCapabilities.includes('extraction:leader') && task.agentCapability === 'extraction:leader';
    },
  );
  const enrichedPage = await hydrateTaskPage(req.projectAccess!.projectId, page.items);
  send(res, { ...page, ...enrichedPage });
}));

externalAgentRoutes.get('/extraction/consensus-tasks', wrap(async (req: AgentRequest, res) => {
  if (req.projectAccess!.reviewerId || !req.projectAccess!.agentCapabilities?.includes('extraction:leader')) {
    throw new ForbiddenError('Consensus task discovery requires a leader-scoped agent token', 'LEADER_CAPABILITY_REQUIRED');
  }
  const readiness = await ensureLeaderExtractionTasks(req.agent!, req.projectAccess!);
  const page = await listTasks(
    req.agent!.id,
    req.query,
    req.projectAccess!.projectId,
    undefined,
    async task => !task.reviewerId
      && task.taskKind === 'extraction'
      && task.agentCapability === 'extraction:leader',
  );
  const enrichedPage = await hydrateTaskPage(req.projectAccess!.projectId, page.items);
  send(res, { ...page, ...enrichedPage, capability: 'extraction:leader', readiness });
}));

externalAgentRoutes.get('/tasks/:taskId', wrap(async (req: AgentRequest, res) => {
  const task = await getScopedTask(req, req.params.taskId);
  if (task.taskKind !== 'screening') throw new ConflictError('Extraction tasks must use the extraction workflow', 'EXTRACTION_TASK_REQUIRED');
  const projectRef = db.collection('projects').doc(task.projectId);
  const [project, protocol, paperSnapshot] = await Promise.all([
    projectRef.get(), projectRef.collection('protocol').doc('main').get(), papersForProject(projectRef).doc(task.paperId).get(),
  ]);
  if (!project.exists || !paperSnapshot.exists) throw new NotFoundError('Assigned paper is unavailable');
  let paper: Paper;
  try {
    paper = await hydratePaper(paperSnapshot.data() as Paper);
  } catch {
    throw new AppError('Could not load assigned paper metadata', 502, 'PAPER_METADATA_UNAVAILABLE');
  }
  const projectData = project.data() || {};
  const protocolData = protocol.data() || {};
  send(res, {
    task: {
      ...task,
      stage: effectiveScreeningStage(task),
      reviewPolicy: screeningReviewPolicy(task),
      ...(effectiveScreeningStage(task) === 'FULL_TEXT'
        ? { markdownPath: `/api/agent/v1/tasks/${task.id}/markdown` }
        : {}),
    },
    project: {
      id: task.projectId,
      name: projectData.name || projectData.title || '',
      researchQuestions: task.protocolSnapshot?.researchQuestions || protocolData.researchQuestions || projectData.researchQuestions || [],
      inclusionCriteria: task.protocolSnapshot?.inclusionCriteria || protocolData.inclusionCriteria || projectData.inclusionCriteria || [],
      exclusionCriteria: task.protocolSnapshot?.exclusionCriteria || protocolData.exclusionCriteria || projectData.exclusionCriteria || [],
    },
    paper: {
      id: task.paperId, title: paper.title, abstract: paper.abstract || '', authors: paper.authors || [],
      keywords: normalizePaperKeywords(paper.keywords),
      doi: paper.doi || null, year: paper.year || null, journal: paper.journal || '',
      fullTextStatus: paperFullTextStatus(paper),
    },
  });
}));

externalAgentRoutes.get('/tasks/:taskId/markdown', wrap(async (req: AgentRequest, res) => {
  const task = await getScopedTask(req, req.params.taskId);
  if (task.taskKind !== 'screening') throw new ConflictError('Extraction tasks must use the extraction workflow', 'EXTRACTION_TASK_REQUIRED');
  if (effectiveScreeningStage(task) === 'TITLE_ABSTRACT') {
    throw new ConflictError('Full-text is available only for FULL_TEXT review tasks', 'FULLTEXT_STAGE_REQUIRED');
  }
  const snapshot = await papersForProject(db.collection('projects').doc(task.projectId)).doc(task.paperId).get();
  if (!snapshot.exists) throw new NotFoundError('Assigned paper is unavailable');
  const paper = snapshot.data() as Paper;
  if (!paper.pdf?.storagePath) throw new NotFoundError('The paper has no PDF');
  if (paper.pdf.processingStatus === 'PENDING' || paper.pdf.processingStatus === 'PROCESSING') {
    res.set('Retry-After', '10');
    return send(res, { status: paper.pdf.processingStatus, message: 'Full-text extraction is still running' }, 202);
  }
  const metadataPublicId = paper.metadataFile?.publicId;
  if (!hasCompletedFullText(paper, task.projectId) || !metadataPublicId) {
    throw new ConflictError('Full-text Markdown is unavailable', 'FULLTEXT_UNAVAILABLE');
  }
  const legacyPrefix = projectPapersPrefix(task.projectId);
  if (!metadataPublicId.startsWith(legacyPrefix) && !isWorkRepositoryPublicId(paper.workId, metadataPublicId)) {
    throw new ConflictError('Invalid paper asset', 'FULLTEXT_UNAVAILABLE');
  }
  const url = paperArtifactDeliveryUrl({
    publicId: metadataPublicId,
    deliveryType: paper.metadataFile?.deliveryType || 'upload',
    fileName: paper.metadataFile?.fileName || 'fulltext.md',
  });
  let response;
  try {
    response = await axios.get<string>(url, { responseType: 'text', timeout: 20000, maxContentLength: 20 * 1024 * 1024 });
  } catch {
    throw new AppError('Could not load full-text Markdown', 502, 'FULLTEXT_FETCH_FAILED');
  }
  res.type('text/markdown; charset=utf-8').send(response.data);
}));

externalAgentRoutes.post('/tasks/:taskId/result', wrap(async (req: AgentRequest, res) => {
  const input = parse(submitResultSchema, req.body);
  const task = await getScopedTask(req, req.params.taskId);
  if (task.taskKind !== 'screening') throw new ConflictError('Extraction tasks must use the extraction workflow', 'EXTRACTION_TASK_REQUIRED');
  const result = {
    ...input,
    decision: normalizeScreeningRecommendation(task, input.decision),
    kind: 'ADVISORY_RECOMMENDATION' as const,
    stage: effectiveScreeningStage(task),
    consensusEligible: false as const,
  };
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 30000) throw new BadRequestError('Result is too large');
  const ref = taskRef(req.agent!.id, req.params.taskId);
  const paperRef = papersForProject(db.collection('projects').doc(task.projectId)).doc(task.paperId);
  await db.runTransaction(async transaction => {
    const [snapshot, paperSnapshot] = await Promise.all([
      transaction.get(ref),
      transaction.get(paperRef),
    ]);
    if (!snapshot.exists) throw new NotFoundError('Task not found');
    if ((snapshot.data() as AgentTask).status === 'COMPLETED') throw new ConflictError('Task has already been completed');
    if (!paperSnapshot.exists || !paperIsAtScreeningStage(paperSnapshot.data() as Paper, effectiveScreeningStage(task))) {
      throw new ConflictError('The paper has moved on from this screening stage', 'TASK_STAGE_INACTIVE');
    }
    if (effectiveScreeningStage(task) === 'FULL_TEXT') {
      const paperData = paperSnapshot.data() as Paper;
      const processingStatus = paperData.pdf?.processingStatus;
      if (processingStatus === 'PENDING' || processingStatus === 'PROCESSING') {
        throw new ConflictError('Full-text extraction is still running; wait for the source to finish', 'FULLTEXT_PROCESSING');
      }
      if (paperData.pdf?.fullText?.status === 'PARTIAL' && processingStatus !== 'FAILED') {
        throw new ConflictError('The full-text source is PARTIAL; wait for a COMPLETED source revision', 'FULLTEXT_UNAVAILABLE');
      }
      if (!hasCompletedFullText(paperData, task.projectId) && result.decision !== 'UNCERTAIN') {
        throw new ConflictError('Only UNCERTAIN can be submitted while completed full text is unavailable', 'FULLTEXT_UNAVAILABLE');
      }
    }
    transaction.update(ref, { result, status: 'COMPLETED', completedAt: new Date().toISOString() });
  });
  send(res, {
    ...(await getTask(req.agent!.id, req.params.taskId)),
    stage: effectiveScreeningStage(task),
    reviewPolicy: screeningReviewPolicy(task),
  });
}));
