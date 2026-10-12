import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import axios from 'axios';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../../config/firebase.js';
import { cloudinary } from '../../config/cloudinary.js';
import { env } from '../../config/env.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { AppError, BadRequestError, ConflictError, NotFoundError, UnauthorizedError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { hydratePaper } from '../papers/paper-assets.js';
import type { Paper } from '../papers/papers.types.js';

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

type ProjectAccess = {
  id: string;
  agentId: string;
  projectId: string;
  projectName: string;
  isActive: boolean;
  tokenHash: string;
  tokenCiphertext: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
};

type AgentTask = {
  id: string;
  agentId: string;
  projectId: string;
  paperId: string;
  paperTitle?: string;
  projectName?: string;
  instructions: string;
  status: 'ASSIGNED' | 'COMPLETED';
  createdAt: string;
  createdBy: string;
  completedAt?: string;
  result?: { decision: string; reasoning: string; data?: Record<string, unknown> };
};

type AgentRequest = Request & { agent?: Agent; projectAccess?: ProjectAccess };

const agents = db.collection('agents');
const createAgentSchema = z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(1000).default('') }).strict();
const updateAgentSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().trim().max(1000).optional(), isActive: z.boolean().optional() }).strict().refine(value => Object.keys(value).length > 0);
const connectAgentSchema = z.object({ agentId: z.string().trim().min(1).max(160).refine(value => !value.includes('/')) }).strict();
const updateAccessSchema = z.object({ isActive: z.boolean() }).strict();
const createTaskSchema = z.object({ paperId: z.string().trim().min(1).max(160), instructions: z.string().trim().max(5000).default('') }).strict();
const submitResultSchema = z.object({
  decision: z.string().trim().min(1).max(100),
  reasoning: z.string().trim().min(1).max(16000),
  data: z.record(z.unknown()).optional(),
}).strict();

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
  createdAt: access.createdAt,
  updatedAt: access.updatedAt,
  createdBy: access.createdBy,
});
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const accessIdForProject = (projectId: string) => hash(projectId);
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
const taskRef = (agentId: string, taskId: string) => agentRef(agentId).collection('tasks').doc(taskId);

async function listTasks(agentId: string, query: Request['query'], projectId?: string) {
  const limitValue = Number(query.limit || 50);
  if (!Number.isInteger(limitValue) || limitValue < 1 || limitValue > 100) throw new BadRequestError('limit must be between 1 and 100');
  const tasks = agentRef(agentId).collection('tasks');
  // An equality-only project query uses the automatic single-field index.
  let itemsQuery = (projectId ? tasks.where('projectId', '==', projectId) : tasks.orderBy('createdAt', 'desc')).limit(limitValue + 1);
  if (query.cursor) {
    if (typeof query.cursor !== 'string') throw new BadRequestError('Invalid cursor');
    const cursor = await taskRef(agentId, query.cursor).get();
    if (!cursor.exists || (projectId && cursor.data()?.projectId !== projectId)) throw new BadRequestError('Invalid cursor');
    itemsQuery = itemsQuery.startAfter(cursor);
  }
  const snapshot = await itemsQuery.get();
  const hasMore = snapshot.docs.length > limitValue;
  const docs = snapshot.docs.slice(0, limitValue);
  return { items: docs.map(doc => doc.data() as AgentTask), nextCursor: hasMore ? docs.at(-1)?.id : null, hasMore };
}

async function hydrateTaskPage(projectId: string, tasks: AgentTask[]) {
  const projectRef = db.collection('projects').doc(projectId);
  const protocolRef = projectRef.collection('protocol').doc('main');
  const paperRefs = tasks.map(task => projectRef.collection('papers').doc(task.paperId));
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
        markdownPath: `/api/agent/v1/tasks/${task.id}/markdown`,
        paper: {
          id: task.paperId,
          title: paper?.title || task.paperTitle || '',
          abstract: paper?.abstract || '',
          authors: paper?.authors || [],
          doi: paper?.doi || null,
          year: paper?.year || null,
          journal: paper?.journal || '',
          source: paper?.source || '',
          fullTextStatus: paper?.pdf?.fullText?.status || paper?.pdf?.processingStatus || 'UNAVAILABLE',
        },
      };
    }),
  };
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

async function getTask(agentId: string, taskId: string): Promise<AgentTask> {
  const snapshot = await taskRef(agentId, taskId).get();
  if (!snapshot.exists) throw new NotFoundError('Task not found');
  return snapshot.data() as AgentTask;
}

async function getScopedTask(req: AgentRequest, taskId: string): Promise<AgentTask> {
  const task = await getTask(req.agent!.id, taskId);
  if (task.projectId !== req.projectAccess!.projectId) throw new NotFoundError('Task not found');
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
      || accessIdForProject(access.projectId) !== access.id
      || expected.length !== candidate.length || !timingSafeEqual(expected, candidate)) {
      throw new UnauthorizedError('Invalid or inactive agent token');
    }
    req.agent = agent;
    req.projectAccess = access;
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

export const projectAgentRoutes = Router({ mergeParams: true });
projectAgentRoutes.use(requireAuth, requireProjectRole('OWNER'));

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
    const snapshot = await agentRef(agent.id).collection('tasks')
      .where('paperId', 'in', paperIds).limit(100).get();
    return snapshot.docs
      .map(taskDoc => taskDoc.data() as AgentTask)
      .filter(task => task.projectId === req.params.projectId)
      .map(task => ({ ...task, agentName: agent.name }));
  }));
  send(res, groupedTasks.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
}));

projectAgentRoutes.post('/', wrap(async (req: AuthenticatedRequest, res) => {
  const { agentId } = parse(connectAgentSchema, req.body);
  const agent = await getAgent(agentId);
  if (!agent.isActive) throw new ConflictError('This agent is disabled in the system catalog');
  const projectId = req.params.projectId;
  const project = await db.collection('projects').doc(projectId).get();
  if (!project.exists) throw new NotFoundError('Project not found');
  const ref = projectAccessRef(agentId, projectId);
  if ((await ref.get()).exists) throw new ConflictError('Agent is already connected to this project');
  const accessToken = issueToken(agentId, ref.id);
  const now = new Date().toISOString();
  const access: ProjectAccess = {
    id: ref.id, agentId, projectId,
    projectName: project.data()?.name || project.data()?.title || projectId,
    isActive: true, tokenHash: hash(accessToken), tokenCiphertext: encryptToken(`${agentId}:${ref.id}`, accessToken),
    createdAt: now, updatedAt: now, createdBy: req.user!.uid,
  };
  try {
    await ref.create(access);
  } catch (error) {
    if ((error as { code?: number }).code === 6) throw new ConflictError('Agent is already connected to this project');
    throw error;
  }
  resSetNoStore(res);
  send(res, { access: publicAccess(access), accessToken }, 201);
}));

projectAgentRoutes.get('/:agentId/token', wrap(async (req, res) => {
  resSetNoStore(res);
  const access = await getProjectAccess(req.params.agentId, req.params.projectId);
  send(res, { accessToken: decryptToken(access) });
}));

projectAgentRoutes.post('/:agentId/rotate-token', wrap(async (req, res) => {
  const access = await getProjectAccess(req.params.agentId, req.params.projectId);
  const accessToken = issueToken(access.agentId, access.id);
  await projectAccessRef(access.agentId, access.projectId).update({
    tokenHash: hash(accessToken),
    tokenCiphertext: encryptToken(`${access.agentId}:${access.id}`, accessToken),
    updatedAt: new Date().toISOString(),
  });
  resSetNoStore(res);
  send(res, { access: publicAccess(await getProjectAccess(access.agentId, access.projectId)), accessToken });
}));

projectAgentRoutes.patch('/:agentId', wrap(async (req, res) => {
  const changes = parse(updateAccessSchema, req.body);
  const access = await getProjectAccess(req.params.agentId, req.params.projectId);
  await projectAccessRef(access.agentId, access.projectId).update({ ...changes, updatedAt: new Date().toISOString() });
  send(res, publicAccess(await getProjectAccess(access.agentId, access.projectId)));
}));

projectAgentRoutes.get('/:agentId/tasks', wrap(async (req, res) => {
  await getAgent(req.params.agentId);
  await getProjectAccess(req.params.agentId, req.params.projectId);
  send(res, await listTasks(req.params.agentId, req.query, req.params.projectId));
}));

projectAgentRoutes.post('/:agentId/tasks', wrap(async (req: AuthenticatedRequest, res) => {
  const input = parse(createTaskSchema, req.body);
  const projectId = req.params.projectId;
  await getAgent(req.params.agentId);
  const access = await getProjectAccess(req.params.agentId, projectId);
  if (!access.isActive) throw new ConflictError('Agent access is disabled for this project');
  const projectRef = db.collection('projects').doc(projectId);
  const [project, paper] = await Promise.all([projectRef.get(), projectRef.collection('papers').doc(input.paperId).get()]);
  if (!project.exists || !paper.exists) throw new NotFoundError('Project or paper not found');
  const ref = agentRef(req.params.agentId).collection('tasks').doc();
  const task: AgentTask = {
    id: ref.id, agentId: req.params.agentId, projectId, paperId: input.paperId,
    projectName: project.data()?.name || project.data()?.title || projectId,
    paperTitle: paper.data()?.title || paper.data()?.pdfFileName || input.paperId,
    instructions: input.instructions || '', status: 'ASSIGNED', createdAt: new Date().toISOString(), createdBy: req.user!.uid,
  };
  await ref.create(task);
  send(res, task, 201);
}));

projectAgentRoutes.delete('/:agentId/tasks/:taskId', wrap(async (req, res) => {
  const task = await getTask(req.params.agentId, req.params.taskId);
  if (task.projectId !== req.params.projectId) throw new NotFoundError('Task not found');
  await taskRef(req.params.agentId, req.params.taskId).delete();
  res.status(204).end();
}));

export const externalAgentRoutes = Router();
externalAgentRoutes.use(requireAgentToken);

externalAgentRoutes.get('/tasks', wrap(async (req: AgentRequest, res) => {
  const page = await listTasks(req.agent!.id, req.query, req.projectAccess!.projectId);
  const enrichedPage = await hydrateTaskPage(req.projectAccess!.projectId, page.items);
  send(res, { ...page, ...enrichedPage });
}));

externalAgentRoutes.get('/tasks/:taskId', wrap(async (req: AgentRequest, res) => {
  const task = await getScopedTask(req, req.params.taskId);
  const projectRef = db.collection('projects').doc(task.projectId);
  const [project, protocol, paperSnapshot] = await Promise.all([
    projectRef.get(), projectRef.collection('protocol').doc('main').get(), projectRef.collection('papers').doc(task.paperId).get(),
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
    task: { ...task, markdownPath: `/api/agent/v1/tasks/${task.id}/markdown` },
    project: {
      id: task.projectId,
      name: projectData.name || projectData.title || '',
      researchQuestions: protocolData.researchQuestions || projectData.researchQuestions || [],
      inclusionCriteria: protocolData.inclusionCriteria || projectData.inclusionCriteria || [],
      exclusionCriteria: protocolData.exclusionCriteria || projectData.exclusionCriteria || [],
    },
    paper: {
      id: task.paperId, title: paper.title, abstract: paper.abstract || '', authors: paper.authors || [],
      doi: paper.doi || null, year: paper.year || null, journal: paper.journal || '',
      fullTextStatus: paper.pdf?.fullText?.status || paper.pdf?.processingStatus || 'UNAVAILABLE',
    },
  });
}));

externalAgentRoutes.get('/tasks/:taskId/markdown', wrap(async (req: AgentRequest, res) => {
  const task = await getScopedTask(req, req.params.taskId);
  const snapshot = await db.collection('projects').doc(task.projectId).collection('papers').doc(task.paperId).get();
  if (!snapshot.exists) throw new NotFoundError('Assigned paper is unavailable');
  const paper = snapshot.data() as Paper;
  if (!paper.pdf?.storagePath) throw new NotFoundError('The paper has no PDF');
  if (paper.pdf.processingStatus === 'PENDING' || paper.pdf.processingStatus === 'PROCESSING') {
    res.set('Retry-After', '10');
    return send(res, { status: paper.pdf.processingStatus, message: 'Full-text extraction is still running' }, 202);
  }
  if (paper.pdf.processingStatus !== 'COMPLETED' || !paper.pdf.fullText || !paper.metadataFile?.publicId) {
    throw new ConflictError('Full-text Markdown is unavailable', 'FULLTEXT_UNAVAILABLE');
  }
  const prefix = `slr-system/projects/${task.projectId}/papers/`;
  if (!paper.metadataFile.publicId.startsWith(prefix)) throw new ConflictError('Invalid paper asset', 'FULLTEXT_UNAVAILABLE');
  const url = cloudinary.url(paper.metadataFile.publicId, { resource_type: 'raw', secure: true });
  let response;
  try {
    response = await axios.get<string>(url, { responseType: 'text', timeout: 20000, maxContentLength: 20 * 1024 * 1024 });
  } catch {
    throw new AppError('Could not load full-text Markdown', 502, 'FULLTEXT_FETCH_FAILED');
  }
  res.type('text/markdown; charset=utf-8').send(response.data);
}));

externalAgentRoutes.post('/tasks/:taskId/result', wrap(async (req: AgentRequest, res) => {
  const result = parse(submitResultSchema, req.body);
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 30000) throw new BadRequestError('Result is too large');
  await getScopedTask(req, req.params.taskId);
  const ref = taskRef(req.agent!.id, req.params.taskId);
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new NotFoundError('Task not found');
    if ((snapshot.data() as AgentTask).status === 'COMPLETED') throw new ConflictError('Task has already been completed');
    transaction.update(ref, { result, status: 'COMPLETED', completedAt: new Date().toISOString() });
  });
  send(res, await getTask(req.agent!.id, req.params.taskId));
}));
