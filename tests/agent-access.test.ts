import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import axios from 'axios';

const state = vi.hoisted(() => ({ records: new Map<string, Record<string, any>>(), sequence: 0, encryptionKey: '' }));

vi.mock('../src/config/env.js', () => ({ env: { NODE_ENV: 'test', get AGENT_TOKEN_ENCRYPTION_KEY() { return state.encryptionKey; } } }));

vi.mock('../src/config/firebase.js', () => {
  const doc = (path: string) => ({
    id: path.split('/').at(-1),
    get: async () => ({ id: path.split('/').at(-1), exists: state.records.has(path), data: () => state.records.get(path) }),
    create: async (value: Record<string, any>) => { state.records.set(path, value); },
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
  return { db: {
    collection,
    getAll: async (...references: any[]) => Promise.all(references.map(reference => reference.get())),
    runTransaction: async (operation: (transaction: any) => Promise<unknown>) => operation({
      get: (reference: any) => reference.get(), update: (reference: any, value: any) => reference.update(value),
    }),
  } };
});

vi.mock('../src/middleware/auth.middleware.js', () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.user = { uid: 'admin-1', roles: req.headers['x-test-role'] === 'REVIEWER' ? ['REVIEWER'] : ['ADMIN'] }; next(); },
}));
vi.mock('../src/modules/papers/paper-assets.js', () => ({ hydratePaper: async (paper: unknown) => paper }));
vi.mock('../src/config/cloudinary.js', () => ({ cloudinary: { url: (id: string) => `https://res.cloudinary.com/test/raw/upload/${id}` } }));

import { adminAgentRoutes, externalAgentRoutes, projectAgentRoutes } from '../src/modules/agent-access/agent-access.routes.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

const app = express();
app.use(express.json());
app.use('/api/admin/agents', adminAgentRoutes);
app.use('/api/agent/v1', externalAgentRoutes);
app.use('/api/projects/:projectId/agents', projectAgentRoutes);
app.use(errorHandler);

const createAgent = async () => (await request(app).post('/api/admin/agents').send({ name: 'Review agent' })).body.data.id as string;
const connect = async (agentId: string, projectId: string) => {
  state.records.set(`projects/${projectId}`, { name: projectId });
  return request(app).post(`/api/projects/${projectId}/agents`).send({ agentId });
};
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('project-scoped agent access', () => {
  beforeEach(() => { state.records.clear(); state.sequence = 0; state.encryptionKey = Buffer.alloc(32, 7).toString('base64url'); });

  it('allows only global admins to create agents and connect projects', async () => {
    expect((await request(app).post('/api/admin/agents').set('x-test-role', 'REVIEWER').send({ name: 'Unauthorized' })).status).toBe(403);
    const agentId = await createAgent();
    state.records.set('projects/project-1', { name: 'Project 1' });
    expect((await request(app).post('/api/projects/project-1/agents').set('x-test-role', 'REVIEWER').send({ agentId })).status).toBe(403);
  });

  it('issues, encrypts, reveals, rotates, and disables separate tokens per project', async () => {
    const created = await request(app).post('/api/admin/agents').send({ name: 'Review agent' });
    expect(created.status).toBe(201);
    const agentId = created.body.data.id as string;
    expect(created.body.data.accessToken).toBeUndefined();
    const first = await connect(agentId, 'project-1');
    const second = await connect(agentId, 'project-2');
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const firstToken = first.body.data.accessToken as string;
    const secondToken = second.body.data.accessToken as string;
    expect(firstToken).toMatch(/^slrp_/);
    expect(firstToken).not.toBe(secondToken);
    expect(first.headers['cache-control']).toBe('no-store');
    const stored = state.records.get(`agents/${agentId}/projectAccess/${first.body.data.access.id}`)!;
    expect(JSON.stringify(stored)).not.toContain(firstToken);
    expect(stored.tokenHash).toBe(createHash('sha256').update(firstToken).digest('hex'));

    const projectBase = `/api/projects/project-1/agents/${agentId}`;
    const revealPath = `${projectBase}/token`;
    const revealed = await request(app).get(revealPath);
    expect(revealed.status).toBe(200);
    expect(revealed.body.data.accessToken).toBe(firstToken);
    expect(revealed.headers['cache-control']).toBe('no-store');
    expect((await request(app).get(revealPath).set('x-test-role', 'REVIEWER')).status).toBe(403);
    const listed = await request(app).get('/api/projects/project-1/agents');
    expect(JSON.stringify(listed.body)).not.toContain('tokenCiphertext');
    expect(JSON.stringify(listed.body)).not.toContain(firstToken);
    expect((await connect(agentId, 'project-1')).status).toBe(409);

    state.records.set('projects/project-1/papers/paper-1', { id: 'paper-1', title: 'Paper 1', authors: [] });
    state.records.set('projects/project-2/papers/paper-2', { id: 'paper-2', title: 'Paper 2', authors: [] });
    const task1 = await request(app).post(`${projectBase}/tasks`).send({ paperId: 'paper-1' });
    const task2 = await request(app).post(`/api/projects/project-2/agents/${agentId}/tasks`).send({ paperId: 'paper-2' });
    expect(task1.status).toBe(201);
    expect(task2.status).toBe(201);
    const taskBadges = await request(app).get('/api/projects/project-1/agents/tasks').query({ paperIds: 'paper-1,paper-2' });
    expect(taskBadges.status).toBe(200);
    expect(taskBadges.body.data.map((task: any) => [task.paperId, task.agentName])).toEqual([['paper-1', 'Review agent']]);
    const adminProjectTasks = await request(app).get(`${projectBase}/tasks`);
    expect(adminProjectTasks.body.data.items.map((task: any) => task.paperId)).toEqual(['paper-1']);
    const list1 = await request(app).get('/api/agent/v1/tasks').set(bearer(firstToken));
    expect(list1.status).toBe(200);
    expect(list1.body.data.items.map((task: any) => task.paperId)).toEqual(['paper-1']);
    expect(list1.body.data.project.id).toBe('project-1');
    expect(list1.body.data.items[0].paper).toMatchObject({ id: 'paper-1', title: 'Paper 1' });
    expect(list1.body.data.items[0].markdownPath).toBe(`/api/agent/v1/tasks/${task1.body.data.id}/markdown`);
    expect((await request(app).get('/api/agent/v1/tasks').query({ cursor: task2.body.data.id }).set(bearer(firstToken))).status).toBe(400);
    expect((await request(app).get(`/api/agent/v1/tasks/${task1.body.data.id}`).set(bearer(firstToken))).status).toBe(200);
    expect((await request(app).get(`/api/agent/v1/tasks/${task2.body.data.id}`).set(bearer(firstToken))).status).toBe(404);
    expect((await request(app).get(`/api/agent/v1/tasks/${task1.body.data.id}/markdown`).set(bearer(secondToken))).status).toBe(404);
    expect((await request(app).post(`/api/agent/v1/tasks/${task2.body.data.id}/result`).set(bearer(firstToken)).send({ decision: 'INCLUDE', reasoning: 'No access' })).status).toBe(404);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(secondToken))).body.data.items.map((task: any) => task.paperId)).toEqual(['paper-2']);
    const completed = await request(app).post(`/api/agent/v1/tasks/${task1.body.data.id}/result`).set(bearer(firstToken)).send({ decision: 'INCLUDE', reasoning: 'Keep this study for the final synthesis.' });
    expect(completed.status).toBe(200);
    expect(completed.body.data.status).toBe('COMPLETED');
    expect(completed.body.data.result.reasoning).toBe('Keep this study for the final synthesis.');
    expect((await request(app).post(`/api/agent/v1/tasks/${task1.body.data.id}/result`).set(bearer(firstToken)).send({ decision: 'EXCLUDE', reasoning: 'Changed' })).status).toBe(409);

    const rotated = await request(app).post(`${projectBase}/rotate-token`);
    expect(rotated.status).toBe(200);
    expect((await request(app).get(revealPath)).body.data.accessToken).toBe(rotated.body.data.accessToken);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(firstToken))).status).toBe(401);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(secondToken))).status).toBe(200);
    await request(app).patch(projectBase).send({ isActive: false });
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(rotated.body.data.accessToken))).status).toBe(401);
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(secondToken))).status).toBe(200);
    await request(app).patch(`/api/admin/agents/${agentId}`).send({ isActive: false });
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(secondToken))).status).toBe(401);
  });

  it('rejects old global tokens and requires a project connection before assigning papers', async () => {
    const agentId = await createAgent();
    const legacy = `slra_${agentId}.${Buffer.alloc(32, 9).toString('base64url')}`;
    state.records.get(`agents/${agentId}`)!.tokenHash = createHash('sha256').update(legacy).digest('hex');
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(legacy))).status).toBe(401);
    state.records.set('projects/project-1', { name: 'Project 1' });
    state.records.set('projects/project-1/papers/paper-1', { title: 'Paper 1' });
    expect((await request(app).post(`/api/projects/project-1/agents/${agentId}/tasks`).send({ paperId: 'paper-1' })).status).toBe(404);
    expect((await connect(agentId, 'project-1')).status).toBe(201);
    expect((await request(app).post(`/api/projects/project-1/agents/${agentId}/tasks`).send({ paperId: 'paper-1' })).status).toBe(201);
  });

  it('requires a stable encryption key to issue and retrieve scoped tokens', async () => {
    const agentId = await createAgent();
    state.encryptionKey = '';
    expect((await connect(agentId, 'project-1')).status).toBe(503);
    state.encryptionKey = Buffer.alloc(32, 7).toString('base64url');
    const connected = await connect(agentId, 'project-1');
    expect(connected.status).toBe(201);
    state.encryptionKey = Buffer.alloc(32, 8).toString('base64url');
    const reveal = await request(app).get(`/api/projects/project-1/agents/${agentId}/token`);
    expect(reveal.status).toBe(503);
    expect(reveal.body.error.code).toBe('AGENT_TOKEN_DECRYPT_FAILED');
    expect((await request(app).get('/api/agent/v1/tasks').set(bearer(connected.body.data.accessToken))).status).toBe(200);
  });

  it('returns 202 during GROBID processing and serves only assigned completed Markdown', async () => {
    const agentId = await createAgent();
    const connected = await connect(agentId, 'project-1');
    const token = connected.body.data.accessToken as string;
    state.records.set('projects/project-1/papers/paper-1', {
      pdf: { storagePath: 'paper.pdf', processingStatus: 'PROCESSING' },
      metadataFile: { publicId: 'provisional.md', url: 'https://example.com/provisional.md' },
    });
    const task = await request(app).post(`/api/projects/project-1/agents/${agentId}/tasks`).send({ paperId: 'paper-1' });
    const path = `/api/agent/v1/tasks/${task.body.data.id}/markdown`;
    const pending = await request(app).get(path).set(bearer(token));
    expect(pending.status).toBe(202);
    expect(pending.headers['retry-after']).toBe('10');
    expect(JSON.stringify(pending.body)).not.toContain('provisional.md');
    state.records.set('projects/project-1/papers/paper-1', {
      pdf: { storagePath: 'paper.pdf', processingStatus: 'COMPLETED', fullText: { status: 'COMPLETED' } },
      metadataFile: { publicId: 'slr-system/projects/project-1/papers/current.md', url: 'https://example.com/untrusted.md' },
    });
    const fetch = vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: '# Current full text\n\nPaper body' });
    const completed = await request(app).get(path).set(bearer(token));
    expect(completed.status).toBe(200);
    expect(completed.text).toContain('Paper body');
    expect(fetch.mock.calls[0][0]).toContain('current.md');
    expect(fetch.mock.calls[0][0]).not.toContain('example.com');
    fetch.mockRestore();
  });
});
