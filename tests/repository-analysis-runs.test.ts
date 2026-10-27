import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ runs: [] as any[] }));

vi.mock('../src/config/firebase.js', () => ({
  db: {
    collectionGroup: () => ({
      where: () => ({ get: async () => ({ docs: state.runs.map((run) => ({ data: () => run })) }) }),
    }),
  },
}));

import { RepositoryApiService } from '../src/modules/repository-api/repository-api.service.js';

const client = { clientId: 'partner-test', scopes: ['repository:read', 'analysis:read'], allowedProjectIds: [] } as any;
const artifact = (id: string) => ({ artifactId: id, workId: 'work-1', kind: 'PAPER_ANALYSIS_JSON', version: 1, checksum: 'sum', contentType: 'application/json', sizeBytes: 1 });
const run = (runId: string, createdAt: string, payloadVersion: unknown, storedVersion = 'paper-fetcher-analysis.v1') => ({
  runId, workId: 'work-1', status: 'READY', reviewStatus: 'NEEDS_HUMAN_REVIEW', schemaVersion: storedVersion, source: 'SLR_PAPER_FETCHER',
  provenance: { provider: null, model: null, promptVersions: null, receivedAt: createdAt, sourceSchemaVersion: payloadVersion },
  artifacts: { 'analysis-json': { artifactId: `a-${runId}` } }, createdAt,
});

describe('RepositoryApiService analysis runs', () => {
  const service = new RepositoryApiService();

  beforeEach(() => {
    vi.spyOn(service, 'getWork').mockResolvedValue({} as any);
    vi.spyOn(service, 'getWorkArtifacts').mockResolvedValue(['a-new', 'a-mid', 'a-old'].map(artifact) as any);
    state.runs = [
      run('old', '2026-01-01T00:00:00Z', 1),
      run('new', '2026-03-01T00:00:00Z', 2),
      run('mid', '2026-02-01T00:00:00Z', 1),
    ];
  });

  it('resolves schema from the payload version, not the stored constant', async () => {
    const runs = await service.getAnalysisRuns('work-1', client);
    const newest = runs.find((item) => item.runId === 'new')!;
    expect(newest.schemaVersion).toBe('paper-fetcher-analysis.v2');
    expect(newest.schemaSupport).toBe('UNKNOWN');
  });

  it('recommends the newest run with a supported schema, newest first', async () => {
    const runs = await service.getAnalysisRuns('work-1', client);
    expect(runs.map((item) => item.runId)).toEqual(['new', 'mid', 'old']);
    expect(runs.filter((item) => item.recommended).map((item) => item.runId)).toEqual(['mid']);
  });

  it('filters by schemaVersion and recommends within the filtered set', async () => {
    const runs = await service.getAnalysisRuns('work-1', client, 50, { schemaVersion: 'paper-fetcher-analysis.v1' });
    expect(runs.map((item) => item.runId)).toEqual(['mid', 'old']);
    expect(runs[0].recommended).toBe(true);

    const unknown = await service.getAnalysisRuns('work-1', client, 50, { schemaVersion: 'paper-fetcher-analysis.v2' });
    expect(unknown.map((item) => item.runId)).toEqual(['new']);
    expect(unknown.some((item) => item.recommended)).toBe(false);
  });

  it('evaluates the recommendation before applying the limit', async () => {
    const runs = await service.getAnalysisRuns('work-1', client, 1);
    expect(runs.map((item) => item.runId)).toEqual(['new']);
    expect(runs[0].recommended).toBe(false);
  });
});
