import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

const mocks = vi.hoisted(() => ({ createRun: vi.fn(), listRuns: vi.fn(), getRun: vi.fn(), readArtifact: vi.fn() }));

vi.mock('../src/modules/paper-analysis/paper-analysis.service.js', () => ({
  paperAnalysisService: { createRun: mocks.createRun, listRuns: mocks.listRuns, getRun: mocks.getRun, readArtifact: mocks.readArtifact },
}));

import publicPaperAnalysisRoutes from '../src/modules/paper-analysis/public-paper-analysis.routes.js';
import { env } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

const API_KEY = 'test-paper-analysis-key-123456';
const run = {
  runId: 'analysis_123', projectId: 'project-a', paperId: 'paper-a', workId: 'work-a', status: 'READY',
  reviewStatus: 'NEEDS_HUMAN_REVIEW', schemaVersion: 'paper-fetcher-analysis.v1', source: 'SLR_PAPER_FETCHER',
  artifacts: { 'analysis-json': { artifactId: 'analysis-artifact', publicId: 'repo/analysis.json', status: 'READY' }, 'fulltext-markdown': { artifactId: 'markdown-artifact', publicId: 'repo/fulltext.md', status: 'READY' } },
  sourcePdfArtifactId: 'pdf-artifact', createdAt: '2026-10-26T00:00:00Z', updatedAt: '2026-10-26T00:00:00Z',
};

describe('Public Paper Analysis API auth and contract', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/public', publicPaperAnalysisRoutes);
  app.use(errorHandler);

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PUBLIC_UPLOAD_API_KEY = API_KEY;
    (env as any).PUBLIC_UPLOAD_API_KEY = API_KEY;
    (env as any).PUBLIC_ANALYSIS_PROJECT_IDS = 'project-a';
    mocks.createRun.mockResolvedValue(run);
    mocks.listRuns.mockResolvedValue([run]);
    mocks.readArtifact.mockResolvedValue({ buffer: Buffer.from('{"analysis":{}}'), contentType: 'application/json', fileName: 'analysis.json' });
  });

  it('rejects missing API keys and projects outside the configured allowlist', async () => {
    const missing = await request(app).get('/api/public/projects/project-a/papers/paper-a/analysis-runs');
    const denied = await request(app).get('/api/public/projects/project-b/papers/paper-a/analysis-runs').set('X-API-Key', API_KEY);
    expect(missing.status).toBe(401);
    expect(denied.status).toBe(403);
    expect(mocks.listRuns).not.toHaveBeenCalled();
  });

  it('lists only the requested paper runs and returns download endpoints', async () => {
    const response = await request(app).get('/api/public/projects/project-a/papers/paper-a/analysis-runs').set('X-API-Key', API_KEY);
    expect(response.status).toBe(200);
    expect(response.body.data[0].artifactUrls).toEqual({
      analysisJson: '/api/public/projects/project-a/papers/paper-a/analysis-runs/analysis_123/artifacts/analysis-json',
      fullTextMarkdown: '/api/public/projects/project-a/papers/paper-a/analysis-runs/analysis_123/artifacts/fulltext-markdown',
      fullTextMapping: null,
      sourcePdf: '/api/public/projects/project-a/papers/paper-a/analysis-runs/analysis_123/artifacts/source-pdf',
    });
  });

  it('accepts the multipart artifact contract and forwards the idempotency key', async () => {
    const response = await request(app).post('/api/public/projects/project-a/analysis-runs')
      .set('X-API-Key', API_KEY).set('Idempotency-Key', 'fetcher-run-1')
      .field('paperId', 'paper-a')
      .attach('analysis', Buffer.from('{"analysis":{}}'), 'analysis.json')
      .attach('fullTextMarkdown', Buffer.from('# paper'), 'fulltext.md');
    expect(response.status).toBe(201);
    expect(mocks.createRun).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-a', paperId: 'paper-a', idempotencyKey: 'fetcher-run-1' }));
    expect(response.body.data.reviewStatus).toBe('NEEDS_HUMAN_REVIEW');
  });

  it('streams a run artifact through the project-scoped endpoint', async () => {
    const response = await request(app).get('/api/public/projects/project-a/papers/paper-a/analysis-runs/analysis_123/artifacts/analysis-json').set('X-API-Key', API_KEY);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(mocks.readArtifact).toHaveBeenCalledWith('project-a', 'paper-a', 'analysis_123', 'analysis-json');
  });
});
