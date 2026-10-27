import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Readable } from 'node:stream';

const mocks = vi.hoisted(() => ({
  listTaxonomy: vi.fn(), getTaxonomyNode: vi.fn(), searchWorks: vi.fn(), getWork: vi.fn(),
  getWorkArtifacts: vi.fn(), getWorkArtifact: vi.fn(), downloadWorkArtifact: vi.fn(),
  getAnalysisRuns: vi.fn(), getAnalysisRun: vi.fn(), getAnalysisRunArtifact: vi.fn(),
}));

vi.mock('../src/modules/repository-api/repository-api.service.js', () => ({
  repositoryApiService: mocks,
}));

import repositoryRoutes from '../src/modules/repository-api/repository-api.routes.js';
import { env } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

const API_KEY = 'repository-test-key-123456';
const work = {
  schemaVersion: 2,
  canonicalMetadata: { title: 'Federated Learning', normalizedTitle: 'federated learning', authors: [], keywords: [] },
  identifiers: { external: {}, aliases: [] },
  classification: { topicIds: [], subfieldIds: [], fieldIds: [], domainIds: [] },
  contentAvailability: { hasPdf: true, hasFullText: true, hasAnalysis: true, processingStatus: 'COMPLETED' },
  metadataProvenance: { source: 'test', sourcePriority: 50, retrievedAt: '2026-01-01T00:00:00Z', schemaVersion: 2 },
  accessPolicy: { visibility: 'SYSTEM_WIDE', allowedProjectIds: [] },
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
};
const artifact = {
  artifactId: 'artifact-pdf', workId: 'work-1', kind: 'SOURCE_PDF', version: 1, checksum: 'sha256',
  contentType: 'application/pdf', sizeBytes: 4, status: 'READY', sourceArtifactId: null,
  processingRunId: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  publicId: 'must-not-leak',
};

describe('Public Research Repository API', () => {
  const app = express();
  app.use(repositoryRoutes);
  app.use(errorHandler);

  beforeEach(() => {
    vi.clearAllMocks();
    (env as any).PUBLIC_REPOSITORY_API_KEYS_JSON = JSON.stringify([{
      clientId: 'partner-test', apiKey: API_KEY,
      scopes: ['repository:read', 'analysis:read', 'artifacts:download'], allowedProjectIds: [],
    }]);
    mocks.listTaxonomy.mockResolvedValue({ items: [], nextCursor: null, taxonomyVersion: 'v1', synchronizedAt: null });
    mocks.getTaxonomyNode.mockResolvedValue({ id: 'https://openalex.org/D1' });
    mocks.searchWorks.mockResolvedValue({ items: [], page: { limit: 25, nextCursor: null, scanLimitReached: false } });
    mocks.getWork.mockResolvedValue(work);
    mocks.getWorkArtifacts.mockResolvedValue([artifact]);
    mocks.getWorkArtifact.mockResolvedValue({ work, artifact });
    mocks.downloadWorkArtifact.mockResolvedValue({
      fileName: 'paper.pdf', contentType: 'application/pdf', contentLength: 4, stream: Readable.from([Buffer.from('%PDF')]),
    });
    mocks.getAnalysisRuns.mockResolvedValue([]);
    mocks.getAnalysisRun.mockResolvedValue({ runId: 'run-1', workId: 'work-1', artifacts: {} });
    mocks.getAnalysisRunArtifact.mockResolvedValue(artifact);
  });

  it('requires a configured key and the route-specific scope', async () => {
    const missing = await request(app).get('/works');
    expect(missing.status).toBe(401);

    (env as any).PUBLIC_REPOSITORY_API_KEYS_JSON = JSON.stringify([{
      clientId: 'metadata-only', apiKey: API_KEY, scopes: ['repository:read'],
    }]);
    const forbidden = await request(app).get('/works/work-1/analysis-runs').set('X-API-Key', API_KEY);
    expect(forbidden.status).toBe(403);
    expect(mocks.getAnalysisRuns).not.toHaveBeenCalled();
  });

  it('passes validated taxonomy filters and client project scope to search', async () => {
    const response = await request(app).get('/works?domainId=D1&yearFrom=2020&hasPdf=true&limit=10').set('X-API-Key', API_KEY);
    expect(response.status).toBe(200);
    expect(mocks.searchWorks).toHaveBeenCalledWith(expect.objectContaining({ domainId: 'D1', yearFrom: 2020, hasPdf: true, limit: 10 }), expect.objectContaining({ clientId: 'partner-test' }));
  });

  it('returns bibliography export and never exposes Cloudinary public IDs', async () => {
    const metadata = await request(app).get('/works/work-1/metadata?format=ris').set('X-API-Key', API_KEY);
    expect(metadata.status).toBe(200);
    expect(metadata.text).toContain('TY  - GEN');

    const manifest = await request(app).get('/works/work-1/artifacts').set('X-API-Key', API_KEY);
    expect(manifest.status).toBe(200);
    expect(manifest.body.data[0].artifactId).toBe('artifact-pdf');
    expect(JSON.stringify(manifest.body)).not.toContain('must-not-leak');
    expect(manifest.body.data[0].downloadUrl).toContain('/artifacts/artifact-pdf/download');
  });

  it('streams artifact bytes with private caching headers', async () => {
    const response = await request(app).get('/works/work-1/artifacts/artifact-pdf/download').set('X-API-Key', API_KEY);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/pdf');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body).toEqual(Buffer.from('%PDF'));
    expect(mocks.downloadWorkArtifact).toHaveBeenCalledWith('work-1', 'artifact-pdf', expect.objectContaining({ clientId: 'partner-test' }));
  });

  it('serves analysis manifests and delegates typed artifact retrieval', async () => {
    const response = await request(app).get('/works/work-1/analysis-runs/run-1/artifacts/analysis-json').set('X-API-Key', API_KEY);
    expect(response.status).toBe(200);
    expect(mocks.getAnalysisRunArtifact).toHaveBeenCalledWith('work-1', 'run-1', 'analysis-json', expect.objectContaining({ clientId: 'partner-test' }));
    expect(mocks.downloadWorkArtifact).toHaveBeenCalledWith('work-1', 'artifact-pdf', expect.anything());
  });
});
