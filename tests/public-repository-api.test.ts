import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import request from 'supertest';
import express from 'express';
import { Readable } from 'node:stream';

const mocks = vi.hoisted(() => ({
  listTaxonomy: vi.fn(), getTaxonomyNode: vi.fn(), searchWorks: vi.fn(), getWork: vi.fn(),
  getWorkArtifacts: vi.fn(), getWorkArtifact: vi.fn(), downloadWorkArtifact: vi.fn(),
  getAnalysisRuns: vi.fn(), getAnalysisRun: vi.fn(), getAnalysisRunArtifact: vi.fn(),
  apiClients: new Map<string, any>(),
}));

vi.mock('../src/config/firebase.js', () => ({
  db: {
    collection: (name: string) => ({
      where: (_field: string, _operator: string, hash: string) => ({
        limit: (_count: number) => ({
          get: async () => {
            const client = name === 'repositoryApiClients' ? mocks.apiClients.get(hash) : undefined;
            return {
              docs: client
                ? [{ id: client.clientId, get: (field: string) => client[field], data: () => client }]
                : [],
            };
          },
        }),
      }),
    }),
  },
}));
vi.mock('../src/shared/cache/cache.service.js', () => ({
  cacheService: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    deleteByPrefix: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  },
}));
vi.mock('../src/modules/repository-api/repository-api.service.js', () => ({
  repositoryApiService: mocks,
}));

import repositoryRoutes from '../src/modules/repository-api/repository-api.routes.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

const API_KEY = 'repository-test-key-123456';
const seedApiClient = (scopes: string[]) => {
  const apiKeyHash = createHash('sha256').update(API_KEY).digest('hex');
  mocks.apiClients.set(apiKeyHash, {
    clientId: 'partner-test',
    apiKeyHash,
    scopes,
    allowedProjectIds: [],
    isActive: true,
  });
};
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
    mocks.apiClients.clear();
    seedApiClient(['repository:read', 'analysis:read', 'artifacts:download']);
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

    seedApiClient(['repository:read']);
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

  it('lists analysis schema versions with links, scoped to analysis:read', async () => {
    const response = await request(app).get('/analysis-schemas').set('X-API-Key', API_KEY);
    expect(response.status).toBe(200);
    expect(response.body.data.defaultSchemaVersion).toBe('paper-fetcher-analysis.v1');
    expect(response.body.data.items[0]).toMatchObject({
      schemaVersion: 'paper-fetcher-analysis.v1', sampleKind: 'SIMULATED', payloadSchemaVersions: ['1'],
      schemaUrl: '/api/public/v1/repository/analysis-schemas/paper-fetcher-analysis.v1',
      exampleUrl: '/api/public/v1/repository/analysis-schemas/paper-fetcher-analysis.v1/example',
    });

    seedApiClient(['repository:read']);
    const forbidden = await request(app).get('/analysis-schemas').set('X-API-Key', API_KEY);
    expect(forbidden.status).toBe(403);
  });

  it('serves the JSON Schema and example for a version, and 404s for an unknown one', async () => {
    const schema = await request(app).get('/analysis-schemas/paper-fetcher-analysis.v1').set('X-API-Key', API_KEY);
    expect(schema.status).toBe(200);
    expect(schema.body.data.$schema).toContain('json-schema.org');

    const example = await request(app).get('/analysis-schemas/paper-fetcher-analysis.v1/example').set('X-API-Key', API_KEY);
    expect(example.status).toBe(200);
    expect(example.body.meta).toEqual({ schemaVersion: 'paper-fetcher-analysis.v1', sampleKind: 'SIMULATED' });
    expect(example.body.data.analysis.argumentation.analysis_payload.schema_version).toBe(1);

    const missing = await request(app).get('/analysis-schemas/paper-fetcher-analysis.v9').set('X-API-Key', API_KEY);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('ANALYSIS_SCHEMA_NOT_FOUND');
    const invalid = await request(app).get('/analysis-schemas/bad%20version').set('X-API-Key', API_KEY);
    expect(invalid.status).toBe(400);
  });

  it('lists structured-sections schema, serves its JSON Schema and an example whose offsets verify', async () => {
    const list = await request(app).get('/artifact-schemas').set('X-API-Key', API_KEY);
    expect(list.status).toBe(200);
    expect(list.body.data.items[0]).toMatchObject({
      schemaVersion: 'structured-sections.v1', artifactKind: 'STRUCTURED_SECTIONS', exampleKind: 'GENERATED',
      schemaUrl: '/api/public/v1/repository/artifact-schemas/structured-sections.v1',
      exampleUrl: '/api/public/v1/repository/artifact-schemas/structured-sections.v1/example',
    });

    const schema = await request(app).get('/artifact-schemas/structured-sections.v1').set('X-API-Key', API_KEY);
    expect(schema.status).toBe(200);
    expect(schema.body.data.$id).toContain('structured-sections.v1');

    const example = await request(app).get('/artifact-schemas/structured-sections.v1/example').set('X-API-Key', API_KEY);
    expect(example.status).toBe(200);
    expect(example.body.meta.offsetsBase.artifactKind).toBe('FULLTEXT_MARKDOWN');
    const markdown: string = example.body.meta.offsetsBase.content;
    const paragraph = example.body.data.sections[0].paragraphs[0];
    expect(markdown.slice(paragraph.markdownRange.start, paragraph.markdownRange.end)).toBe(paragraph.text);

    const missing = await request(app).get('/artifact-schemas/structured-sections.v9').set('X-API-Key', API_KEY);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('ARTIFACT_SCHEMA_NOT_FOUND');
    expect((await request(app).get('/artifact-schemas/bad%20version').set('X-API-Key', API_KEY)).status).toBe(400);

    seedApiClient(['analysis:read']);
    expect((await request(app).get('/artifact-schemas').set('X-API-Key', API_KEY)).status).toBe(403);
  });

  it('serves one manifest shape with recorded or inferred provenance and lineage', async () => {
    const recorded = {
      ...artifact, artifactId: 'artifact-tei', kind: 'GROBID_TEI', contentType: 'application/tei+xml', sourceArtifactId: 'artifact-pdf', processingRunId: 'run-9',
      provenance: { producer: { type: 'GROBID', name: 'GROBID', version: '0.9.1', model: null, promptVersions: null }, parserVersion: 'slr-tei-parser/1' },
    };
    mocks.getWorkArtifacts.mockResolvedValue([artifact, recorded]);
    const response = await request(app).get('/works/work-1/artifacts').set('X-API-Key', API_KEY);
    expect(response.status).toBe(200);
    const [legacy, tei] = response.body.data;
    expect(legacy.provenance).toEqual({ source: 'INFERRED', producer: { type: 'UNKNOWN', name: null, version: null, model: null, promptVersions: null }, parserVersion: null });
    expect(legacy.checksumAlgorithm).toBe('SHA-256');
    expect(tei.provenance).toEqual({ source: 'RECORDED', ...recorded.provenance });
    expect(tei).toMatchObject({ sourceArtifactId: 'artifact-pdf', processingRunId: 'run-9', version: 1, kind: 'GROBID_TEI' });
    expect(JSON.stringify(response.body)).not.toContain('must-not-leak');
  });

  it('passes a validated schemaVersion filter to analysis run listing', async () => {
    const response = await request(app).get('/works/work-1/analysis-runs?schemaVersion=paper-fetcher-analysis.v1&limit=5').set('X-API-Key', API_KEY);
    expect(response.status).toBe(200);
    expect(mocks.getAnalysisRuns).toHaveBeenCalledWith('work-1', expect.objectContaining({ clientId: 'partner-test' }), 5, { schemaVersion: 'paper-fetcher-analysis.v1' });

    const invalid = await request(app).get('/works/work-1/analysis-runs?schemaVersion=a%20b').set('X-API-Key', API_KEY);
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('INVALID_SCHEMA_VERSION');
  });

  it('serves analysis manifests and delegates typed artifact retrieval', async () => {
    const response = await request(app).get('/works/work-1/analysis-runs/run-1/artifacts/analysis-json').set('X-API-Key', API_KEY);
    expect(response.status).toBe(200);
    expect(mocks.getAnalysisRunArtifact).toHaveBeenCalledWith('work-1', 'run-1', 'analysis-json', expect.objectContaining({ clientId: 'partner-test' }));
    expect(mocks.downloadWorkArtifact).toHaveBeenCalledWith('work-1', 'artifact-pdf', expect.anything());
  });
});
