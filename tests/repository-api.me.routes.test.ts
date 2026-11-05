import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const mocks = vi.hoisted(() => {
  const documents = new Map<string, Map<string, Record<string, any>>>();
  let id = 0;
  const collection = (name: string) => {
    const records = documents.get(name) || new Map<string, Record<string, any>>();
    documents.set(name, records);
    const ref = (key: string) => ({
      id: key,
      collectionName: name,
      get: async () => {
        const data = records.get(key);
        return { id: key, exists: Boolean(data), data: () => data, get: (field: string) => data?.[field] };
      },
    });
    return {
      doc: (key?: string) => ref(key || `auto_${++id}`),
      where: (field: string, _operator: string, value: unknown) => ({
        get: async () => ({ docs: [...records.entries()].filter(([, data]) => data[field] === value).map(([key, data]) => ({
          id: key, data: () => data, get: (property: string) => data[property],
        })) }),
      }),
      records,
    };
  };
  const apply = (operation: { kind: string; ref: { id: string }; data: Record<string, any> }) => {
    const records = documents.get((operation.ref as any).collectionName);
    const current = records?.get(operation.ref.id) || {};
    if (operation.kind === 'create' && records?.has(operation.ref.id)) throw new Error('already exists');
    records?.set(operation.ref.id, operation.kind === 'update' ? { ...current, ...operation.data } : operation.data);
  };
  const commit = async (operations: { kind: string; ref: { id: string }; data: Record<string, any> }[]) => operations.forEach(apply);
  return {
    documents,
    collection,
    reset: () => { for (const records of documents.values()) records.clear(); id = 0; },
    db: {
      collection,
      batch: () => {
        const operations: any[] = [];
        return {
          create: (ref: any, data: any) => operations.push({ kind: 'create', ref, data }),
          set: (ref: any, data: any) => operations.push({ kind: 'set', ref, data }),
          update: (ref: any, data: any) => operations.push({ kind: 'update', ref, data }),
          commit: () => commit(operations),
        };
      },
      runTransaction: async (fn: (transaction: any) => Promise<unknown>) => {
        const operations: any[] = [];
        const transaction = {
          get: async (target: any) => target.get(),
          create: (ref: any, data: any) => operations.push({ kind: 'create', ref, data }),
          set: (ref: any, data: any) => operations.push({ kind: 'set', ref, data }),
          update: (ref: any, data: any) => operations.push({ kind: 'update', ref, data }),
        };
        const result = await fn(transaction);
        await commit(operations);
        return result;
      },
    },
  };
});

vi.mock('../src/config/firebase.js', () => ({ db: mocks.db }));
vi.mock('../src/middleware/auth.middleware.js', () => ({
  requireAuth: (req: any, _res: unknown, next: () => void) => { req.user = { uid: req.header('x-user-id') || 'owner-a' }; next(); },
}));
vi.mock('../src/modules/repository-api/repository-api.auth.js', () => ({ invalidateRepositoryApiClientCache: vi.fn() }));

import repositoryApiMeRoutes from '../src/modules/repository-api/repository-api.me.routes.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

describe('self-service repository API keys', () => {
  const app = express();
  app.use(express.json());
  app.use('/me/repository-api-keys', repositoryApiMeRoutes);
  app.use(errorHandler);

  beforeEach(() => mocks.reset());

  it('creates one-time hashed credentials and lists only safe metadata for the owner', async () => {
    const created = await request(app).post('/me/repository-api-keys').send({ displayName: 'Dashboard' });
    expect(created.status).toBe(201);
    expect(created.body.data.secret).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(created.body.data.key.scopes).toEqual(['repository:read', 'project:read', 'analysis:read']);
    expect(created.body.data.key.allowedProjectIds).toEqual([]);

    const stored = mocks.documents.get('repositoryApiClients')!.get(created.body.data.key.keyId)!;
    expect(stored.apiKeyHash).not.toBe(created.body.data.secret);
    expect(stored.apiKeyHash).toHaveLength(64);

    const ownKeys = await request(app).get('/me/repository-api-keys');
    expect(ownKeys.body.data).toHaveLength(1);
    expect(ownKeys.body.data[0]).not.toHaveProperty('secret');
    expect(ownKeys.body.data[0]).not.toHaveProperty('apiKeyHash');
    const otherOwner = await request(app).get('/me/repository-api-keys').set('x-user-id', 'owner-b');
    expect(otherOwner.body.data).toHaveLength(0);
  });

  it('prevents managing another user key and enforces the active key limit', async () => {
    const created = await request(app).post('/me/repository-api-keys').send({ displayName: 'Owner key' });
    const keyId = created.body.data.key.keyId as string;
    const foreignPatch = await request(app).patch(`/me/repository-api-keys/${keyId}`).set('x-user-id', 'owner-b').send({ displayName: 'Takeover' });
    expect(foreignPatch.status).toBe(404);

    for (let index = 1; index < 10; index += 1) {
      const response = await request(app).post('/me/repository-api-keys').send({ displayName: `Key ${index}` });
      expect(response.status).toBe(201);
    }
    const overLimit = await request(app).post('/me/repository-api-keys').send({ displayName: 'Too many' });
    expect(overLimit.status).toBe(403);
    expect(overLimit.body.error.code).toBe('REPOSITORY_API_KEY_LIMIT');
  });

  it('limits repeated create and revoke cycles within an hour', async () => {
    for (let index = 0; index < 10; index += 1) {
      const created = await request(app).post('/me/repository-api-keys').send({ displayName: `Temporary ${index}` });
      expect(created.status).toBe(201);
      const revoked = await request(app).delete(`/me/repository-api-keys/${created.body.data.key.keyId}`);
      expect(revoked.status).toBe(200);
    }
    const overLimit = await request(app).post('/me/repository-api-keys').send({ displayName: 'Churn' });
    expect(overLimit.status).toBe(403);
    expect(overLimit.body.error.code).toBe('REPOSITORY_API_KEY_CREATION_LIMIT');
  });
});
