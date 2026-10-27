import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createSlrArtifactsRouter } from '../src/modules/slr-artifacts/slr-artifacts.routes.js';

const RUN_ID = 'run-20261001000000-abc123';

function buildApp(role: 'OWNER' | 'REVIEWER' | 'NONE') {
  const service = {
    buildCorpus: vi.fn(async () => ({ corpus_hash: 'h' })),
    generateRun: vi.fn(async () => ({ run: { run_id: RUN_ID }, artifacts: {} })),
    listRuns: vi.fn(async () => []),
    getRun: vi.fn(async () => ({ run_id: RUN_ID })),
    getArtifact: vi.fn(async () => ({ artifact_type: 'A3' })),
    reviewArtifact: vi.fn(async () => ({ run_id: RUN_ID })),
    validateA3Graph: vi.fn(async () => ({ status: 'valid' })),
  };
  const auth: RequestHandler = (req, _res, next) => {
    (req as any).user = { uid: 'user_fx' };
    next();
  };
  const gate = (ownerOnly: boolean): RequestHandler => (_req, res, next) => {
    if (role === 'NONE' || (ownerOnly && role !== 'OWNER')) return res.status(403).json({ success: false });
    return next();
  };
  const app = express();
  app.use(express.json());
  app.use('/projects/:projectId/synthesis/artifacts', createSlrArtifactsRouter({ service: service as any, auth, owner: gate(true), member: gate(false) }));
  app.use(errorHandler);
  return { app, service };
}

const base = '/projects/p1/synthesis/artifacts';

describe('SLR artifact routes', () => {
  it('lets only the project owner generate and review artifacts', async () => {
    const reviewer = buildApp('REVIEWER');
    await request(reviewer.app).post(`${base}/runs`).send({}).expect(403);
    await request(reviewer.app).post(`${base}/runs/${RUN_ID}/artifacts/A3/review`).send({ decision: 'APPROVED' }).expect(403);
    await request(reviewer.app).get(`${base}/runs`).expect(200);
    expect(reviewer.service.generateRun).not.toHaveBeenCalled();

    const outsider = buildApp('NONE');
    await request(outsider.app).get(`${base}/corpus`).expect(403);
  });

  it('applies generation defaults and passes the caller to the service', async () => {
    const { app, service } = buildApp('OWNER');
    const response = await request(app).post(`${base}/runs`).send({}).expect(201);
    expect(response.body.data.run.run_id).toBe(RUN_ID);
    expect(service.generateRun).toHaveBeenCalledWith('p1', 'user_fx', { a3Mode: 'deterministic', contextGroupBy: 'outcome', sparseThreshold: 1 });
  });

  it('wraps responses in the envelope the frontend reads', async () => {
    const { app } = buildApp('REVIEWER');
    const response = await request(app).get(`${base}/runs`).expect(200);
    expect(response.body).toMatchObject({ success: true, isSuccess: true, data: [] });
  });

  it('rejects unknown options, roles and dimensions', async () => {
    const { app, service } = buildApp('OWNER');
    await request(app).post(`${base}/runs`).send({ a3Mode: 'magic' }).expect(400);
    await request(app).post(`${base}/runs`).send({ fieldRoles: { f1: 'evidence' } }).expect(400);
    await request(app).post(`${base}/runs`).send({ gapMap: { rows: { role: 'outcome' } } }).expect(400);
    const response = await request(app).post(`${base}/runs`).send({ unexpected: true }).expect(400);
    expect(response.body.error.code).toBe('ARTIFACT_RUN_INVALID_INPUT');
    expect(service.generateRun).not.toHaveBeenCalled();
  });

  it('checks run ids, artifact types and review decisions', async () => {
    const { app, service } = buildApp('OWNER');
    await request(app).get(`${base}/runs/not-a-run`).expect(400);
    await request(app).get(`${base}/runs/${RUN_ID}/artifacts/A11`).expect(400);
    await request(app).get(`${base}/runs/${RUN_ID}/artifacts/corpus`).expect(200);
    await request(app).post(`${base}/runs/${RUN_ID}/artifacts/corpus/review`).send({ decision: 'APPROVED' }).expect(400);
    await request(app).post(`${base}/runs/${RUN_ID}/artifacts/A3/review`).send({ decision: 'MAYBE' }).expect(400);
    await request(app).post(`${base}/runs/${RUN_ID}/artifacts/A3/review`).send({ decision: 'REJECTED', note: 'Unsupported CA' }).expect(200);
    expect(service.reviewArtifact).toHaveBeenCalledWith('p1', RUN_ID, 'A3', 'user_fx', { decision: 'REJECTED', note: 'Unsupported CA' });
  });

  it('validates a submitted graph for any member and serves the schema', async () => {
    const { app, service } = buildApp('REVIEWER');
    await request(app).post(`${base}/a3/validate`).send({}).expect(400);
    await request(app).post(`${base}/a3/validate`).send({ graph: { nodes: [] }, runId: RUN_ID }).expect(200);
    expect(service.validateA3Graph).toHaveBeenCalledWith('p1', { nodes: [] }, RUN_ID);
    const schema = await request(app).get(`${base}/schemas/a3`).expect(200);
    expect(schema.body.data.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  });
});
