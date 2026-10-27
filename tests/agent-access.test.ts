import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import axios from 'axios';

const state = vi.hoisted(() => ({ records: new Map<string, Record<string, any>>(), sequence: 0, encryptionKey: '' }));

vi.mock('../src/config/env.js', () => ({ env: { NODE_ENV: 'test', CLOUDINARY_PAPER_ROOT: 'slr-system/projects', get AGENT_TOKEN_ENCRYPTION_KEY() { return state.encryptionKey; } } }));

vi.mock('../src/config/firebase.js', () => {
  const doc = (path: string) => ({
    id: path.split('/').at(-1),
    get: async () => ({ id: path.split('/').at(-1), exists: state.records.has(path), data: () => state.records.get(path) }),
    create: async (value: Record<string, any>) => { state.records.set(path, value); },
    set: async (value: Record<string, any>) => { state.records.set(path, value); },
    update: async (value: Record<string, any>) => { state.records.set(path, { ...state.records.get(path), ...value }); },
    delete: async () => { state.records.delete(path); },
    collection: (name: string) => collection(`${path}/${name}`),
  });
  const collection = (path: string) => {
    const query = (filters: Array<{ field: string; operator: string; value: unknown }> = [], count?: number, afterId?: string, sortByCreatedAt = false): any => ({
      doc: (id?: string) => doc(`${path}/${id || String(++state.sequence).padStart(20, '0')}`),
      where: (field: string, operator: string, value: unknown) => query([...filters, { field, operator, value }], count, afterId, sortByCreatedAt),
      orderBy: () => query(filters, count, afterId, true),
      limit: (value: number) => query(filters, value, afterId, sortByCreatedAt),
      startAfter: (cursor: { id: string }) => query(filters, count, cursor.id, sortByCreatedAt),
      get: async () => {
        let docs = [...state.records.entries()]
          .filter(([key, value]) => key.startsWith(`${path}/`) && key.split('/').length === path.split('/').length + 1 && filters.every(({ field, operator, value: expected }) => operator === 'in' ? (expected as unknown[]).includes(value[field]) : value[field] === expected))
          .map(([key, value]) => ({ id: key.split('/').at(-1)!, data: () => value }));
        docs = sortByCreatedAt ? docs.sort((a, b) => String(b.data().createdAt).localeCompare(String(a.data().createdAt))) : docs.sort((a, b) => a.id.localeCompare(b.id));
        if (afterId) docs = docs.slice(docs.findIndex(item => item.id === afterId) + 1);
        return { docs: count ? docs.slice(0, count) : docs };
      },
    });
    return query();
  };
  const writeBatch = () => {
    const writes: Array<() => Promise<void>> = [];
    return {
      update: (reference: any, value: any) => { writes.push(() => reference.update(value)); },
      set: (reference: any, value: any) => { writes.push(() => reference.set(value)); },
      commit: async () => { await Promise.all(writes.map(write => write())); },
    };
  };
  return { db: {
    collection,
    getAll: async (...references: any[]) => Promise.all(references.map(reference => reference.get())),
    batch: writeBatch,
    runTransaction: async (operation: (transaction: any) => Promise<unknown>) => {
      const writes: Array<() => Promise<void>> = [];
      const result = await operation({
        get: (reference: any) => reference.get(),
        update: (reference: any, value: any) => { writes.push(() => reference.update(value)); },
        set: (reference: any, value: any) => { writes.push(() => reference.set(value)); },
      });
      await Promise.all(writes.map(write => write()));
      return result;
    },
  } };
});

vi.mock('../src/middleware/auth.middleware.js', () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.user = { uid: req.headers['x-test-uid'] || 'admin-1', roles: req.headers['x-test-role'] === 'REVIEWER' ? ['REVIEWER'] : ['ADMIN'] }; next(); },
}));
vi.mock('../src/modules/papers/paper-assets.js', () => ({
  hydratePaper: async (paper: unknown) => paper,
  paperArtifactDeliveryUrl: ({ publicId }: { publicId: string }) => 'https://cloudinary.test/raw/authenticated/' + publicId,
}));
vi.mock('../src/config/cloudinary.js', () => ({ cloudinary: { url: (id: string) => `https://res.cloudinary.com/test/raw/upload/${id}` } }));

import { adminAgentRoutes, externalAgentRoutes, projectAgentRoutes, reviewerAgentRoutes } from '../src/modules/agent-access/agent-access.routes.js';
import agentExtractionRoutes from '../src/modules/data-extraction/agent-extraction.routes.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

const app = express();
app.use(express.json());
app.use('/api/admin/agents', adminAgentRoutes);
app.use('/api/agent/v1', externalAgentRoutes);
app.use('/api/agent/v1/extraction', agentExtractionRoutes);
app.use('/api/projects/:projectId/agents', projectAgentRoutes);
app.use('/api/projects/:projectId/ai-review', reviewerAgentRoutes);
app.use(errorHandler);

const createAgent = async () => (await request(app).post('/api/admin/agents').send({ name: 'Review agent' })).body.data.id as string;
const reviewer = {
  get: (path: string, uid = 'reviewer-1') => request(app).get(path).set('x-test-role', 'REVIEWER').set('x-test-uid', uid),
  post: (path: string, uid = 'reviewer-1') => request(app).post(path).set('x-test-role', 'REVIEWER').set('x-test-uid', uid),
  patch: (path: string, uid = 'reviewer-1') => request(app).patch(path).set('x-test-role', 'REVIEWER').set('x-test-uid', uid),
  delete: (path: string, uid = 'reviewer-1') => request(app).delete(path).set('x-test-role', 'REVIEWER').set('x-test-uid', uid),
};
const connect = (agentId: string, projectId: string, uid = 'reviewer-1') => {
  state.records.set(`projects/${projectId}`, { name: projectId });
  state.records.set(`projects/${projectId}/members/${uid}`, { role: 'REVIEWER' });
  return reviewer.post(`/api/projects/${projectId}/ai-review/agents`, uid).send({ agentId });
};
const assignPaper = (projectId: string, paperId: string, uid = 'reviewer-1', paper: Record<string, unknown> = { id: paperId, title: paperId, abstract: 'Paper abstract', status: 'IMPORTED' }) => {
  state.records.set(`projects/${projectId}`, { name: projectId });
  state.records.set(`projects/${projectId}/members/${uid}`, { role: 'REVIEWER' });
  state.records.set(`projects/${projectId}/reviewProcessPapers/${paperId}`, { reviewerIds: [uid] });
  state.records.set(`projects/${projectId}/papers/${paperId}`, paper);
};
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('reviewer-scoped AI agent access', () => {
  beforeEach(() => { state.records.clear(); state.sequence = 0; state.encryptionKey = Buffer.alloc(32, 7).toString('base64url'); });

  it('limits catalog management to admins and task assignment to reviewer workspaces', async () => {
    expect((await reviewer.post('/api/admin/agents').send({ name: 'Unauthorized' })).status).toBe(403);
    const agentId = await createAgent();
    const connected = await connect(agentId, 'project-1');
    expect(connected.status).toBe(201);
    expect((await request(app).post(`/api/projects/project-1/agents/${agentId}/tasks`).send({ paperId: 'paper-1' })).status).toBe(403);
    expect((await request(app).post('/api/projects/project-1/agents').send({ agentId })).status).toBe(403);
  });

  it('lets a project owner connect agents for project-scoped advisory screening', async () => {
    const agentId = await createAgent();
    state.records.set('projects/project-1', { name: 'Project One' });
    state.records.set('projects/project-1/protocol/main', {
      inclusionCriteria: [{ id: 'ic1', text: 'Relevant study' }],
      exclusionCriteria: [],
    });
    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Example paper', abstract: 'Example abstract', status: 'IMPORTED',
      keywords: ['screening'],
    });

    const connected = await request(app)
      .post(`/api/projects/project-1/agents/${agentId}/screening-access`);
    expect(connected.status).toBe(201);
    expect(connected.body.data.access.agentCapabilities).toContain('screening:leader');
    const token = connected.body.data.accessToken as string;

    const catalog = await request(app).get('/api/projects/project-1/agents');
    expect(catalog.body.data.find((entry: any) => entry.agent.id === agentId).access.agentCapabilities)
      .toContain('screening:leader');

    const taskResponse = await request(app)
      .post(`/api/projects/project-1/agents/${agentId}/screening-tasks`)
      .send({ paperId: 'paper-1', stage: 'TITLE_ABSTRACT' });
    expect(taskResponse.status).toBe(201);
    expect(taskResponse.body.data).toMatchObject({
      taskKind: 'screening',
      agentCapability: 'screening:leader',
      stage: 'TITLE_ABSTRACT',
      paperId: 'paper-1',
    });
    expect(taskResponse.body.data.reviewerId).toBeUndefined();

    const agentTasks = await request(app).get('/api/agent/v1/tasks?stage=TITLE_ABSTRACT').set(bearer(token));
    expect(agentTasks.status).toBe(200);
    expect(agentTasks.body.data.items).toHaveLength(1);
    expect(agentTasks.body.data.items[0].id).toBe(taskResponse.body.data.id);

    const taskDetails = await request(app)
      .get(`/api/agent/v1/tasks/${taskResponse.body.data.id}`)
      .set(bearer(token));
    expect(taskDetails.status).toBe(200);
    expect(taskDetails.body.data.paper.keywords).toEqual(['screening']);

    const ownerTaskList = await request(app)
      .get('/api/projects/project-1/agents/tasks?paperIds=paper-1');
    expect(ownerTaskList.status).toBe(200);
    expect(ownerTaskList.body.data).toHaveLength(1);
    expect(ownerTaskList.body.data[0]).toMatchObject({
      agentId,
      paperId: 'paper-1',
      stage: 'TITLE_ABSTRACT',
      taskKind: 'screening',
    });
  });

  it('reuses one reviewer/project token, isolates other scopes, and invalidates rotated or switched tokens', async () => {
    const agentId = await createAgent();
    const replacementAgentId = await createAgent();
    const first = await connect(agentId, 'project-1');
    const firstToken = first.body.data.accessToken as string;
    const stored = state.records.get(`agents/${agentId}/projectAccess/${first.body.data.access.id}`)!;
    expect(first.status).toBe(201);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(stored)).not.toContain(firstToken);
    expect(stored.tokenHash).toBe(createHash('sha256').update(firstToken).digest('hex'));

    const repeated = await connect(agentId, 'project-1');
    expect(repeated.status).toBe(200);
    expect(repeated.body.data.accessToken).toBe(firstToken);
    const otherProject = await connect(agentId, 'project-2');
    const otherProjectToken = otherProject.body.data.accessToken as string;
    expect(otherProjectToken).not.toBe(firstToken);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(otherProjectToken))).status).toBe(200);

    const otherReviewer = await connect(agentId, 'project-1', 'reviewer-2');
    const otherReviewerToken = otherReviewer.body.data.accessToken as string;
    expect(otherReviewerToken).not.toBe(firstToken);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(otherReviewerToken))).status).toBe(200);

    const switched = await connect(replacementAgentId, 'project-1');
    const currentToken = switched.body.data.accessToken as string;
    expect(switched.status).toBe(201);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(firstToken))).status).toBe(401);
    expect((await reviewer.get('/api/projects/project-1/ai-review/agents')).body.data.selectedAgentId).toBe(replacementAgentId);

    const base = `/api/projects/project-1/ai-review/agents/${replacementAgentId}`;
    const reveal = await reviewer.get(`${base}/token`);
    expect(reveal.status).toBe(200);
    expect(reveal.body.data.accessToken).toBe(currentToken);
    expect(reveal.headers['cache-control']).toBe('no-store');
    const rotated = await reviewer.post(`${base}/rotate-token`);
    expect(rotated.status).toBe(200);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(currentToken))).status).toBe(401);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(rotated.body.data.accessToken))).status).toBe(200);
    await reviewer.patch(base).send({ isActive: false });
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(rotated.body.data.accessToken))).status).toBe(401);
    await request(app).patch(`/api/admin/agents/${replacementAgentId}`).send({ isActive: false });
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(otherProjectToken))).status).toBe(200);
  });

  it('rejects legacy global tokens and prevents reviewers from assigning papers they do not own', async () => {
    const agentId = await createAgent();
    const legacy = `slra_${agentId}.${Buffer.alloc(32, 9).toString('base64url')}`;
    state.records.get(`agents/${agentId}`)!.tokenHash = createHash('sha256').update(legacy).digest('hex');
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(legacy))).status).toBe(401);

    const connected = await connect(agentId, 'project-1');
    const base = `/api/projects/project-1/ai-review/agents/${agentId}/tasks`;
    state.records.set('projects/project-1/papers/paper-1', { title: 'Paper 1' });
    expect((await reviewer.post(base).send({ paperId: 'paper-1' })).status).toBe(403);
    assignPaper('project-1', 'paper-1');
    const task = await reviewer.post(base).send({ paperId: 'paper-1', stage: 'TITLE_ABSTRACT' });
    expect(task.status).toBe(201);
    expect(task.body.data.instructions).toBe('');
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(connected.body.data.accessToken))).body.data.items[0]).not.toHaveProperty('markdownPath');

    state.records.set(`agents/${agentId}/tasks/legacy-task`, {
      id: 'legacy-task', agentId, projectId: 'project-1', paperId: 'paper-1', reviewerId: 'reviewer-1',
      stage: 'TITLE_ABSTRACT', instructions: '', status: 'ASSIGNED', createdAt: '2026-10-13T00:00:00.000Z', createdBy: 'reviewer-1',
    });
    const migration = await request(app).post(`/api/admin/agents/${agentId}/migrate-task-kinds`);
    expect(migration.status).toBe(200);
    expect(migration.body.data.migrated).toBe(1);
    const migrated = await request(app).get('/api/agent/v1/tasks').set(bearer(connected.body.data.accessToken));
    expect(migrated.status).toBe(200);
    expect(migrated.body.data.items.find((item: any) => item.id === 'legacy-task').taskKind).toBe('screening');
    expect(state.records.get(`agents/${agentId}/tasks/legacy-task`)?.taskKind).toBe('screening');
  });

  it('keeps tasks and results isolated by reviewer and project', async () => {
    const agentId = await createAgent();
    const firstAccess = await connect(agentId, 'project-1');
    const secondAccess = await connect(agentId, 'project-1', 'reviewer-2');
    const otherProjectAccess = await connect(agentId, 'project-2');
    assignPaper('project-1', 'paper-1', 'reviewer-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Paper abstract', keywords: [' Federated learning ', 'asynchronous FL'], status: 'SCREENING_FULL_TEXT',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'COMPLETED', fullText: { status: 'COMPLETED' } },
      metadataFile: { publicId: 'slr-system/projects/project-1/papers/paper-1.md' },
    });
    assignPaper('project-1', 'paper-2', 'reviewer-2');
    assignPaper('project-2', 'paper-3');
    assignPaper('project-1', 'paper-4', 'reviewer-1', {
      id: 'paper-4', title: 'Paper 4', abstract: 'Abstract', keywords: ' edge learning ; review agents, ', status: 'IMPORTED',
    });

    const task1 = await reviewer.post(`/api/projects/project-1/ai-review/agents/${agentId}/tasks`).send({ paperId: 'paper-1', stage: 'FULL_TEXT' });
    const task2 = await reviewer.post(`/api/projects/project-1/ai-review/agents/${agentId}/tasks`, 'reviewer-2').send({ paperId: 'paper-2' });
    const task3 = await reviewer.post(`/api/projects/project-2/ai-review/agents/${agentId}/tasks`).send({ paperId: 'paper-3' });
    const task4 = await reviewer.post(`/api/projects/project-1/ai-review/agents/${agentId}/tasks`).send({ paperId: 'paper-4', stage: 'TITLE_ABSTRACT' });
    expect([task1.status, task2.status, task3.status]).toEqual([201, 201, 201]);
    expect(task4.status).toBe(201);
    expect((await request(app).get(`/api/agent/v1/extraction/tasks/${task1.body.data.id}/context`).set(bearer(firstAccess.body.data.accessToken))).status).toBe(409);

    const reviewer1Tasks = await request(app).get('/api/agent/v1/tasks').set(bearer(firstAccess.body.data.accessToken));
    expect(reviewer1Tasks.body.data.items.map((task: any) => task.paperId)).toEqual(['paper-1', 'paper-4']);
    expect(reviewer1Tasks.body.data.items[0].reviewPolicy).toMatchObject({
      stage: 'FULL_TEXT',
      allowedRecommendations: ['INCLUDE', 'EXCLUDE', 'UNCERTAIN'],
    });
    expect(reviewer1Tasks.body.data.items[0].reviewPolicy.scope).toContain('completed full-text Markdown');
    expect(reviewer1Tasks.body.data.items[1].reviewPolicy).toMatchObject({
      stage: 'TITLE_ABSTRACT',
      allowedRecommendations: ['ADVANCE_TO_FULL_TEXT', 'EXCLUDE', 'UNCERTAIN'],
    });
    expect(reviewer1Tasks.body.data.items[1].reviewPolicy.scope).toContain('paper.keywords');
    expect(reviewer1Tasks.body.data.items[1].reviewPolicy.scope).toContain('not_met');
    const titleAbstractMarkdown = await request(app).get(`/api/agent/v1/tasks/${task4.body.data.id}/markdown`)
      .set(bearer(firstAccess.body.data.accessToken));
    expect(titleAbstractMarkdown.status).toBe(409);
    expect(titleAbstractMarkdown.body.error.code).toBe('FULLTEXT_STAGE_REQUIRED');
    expect(reviewer1Tasks.body.data.items[0].paper.keywords).toEqual(['Federated learning', 'asynchronous FL']);
    expect(reviewer1Tasks.body.data.items[1].paper.keywords).toEqual(['edge learning', 'review agents']);
    const task1Detail = await request(app).get(`/api/agent/v1/tasks/${task1.body.data.id}`).set(bearer(firstAccess.body.data.accessToken));
    expect(task1Detail.body.data.paper.keywords).toEqual(['Federated learning', 'asynchronous FL']);
    const task4Detail = await request(app).get(`/api/agent/v1/tasks/${task4.body.data.id}`).set(bearer(firstAccess.body.data.accessToken));
    expect(task4Detail.body.data.paper.keywords).toEqual(['edge learning', 'review agents']);
    expect(reviewer1Tasks.body.data.items[0].markdownPath).toBe(`/api/agent/v1/tasks/${task1.body.data.id}/markdown`);
    expect((await request(app).get('/api/agent/v1/tasks').query({ stage: 'TITLE_ABSTRACT' }).set(bearer(firstAccess.body.data.accessToken))).body.data.items.map((task: any) => task.paperId)).toEqual(['paper-4']);
    expect((await request(app).get('/api/agent/v1/tasks').query({ stage: 'FULL_TEXT' }).set(bearer(firstAccess.body.data.accessToken))).body.data.items.map((task: any) => task.paperId)).toEqual(['paper-1']);
    expect((await request(app).get('/api/agent/v1/tasks').query({ stage: 'EXTRACTION' }).set(bearer(firstAccess.body.data.accessToken))).status).toBe(400);
    expect((await request(app).get(`/api/agent/v1/tasks/${task2.body.data.id}`).set(bearer(firstAccess.body.data.accessToken))).status).toBe(404);
    const reviewer2Tasks = await request(app).get('/api/agent/v1/tasks').set(bearer(secondAccess.body.data.accessToken));
    expect(reviewer2Tasks.body.data.items.map((task: any) => task.paperId)).toEqual(['paper-2']);
    expect(reviewer2Tasks.body.data.items[0].paper.keywords).toBeNull();
    const task2Detail = await request(app).get(`/api/agent/v1/tasks/${task2.body.data.id}`).set(bearer(secondAccess.body.data.accessToken));
    expect(task2Detail.body.data.paper.keywords).toBeNull();
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(otherProjectAccess.body.data.accessToken))).body.data.items.map((task: any) => task.paperId)).toEqual(['paper-3']);
    expect((await reviewer.get('/api/projects/project-1/ai-review/tasks').query({ paperIds: 'paper-1,paper-2' })).body.data.map((task: any) => task.paperId)).toEqual(['paper-1']);
    expect((await reviewer.get('/api/projects/project-1/ai-review/tasks', 'reviewer-2').query({ paperIds: 'paper-1,paper-2' })).body.data.map((task: any) => task.paperId)).toEqual(['paper-2']);

    const fullTextToken = bearer(firstAccess.body.data.accessToken);
    const fullTextExcludeTask = await reviewer.post(`/api/projects/project-1/ai-review/agents/${agentId}/tasks`)
      .send({ paperId: 'paper-1', stage: 'FULL_TEXT' });
    const fullTextUncertainTask = await reviewer.post(`/api/projects/project-1/ai-review/agents/${agentId}/tasks`)
      .send({ paperId: 'paper-1', stage: 'FULL_TEXT' });
    expect([fullTextExcludeTask.status, fullTextUncertainTask.status]).toEqual([201, 201]);
    const wrongRound2Decision = await request(app).post(`/api/agent/v1/tasks/${task1.body.data.id}/result`).set(fullTextToken)
      .send({ decision: 'ADVANCE_TO_FULL_TEXT', reasoning: 'Wrong round.' });
    expect(wrongRound2Decision.status).toBe(400);
    const completed = await request(app).post(`/api/agent/v1/tasks/${task1.body.data.id}/result`).set(fullTextToken).send({ decision: 'INCLUDE', reasoning: 'The study meets the protocol criteria.' });
    expect(completed.status).toBe(200);
    expect(completed.body.data.status).toBe('COMPLETED');
    expect(completed.body.data.result).toMatchObject({ decision: 'INCLUDE', kind: 'ADVISORY_RECOMMENDATION', stage: 'FULL_TEXT', consensusEligible: false });
    expect(state.records.get('projects/project-1/papers/paper-1')?.status).toBe('SCREENING_FULL_TEXT');
    expect([...state.records.keys()].some(key => key.includes('/screeningDecisions/'))).toBe(false);
    const fullTextExclude = await request(app).post(`/api/agent/v1/tasks/${fullTextExcludeTask.body.data.id}/result`).set(fullTextToken)
      .send({ decision: 'EXCLUDE', reasoning: 'The completed full text clearly establishes an exclusion criterion.' });
    const fullTextUncertain = await request(app).post(`/api/agent/v1/tasks/${fullTextUncertainTask.body.data.id}/result`).set(fullTextToken)
      .send({ decision: 'UNCERTAIN', reasoning: 'The completed full text leaves a criterion ambiguous.' });
    expect(fullTextExclude.body.data.result.decision).toBe('EXCLUDE');
    expect(fullTextUncertain.body.data.result.decision).toBe('UNCERTAIN');
    const titleAbstractToken = bearer(firstAccess.body.data.accessToken);
    const titleAbstractExcludeTask = await reviewer.post(`/api/projects/project-1/ai-review/agents/${agentId}/tasks`)
      .send({ paperId: 'paper-4', stage: 'TITLE_ABSTRACT' });
    const titleAbstractUncertainTask = await reviewer.post(`/api/projects/project-1/ai-review/agents/${agentId}/tasks`)
      .send({ paperId: 'paper-4', stage: 'TITLE_ABSTRACT' });
    expect([titleAbstractExcludeTask.status, titleAbstractUncertainTask.status]).toEqual([201, 201]);
    const ambiguousInclude = await request(app).post(`/api/agent/v1/tasks/${task4.body.data.id}/result`).set(titleAbstractToken)
      .send({ decision: 'INCLUDE', reasoning: 'This alias could be mistaken for final inclusion.' });
    expect(ambiguousInclude.status).toBe(400);
    const abstractRecommendation = await request(app).post(`/api/agent/v1/tasks/${task4.body.data.id}/result`).set(titleAbstractToken)
      .send({ decision: 'ADVANCE_TO_FULL_TEXT', reasoning: 'The title and abstract support a full-text assessment.' });
    expect(abstractRecommendation.body.data.result.decision).toBe('ADVANCE_TO_FULL_TEXT');
    expect(abstractRecommendation.body.data.result).toMatchObject({ stage: 'TITLE_ABSTRACT', consensusEligible: false });
    expect(state.records.get('projects/project-1/papers/paper-4')?.status).toBe('IMPORTED');
    const titleAbstractExclude = await request(app).post(`/api/agent/v1/tasks/${titleAbstractExcludeTask.body.data.id}/result`).set(titleAbstractToken)
      .send({ decision: 'EXCLUDE', reasoning: 'The supplied abstract clearly violates an exclusion criterion.' });
    const titleAbstractUncertain = await request(app).post(`/api/agent/v1/tasks/${titleAbstractUncertainTask.body.data.id}/result`).set(titleAbstractToken)
      .send({ decision: 'UNCERTAIN', reasoning: 'The available summary does not resolve the criterion.' });
    expect(titleAbstractExclude.body.data.result.decision).toBe('EXCLUDE');
    expect(titleAbstractUncertain.body.data.result.decision).toBe('UNCERTAIN');
    expect(state.records.get('projects/project-1/papers/paper-4')?.status).toBe('IMPORTED');
    expect((await request(app).post(`/api/agent/v1/tasks/${task4.body.data.id}/result`).set(bearer(firstAccess.body.data.accessToken)).send({ decision: 'ADVANCE_TO_FULL_TEXT', reasoning: 'Too late.' })).status).toBe(409);
    expect((await request(app).post(`/api/agent/v1/tasks/${task1.body.data.id}/result`).set(bearer(firstAccess.body.data.accessToken)).send({ decision: 'EXCLUDE', reasoning: 'Changed' })).status).toBe(409);
    expect((await reviewer.delete(`/api/projects/project-1/ai-review/agents/${agentId}/tasks/${task1.body.data.id}`)).status).toBe(409);
    expect((await reviewer.delete(`/api/projects/project-1/ai-review/agents/${agentId}/tasks/${task2.body.data.id}`, 'reviewer-2')).status).toBe(204);
  });

  it('requires an active eligible stage and hides pending tasks after the paper advances', async () => {
    const agentId = await createAgent();
    const connected = await connect(agentId, 'project-1');
    assignPaper('project-1', 'paper-1');
    const base = `/api/projects/project-1/ai-review/agents/${agentId}/tasks`;

    const tooEarly = await reviewer.post(base).send({ paperId: 'paper-1', stage: 'FULL_TEXT' });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.error.code).toBe('FULLTEXT_STAGE_NOT_READY');

    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Abstract', status: 'SCREENING_FULL_TEXT',
    });
    const missingPdf = await reviewer.post(base).send({ paperId: 'paper-1', stage: 'FULL_TEXT' });
    expect(missingPdf.status).toBe(409);
    expect(missingPdf.body.error.code).toBe('FULLTEXT_NOT_AVAILABLE');

    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Abstract', status: 'SCREENING_FULL_TEXT',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'COMPLETED', fullText: { status: 'PARTIAL' } },
      metadataFile: { publicId: 'slr-system/projects/project-1/papers/partial.md' },
    });
    const partialFullText = await reviewer.post(base).send({ paperId: 'paper-1', stage: 'FULL_TEXT' });
    expect(partialFullText.status).toBe(409);
    expect(partialFullText.body.error.code).toBe('FULLTEXT_UNAVAILABLE');

    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Abstract', status: 'SCREENING_FULL_TEXT',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'PENDING' },
    });
    const task = await reviewer.post(base).send({ paperId: 'paper-1', stage: 'FULL_TEXT' });
    expect(task.status).toBe(201);
    const token = bearer(connected.body.data.accessToken);
    const prematureResult = await request(app).post(`/api/agent/v1/tasks/${task.body.data.id}/result`).set(token)
      .send({ decision: 'INCLUDE', reasoning: 'The abstract looked relevant.' });
    expect(prematureResult.status).toBe(409);
    expect(prematureResult.body.error.code).toBe('FULLTEXT_PROCESSING');

    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Abstract', status: 'INCLUDED',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'COMPLETED', fullText: { status: 'COMPLETED' } },
    });
    expect((await request(app).get('/api/agent/v1/tasks').query({ stage: 'FULL_TEXT' }).set(token)).body.data.items).toHaveLength(0);
    expect((await request(app).get(`/api/agent/v1/tasks/${task.body.data.id}`).set(token)).body.error.code).toBe('TASK_STAGE_INACTIVE');
    const staleResult = await request(app).post(`/api/agent/v1/tasks/${task.body.data.id}/result`).set(token).send({ decision: 'INCLUDE', reasoning: 'The paper is eligible.' });
    expect(staleResult.status).toBe(409);
    expect(staleResult.body.error.code).toBe('TASK_STAGE_INACTIVE');
  });

  it('requires a stable encryption key and repairs reviewer ciphertext after a key mismatch', async () => {
    const agentId = await createAgent();
    state.encryptionKey = '';
    expect((await connect(agentId, 'project-1')).status).toBe(503);
    state.encryptionKey = Buffer.alloc(32, 7).toString('base64url');
    const connected = await connect(agentId, 'project-1');
    const originalToken = connected.body.data.accessToken as string;
    expect(connected.status).toBe(201);
    state.encryptionKey = Buffer.alloc(32, 8).toString('base64url');
    const reveal = await reviewer.get(`/api/projects/project-1/ai-review/agents/${agentId}/token`);
    expect(reveal.status).toBe(200);
    expect(reveal.headers['x-agent-token-repaired']).toBe('true');
    expect(reveal.body.data.repaired).toBe(true);
    const repairedToken = reveal.body.data.accessToken as string;
    expect(repairedToken).not.toBe(originalToken);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(originalToken))).status).toBe(401);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(repairedToken))).status).toBe(200);
    const secondReveal = await reviewer.get(`/api/projects/project-1/ai-review/agents/${agentId}/token`);
    expect(secondReveal.status).toBe(200);
    expect(secondReveal.body.data.repaired).toBe(false);
    expect(secondReveal.body.data.accessToken).toBe(repairedToken);
  });

  it('serves Markdown only for assigned full-text tasks and respects extraction readiness', async () => {
    const agentId = await createAgent();
    const connected = await connect(agentId, 'project-1');
    assignPaper('project-1', 'paper-1', 'reviewer-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Abstract', status: 'SCREENING_FULL_TEXT',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'PROCESSING', fullText: { status: 'COMPLETED' } },
      metadataFile: { publicId: 'provisional.md', url: 'https://example.com/provisional.md' },
    });
    const base = `/api/projects/project-1/ai-review/agents/${agentId}/tasks`;
    const task = await reviewer.post(base).send({ paperId: 'paper-1', stage: 'FULL_TEXT' });
    const path = `/api/agent/v1/tasks/${task.body.data.id}/markdown`;
    const taskDetailWhileProcessing = await request(app).get(`/api/agent/v1/tasks/${task.body.data.id}`).set(bearer(connected.body.data.accessToken));
    expect(taskDetailWhileProcessing.body.data.paper.fullTextStatus).toBe('PROCESSING');
    const pending = await request(app).get(path).set(bearer(connected.body.data.accessToken));
    expect(pending.status).toBe(202);
    expect(pending.headers['retry-after']).toBe('10');
    expect(JSON.stringify(pending.body)).not.toContain('provisional.md');
    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Abstract', status: 'SCREENING_FULL_TEXT',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'PENDING', fullText: { status: 'COMPLETED' } },
      metadataFile: { publicId: 'provisional.md' },
    });
    const queued = await request(app).get(path).set(bearer(connected.body.data.accessToken));
    expect(queued.status).toBe(202);
    expect(queued.headers['retry-after']).toBe('10');

    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Abstract', status: 'SCREENING_FULL_TEXT',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'COMPLETED', fullText: { status: 'PARTIAL' } },
      metadataFile: { publicId: 'slr-system/projects/project-1/papers/partial.md' },
    });
    const partial = await request(app).get(path).set(bearer(connected.body.data.accessToken));
    expect(partial.status).toBe(409);
    expect(partial.body.error.code).toBe('FULLTEXT_UNAVAILABLE');
    const partialStatus = await request(app).get(`/api/agent/v1/tasks/${task.body.data.id}`).set(bearer(connected.body.data.accessToken));
    expect(partialStatus.body.data.paper.fullTextStatus).toBe('PARTIAL');
    const partialResult = await request(app).post(`/api/agent/v1/tasks/${task.body.data.id}/result`).set(bearer(connected.body.data.accessToken))
      .send({ decision: 'UNCERTAIN', reasoning: 'Wait for the complete source revision.' });
    expect(partialResult.status).toBe(409);
    expect(partialResult.body.error.code).toBe('FULLTEXT_UNAVAILABLE');

    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Abstract', status: 'SCREENING_FULL_TEXT',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'FAILED' },
      metadataFile: { publicId: 'slr-system/projects/project-1/papers/failed.md' },
    });
    const failed = await request(app).get(path).set(bearer(connected.body.data.accessToken));
    expect(failed.status).toBe(409);
    expect(failed.body.error.code).toBe('FULLTEXT_UNAVAILABLE');
    const failedStatus = await request(app).get(`/api/agent/v1/tasks/${task.body.data.id}`).set(bearer(connected.body.data.accessToken));
    expect(failedStatus.body.data.paper.fullTextStatus).toBe('FAILED');
    const failedConclusion = await request(app).post(`/api/agent/v1/tasks/${task.body.data.id}/result`).set(bearer(connected.body.data.accessToken))
      .send({ decision: 'INCLUDE', reasoning: 'Attempt to conclude without the full text.' });
    expect(failedConclusion.status).toBe(409);
    expect(failedConclusion.body.error.code).toBe('FULLTEXT_UNAVAILABLE');
    const failedUncertain = await request(app).post(`/api/agent/v1/tasks/${task.body.data.id}/result`).set(bearer(connected.body.data.accessToken))
      .send({ decision: 'UNCERTAIN', reasoning: 'The full-text extraction failed.' });
    expect(failedUncertain.status).toBe(200);
    expect(failedUncertain.body.data.result.decision).toBe('UNCERTAIN');

    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Abstract', status: 'SCREENING_FULL_TEXT',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'COMPLETED' },
      metadataFile: { publicId: 'slr-system/projects/project-1/papers/unavailable.md' },
    });
    const unavailable = await request(app).get(path).set(bearer(connected.body.data.accessToken));
    expect(unavailable.status).toBe(409);
    expect(unavailable.body.error.code).toBe('FULLTEXT_UNAVAILABLE');
    const unavailableStatus = await request(app).get(`/api/agent/v1/tasks/${task.body.data.id}`).set(bearer(connected.body.data.accessToken));
    expect(unavailableStatus.body.data.paper.fullTextStatus).toBe('UNAVAILABLE');

    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Paper 1', abstract: 'Abstract', status: 'SCREENING_FULL_TEXT',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'COMPLETED', fullText: { status: 'COMPLETED' } },
      metadataFile: { publicId: 'slr-system/projects/project-1/papers/current.md', url: 'https://example.com/untrusted.md' },
    });
    const fetch = vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: '# Current full text\n\nPaper body' });
    const completed = await request(app).get(path).set(bearer(connected.body.data.accessToken));
    expect(completed.status).toBe(200);
    expect(completed.text).toContain('Paper body');
    expect(fetch.mock.calls[0][0]).toContain('current.md');
    expect(fetch.mock.calls[0][0]).not.toContain('example.com');
    fetch.mockRestore();
  });

  it('isolates extraction drafts, validates evidence coordinates, and requires one confirmation to submit', async () => {
    const agentId = await createAgent();
    const connected = await connect(agentId, 'project-1');
    state.records.set('projects/project-1/members/reviewer-1', { role: 'REVIEWER' });
    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Extraction paper', abstract: 'Abstract', status: 'INCLUDED', updatedAt: '2026-10-13T00:00:00.000Z',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'COMPLETED', fullText: { status: 'COMPLETED', extractedAt: '2026-10-13T00:00:00.000Z' } },
      metadataFile: { publicId: 'slr-system/projects/project-1/papers/current.md' },
    });
    state.records.set('projects/project-1/extractionAssignments/paper-1', {
      projectId: 'project-1', paperId: 'paper-1', reviewerIds: ['reviewer-1', 'reviewer-2'], templateId: 'template-1', templateVersion: 1,
      version: 1, assignedBy: 'owner', assignedAt: '2026-10-13T00:00:00.000Z', updatedAt: '2026-10-13T00:00:00.000Z',
    });
    const template = {
      projectId: 'project-1', templateId: 'template-1', version: 1, name: 'Extraction', createdAt: '2026-10-13T00:00:00.000Z', updatedAt: '2026-10-13T00:00:00.000Z',
      sections: [{ sectionId: 'section-1', name: 'Results', orderIndex: 1, sectionType: 0, fields: [
        { fieldId: 'required', name: 'Required', fieldType: 0, isRequired: true, orderIndex: 1, options: [], subFields: [] },
      ] }],
    };
    state.records.set('projects/project-1/extractionTemplates/template-1/versions/1', template);
    state.records.set('projects/project-1/extractionTemplates/template-1', template);
    const task = await reviewer.post(`/api/projects/project-1/ai-review/agents/${agentId}/tasks`).send({ paperId: 'paper-1', taskKind: 'extraction' });
    expect(task.status).toBe(201);
    expect(task.body.data.taskKind).toBe('extraction');
    const bearerToken = bearer(connected.body.data.accessToken);
    const listed = await request(app).get('/api/agent/v1/tasks').set(bearerToken);
    expect(listed.status).toBe(200);
    expect(listed.body.data.items.map((item: any) => item.id)).toEqual([task.body.data.id]);
    const fullText = '# Extraction paper\n\nThe study reports a positive result.';
    vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: fullText });
    const context = await request(app).get(`/api/agent/v1/extraction/tasks/${task.body.data.id}/context`).set(bearerToken);
    expect(context.status).toBe(200);
    vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: fullText });
    const quote = 'The study reports a positive result.';
    const startOffset = fullText.indexOf(quote);
    const sourceAssetId = 'slr-system/projects/project-1/papers/current.md';
    const sourceRevision = `${sourceAssetId}:2026-10-13T00:00:00.000Z`;
    const sourceHash = createHash('sha256').update(fullText).digest('hex');
    const draft = await request(app).put(`/api/agent/v1/extraction/tasks/${task.body.data.id}/draft`).set(bearerToken).send({
      templateId: 'template-1',
      templateVersion: 1,
      sourceAssetId,
      sourceRevision,
      sourceHash,
      values: { required: { stringValue: 'positive' } },
      evidence: [{
        fieldId: 'required', sourceAssetId, sourceRevision, sourceHash,
        startOffset, endOffset: startOffset + quote.length, quote, quoteHash: createHash('sha256').update(quote).digest('hex'), paragraph: 1,
      }],
      expectedVersion: 0,
    });
    expect(draft.status).toBe(200);
    expect(draft.body.data.canonicalRecordUntouched).toBe(true);
    state.records.set(`projects/project-1/papers/paper-1/extractionRecords/reviewer-1`, {
      id: 'reviewer-1', projectId: 'project-1', paperId: 'paper-1', reviewerId: 'reviewer-1',
      templateId: 'template-1', templateVersion: 1, values: {}, evidence: [], status: 'DRAFT', version: 1,
      createdAt: '2026-10-13T00:00:00.000Z', updatedAt: '2026-10-13T01:00:00.000Z',
    });
    vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: fullText });
    const rebasedDraft = await request(app).put(`/api/agent/v1/extraction/tasks/${task.body.data.id}/draft`).set(bearerToken).send({
      templateId: 'template-1', templateVersion: 1, sourceAssetId, sourceRevision, sourceHash,
      values: { required: { stringValue: 'positive' } }, evidence: draft.body.data.draft.evidence, expectedVersion: 1,
    });
    expect(rebasedDraft.status).toBe(200);
    expect(rebasedDraft.body.data.draft).toMatchObject({ version: 2, baseVersion: 1 });
    vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: fullText });
    const staleDraft = await request(app).put(`/api/agent/v1/extraction/tasks/${task.body.data.id}/draft`).set(bearerToken).send({
      templateId: 'template-1', templateVersion: 1, sourceAssetId, sourceRevision, sourceHash: '0'.repeat(64),
      values: { required: { stringValue: 'changed' } }, evidence: [], expectedVersion: 2,
    });
    expect(staleDraft.status).toBe(409);
    expect(staleDraft.body.error.code).toBe('SOURCE_REVISION_MISMATCH');
    const screeningResult = await request(app).post(`/api/agent/v1/tasks/${task.body.data.id}/result`).set(bearerToken)
      .send({ decision: 'INCLUDE', reasoning: 'Wrong workflow' });
    expect(screeningResult.status).toBe(409);
    expect(screeningResult.body.error.code).toBe('EXTRACTION_TASK_REQUIRED');
    vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: fullText });
    const check = await request(app).post(`/api/agent/v1/extraction/tasks/${task.body.data.id}/check`).set(bearerToken).send({});
    expect(check.status).toBe(200);
    expect(check.body.data.status).toBe('PASS');
    vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: fullText });
    const challenge = await request(app).post(`/api/agent/v1/extraction/tasks/${task.body.data.id}/submit-challenge`).set(bearerToken).send({});
    expect(challenge.status).toBe(200);
    const incompleteSubmit = await request(app).post(`/api/agent/v1/extraction/tasks/${task.body.data.id}/submit`).set(bearerToken)
      .send({ challengeId: challenge.body.data.challengeId });
    expect(incompleteSubmit.status).toBe(400);
    expect(incompleteSubmit.body.error.message).toContain('payloadDigest: Required');
    const missingIdempotency = await request(app).post(`/api/agent/v1/extraction/tasks/${task.body.data.id}/submit`).set(bearerToken)
      .send({ challengeId: challenge.body.data.challengeId, payloadDigest: challenge.body.data.payloadDigest });
    expect(missingIdempotency.status).toBe(400);
    expect(missingIdempotency.body.error.message).toContain('idempotencyKey is required after confirmation');
    vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: fullText });
    const submitted = await request(app).post(`/api/agent/v1/extraction/tasks/${task.body.data.id}/submit`).set(bearerToken)
      .send({ challengeId: challenge.body.data.challengeId, payloadDigest: challenge.body.data.payloadDigest, idempotencyKey: 'submit-1' });
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.status).toBe('SUBMITTED');
    expect(submitted.body.data.directSubmission).toBe(true);
    expect(submitted.body.data.canonicalRecordUntouched).toBe(false);
    expect(state.records.get(`projects/project-1/papers/paper-1/extractionRecords/reviewer-1`)?.status).toBe('SUBMITTED');
    expect(state.records.get(`projects/project-1/papers/paper-1/agentExtractionProposals/${challenge.body.data.challengeId}`)).toBeUndefined();
    expect(state.records.get(`agents/${agentId}/tasks/${task.body.data.id}`)?.status).toBe('COMPLETED');
    const replay = await request(app).post(`/api/agent/v1/extraction/tasks/${task.body.data.id}/submit`).set(bearerToken)
      .send({ challengeId: challenge.body.data.challengeId, payloadDigest: challenge.body.data.payloadDigest, idempotencyKey: 'submit-1' });
    expect(replay.status).toBe(200);
    expect(replay.body.data.submissionId).toBe(submitted.body.data.submissionId);
    vi.restoreAllMocks();
  });

  it('keeps leader consensus separate from reviewer tokens and blocks official submit until both agree', async () => {
    const agentId = await createAgent();
    const reviewerAccess = await connect(agentId, 'project-1', 'reviewer-1');
    state.records.set('projects/project-1/papers/paper-1', {
      id: 'paper-1', title: 'Consensus paper', status: 'INCLUDED', updatedAt: '2026-10-13T00:00:00.000Z',
      pdf: { storagePath: 'paper.pdf', processingStatus: 'COMPLETED', fullText: { status: 'COMPLETED', extractedAt: '2026-10-13T00:00:00.000Z' } },
      metadataFile: { publicId: 'slr-system/projects/project-1/papers/current.md' },
    });
    state.records.set('projects/project-1/extractionAssignments/paper-1', {
      projectId: 'project-1', paperId: 'paper-1', reviewerIds: ['reviewer-1', 'reviewer-2'], templateId: 'template-1', templateVersion: 1,
      version: 1, assignedBy: 'owner', assignedAt: '2026-10-13T00:00:00.000Z', updatedAt: '2026-10-13T00:00:00.000Z',
    });
    const template = {
      projectId: 'project-1', templateId: 'template-1', version: 1, name: 'Consensus extraction', createdAt: '2026-10-13T00:00:00.000Z', updatedAt: '2026-10-13T00:00:00.000Z',
      sections: [{ sectionId: 'section-1', name: 'Findings', orderIndex: 1, sectionType: 0, fields: [
        { fieldId: 'required', name: 'Main finding', fieldType: 0, isRequired: true, orderIndex: 1, options: [], subFields: [] },
      ] }],
    };
    state.records.set('projects/project-1/extractionTemplates/template-1/versions/1', template);
    state.records.set('projects/project-1/extractionTemplates/template-1', template);
    state.records.set('projects/project-1/papers/paper-1/extractionRecords/reviewer-1', {
      id: 'reviewer-1', projectId: 'project-1', paperId: 'paper-1', reviewerId: 'reviewer-1', templateId: 'template-1', templateVersion: 1,
      citation: { title: 'Consensus paper', authors: [] }, values: { required: { stringValue: 'same result' } }, evidence: [],
      status: 'SUBMITTED', version: 1, createdAt: '2026-10-13T00:00:00.000Z', updatedAt: '2026-10-13T00:00:00.000Z', submittedAt: '2026-10-13T01:00:00.000Z',
    });

    const leaderAccess = await request(app).post(`/api/projects/project-1/agents/${agentId}/leader-access`);
    expect(leaderAccess.status).toBe(201);
    const leaderToken = bearer(leaderAccess.body.data.accessToken);
    const reviewerCannotDiscoverConsensusTasks = await request(app)
      .get('/api/agent/v1/extraction/consensus-tasks')
      .set(bearer(reviewerAccess.body.data.accessToken));
    expect(reviewerCannotDiscoverConsensusTasks.status).toBe(403);
    const beforeBothReviewers = await request(app).get('/api/agent/v1/extraction/consensus-tasks').set(leaderToken);
    expect(beforeBothReviewers.status).toBe(200);
    expect(beforeBothReviewers.body.data.items.filter((item: any) => item.taskKind === 'extraction')).toHaveLength(0);
    expect(beforeBothReviewers.body.data.readiness).toEqual([expect.objectContaining({
      paperId: 'paper-1',
      status: 'WAITING_FOR_REVIEWERS',
      missingReviewers: [expect.objectContaining({ slot: 'R2', reviewerId: 'reviewer-2' })],
    })]);
    const leaderTask = await request(app).post(`/api/projects/project-1/agents/${agentId}/leader-tasks`)
      .send({ paperId: 'paper-1' });
    expect(leaderTask.status).toBe(201);
    const taskId = leaderTask.body.data.id as string;

    const reviewerCannotUseLeaderRoute = await request(app)
      .get(`/api/agent/v1/extraction/tasks/${taskId}/consensus`)
      .set(bearer(reviewerAccess.body.data.accessToken));
    expect(reviewerCannotUseLeaderRoute.status).toBe(403);
    const waiting = await request(app).get(`/api/agent/v1/extraction/tasks/${taskId}/consensus`).set(leaderToken);
    expect(waiting.status).toBe(200);
    expect(waiting.body.data.status).toBe('WAITING_FOR_REVIEWERS');
    expect(waiting.body.data.missingReviewerIds).toEqual(['reviewer-2']);

    state.records.set('projects/project-1/papers/paper-1/extractionRecords/reviewer-2', {
      id: 'reviewer-2', projectId: 'project-1', paperId: 'paper-1', reviewerId: 'reviewer-2', templateId: 'template-1', templateVersion: 1,
      citation: { title: 'Consensus paper', authors: [] }, values: { required: { stringValue: 'same result' } }, evidence: [],
      status: 'SUBMITTED', version: 2, createdAt: '2026-10-13T00:00:00.000Z', updatedAt: '2026-10-13T00:00:00.000Z', submittedAt: '2026-10-13T01:01:00.000Z',
    });
    state.records.delete(`agents/${agentId}/tasks/${taskId}`);
    const provisionedTasks = await request(app).get('/api/agent/v1/extraction/consensus-tasks').set(leaderToken);
    expect(provisionedTasks.status).toBe(200);
    const provisionedLeaderTask = provisionedTasks.body.data.items.find((item: any) => item.taskKind === 'extraction');
    expect(provisionedLeaderTask).toMatchObject({ agentCapability: 'extraction:leader', paperId: 'paper-1' });
    expect(provisionedTasks.body.data.readiness).toEqual([expect.objectContaining({
      paperId: 'paper-1', status: 'READY', missingReviewers: [],
    })]);
    const provisionedTaskId = provisionedLeaderTask.id as string;
    const fullText = '# Consensus paper\n\nThe study reports the same result.';
    const sourceAssetId = 'slr-system/projects/project-1/papers/current.md';
    const sourceRevision = `${sourceAssetId}:2026-10-13T00:00:00.000Z`;
    const sourceHash = createHash('sha256').update(fullText).digest('hex');
    vi.spyOn(axios, 'get').mockResolvedValue({ data: fullText });
    const ready = await request(app).get(`/api/agent/v1/extraction/tasks/${provisionedTaskId}/consensus`).set(leaderToken);
    expect(ready.status).toBe(200);
    expect(ready.body.data.status).toBe('READY');
    expect(ready.body.data.analysis.fields[0]).toMatchObject({
      fieldId: 'required', fieldName: 'Main finding', sectionName: 'Findings', status: 'AGREE',
    });
    expect(ready.body.data.analysis.fields[0].checks).toContain('VALUE_EXACT_MATCH');

    const analysis = ready.body.data.analysis;
    const draftChallenge = await request(app).post(`/api/agent/v1/extraction/tasks/${provisionedTaskId}/consensus-draft-challenge`)
      .set(leaderToken).send({ expectedVersion: 0, values: { required: { stringValue: 'same result' } }, findings: [], analysis });
    expect(draftChallenge.status).toBe(200);
    const draftSaved = await request(app).post(`/api/agent/v1/extraction/tasks/${provisionedTaskId}/consensus-draft`).set(leaderToken).send({
      challengeId: draftChallenge.body.data.challengeId,
      payloadDigest: draftChallenge.body.data.payloadDigest,
      idempotencyKey: 'leader-draft-1',
    });
    expect(draftSaved.status).toBe(200);
    expect(draftSaved.body.data.status).toBe('DRAFT');
    expect(state.records.get('projects/project-1/papers/paper-1/extractionRecords/consensus')).toMatchObject({
      sourceAssetId,
      sourceRevision,
      sourceHash,
    });

    vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: `${fullText}\nChanged after draft` });
    const staleOfficialChallenge = await request(app).post(`/api/agent/v1/extraction/tasks/${provisionedTaskId}/consensus-submit-challenge`)
      .set(leaderToken).send({ expectedVersion: draftSaved.body.data.version });
    expect(staleOfficialChallenge.status).toBe(409);
    expect(staleOfficialChallenge.body.error.code).toBe('SOURCE_REVISION_MISMATCH');

    vi.spyOn(axios, 'get').mockResolvedValue({ data: fullText });
    const consensusRef = 'projects/project-1/papers/paper-1/extractionRecords/consensus';
    const savedConsensus = state.records.get(consensusRef) as Record<string, unknown>;
    state.records.set(consensusRef, {
      ...savedConsensus,
      findings: [{ findingId: 'pending-1', fieldId: 'required', kind: 'VALUE_DISAGREEMENT', status: 'PENDING' }],
    });
    const pendingFindingChallenge = await request(app).post(`/api/agent/v1/extraction/tasks/${provisionedTaskId}/consensus-submit-challenge`)
      .set(leaderToken).send({ expectedVersion: draftSaved.body.data.version });
    expect(pendingFindingChallenge.status).toBe(409);
    expect(pendingFindingChallenge.body.error.code).toBe('CONSENSUS_FINDINGS_INCOMPLETE');
    state.records.set(consensusRef, savedConsensus);

    const submitChallenge = await request(app).post(`/api/agent/v1/extraction/tasks/${provisionedTaskId}/consensus-submit-challenge`)
      .set(leaderToken).send({ expectedVersion: draftSaved.body.data.version });
    expect(submitChallenge.status).toBe(200);
    const tamperedOfficial = await request(app).post(`/api/agent/v1/extraction/tasks/${provisionedTaskId}/consensus-submit`).set(leaderToken).send({
      challengeId: submitChallenge.body.data.challengeId,
      payloadDigest: '0'.repeat(64),
      idempotencyKey: 'leader-official-tampered',
    });
    expect(tamperedOfficial.status).toBe(409);
    expect(tamperedOfficial.body.error.code).toBe('CONFIRMATION_MISMATCH');
    const official = await request(app).post(`/api/agent/v1/extraction/tasks/${provisionedTaskId}/consensus-submit`).set(leaderToken).send({
      challengeId: submitChallenge.body.data.challengeId,
      payloadDigest: submitChallenge.body.data.payloadDigest,
      idempotencyKey: 'leader-official-1',
    });
    expect(official.status).toBe(200);
    expect(official.body.data.canonicalConsensusFinalized).toBe(true);
    expect(state.records.get('projects/project-1/papers/paper-1/extractionRecords/consensus')?.status).toBe('COMPLETED');
    const replayOfficial = await request(app).post(`/api/agent/v1/extraction/tasks/${provisionedTaskId}/consensus-submit`).set(leaderToken).send({
      challengeId: submitChallenge.body.data.challengeId,
      payloadDigest: submitChallenge.body.data.payloadDigest,
      idempotencyKey: 'leader-official-1',
    });
    expect(replayOfficial.status).toBe(200);
    expect(replayOfficial.body.data.canonicalConsensusFinalized).toBe(true);
    vi.restoreAllMocks();
  });
});
