import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Data = Record<string, unknown>;
const state = vi.hoisted(() => ({ records: new Map<string, Record<string, unknown>>(), commits: 0 }));

vi.mock('../src/config/firebase.js', () => {
  const clone = <T>(value: T): T => structuredClone(value);
  const snapshot = (path: string) => ({
    id: path.split('/').at(-1)!,
    exists: state.records.has(path),
    data: () => (state.records.has(path) ? clone(state.records.get(path)!) : undefined),
  });
  const children = (path: string, filters: Array<[string, unknown]>) => [...state.records.keys()]
    .filter((key) => key.startsWith(`${path}/`) && key.split('/').length === path.split('/').length + 1)
    .filter((key) => filters.every(([field, value]) => state.records.get(key)![field] === value))
    .sort()
    .map(snapshot);
  const collection = (path: string, filters: Array<[string, unknown]> = []): any => ({
    doc: (id?: string) => doc(`${path}/${id ?? `auto${Math.random().toString(36).slice(2, 10)}`}`),
    where: (field: string, _operator: string, value: unknown) => collection(path, [...filters, [field, value]]),
    get: async () => {
      const docs = children(path, filters);
      return { docs, empty: docs.length === 0 };
    },
  });
  const doc = (path: string): any => ({
    id: path.split('/').at(-1),
    path,
    get: async () => snapshot(path),
    set: async (value: Data) => { state.records.set(path, clone(value)); },
    update: async (value: Data) => { state.records.set(path, { ...state.records.get(path), ...clone(value) }); },
    collection: (name: string) => collection(`${path}/${name}`),
  });
  const db = {
    collection: (name: string) => collection(name),
    batch: () => {
      const writes: Array<() => void> = [];
      return {
        set: (ref: any, value: Data) => { writes.push(() => state.records.set(ref.path, clone(value))); },
        commit: async () => { writes.forEach((write) => write()); state.commits += 1; },
      };
    },
    runTransaction: async (handler: (transaction: any) => Promise<unknown>) => handler({
      get: (ref: any) => ref.get(),
      update: (ref: any, value: Data) => { state.records.set(ref.path, { ...state.records.get(ref.path), ...clone(value) }); },
    }),
  };
  return { db, auth: {}, storage: {} };
});
vi.mock('../src/modules/papers/paper-assets.js', () => ({ hydratePaper: async (paper: unknown) => paper }));
vi.mock('../src/config/env.js', () => ({ env: { OPENROUTER_API_KEY: '', AI_PROVIDER: 'openrouter', AI_MODEL: 'test-model', NODE_ENV: 'test' } }));

const { SlrArtifactsService } = await import('../src/modules/slr-artifacts/slr-artifacts.service.js');
const { contentHash, splitStringAtCodePointBoundaries } = await import('../src/modules/slr-artifacts/slr-artifacts.utils.js');
const { attachA3Metadata } = await import('../src/modules/slr-artifacts/slr-artifacts.a3.builder.js');
const { DEFAULT_GENERATION_OPTIONS } = await import('../src/modules/slr-artifacts/slr-artifacts.types.js');
const { FIELDS, PROJECT_ID, fixtureSource } = await import('./fixtures/slr-artifacts/fixture-corpus.js');

const project = `projects/${PROJECT_ID}`;

function seed(mutate?: (source: ReturnType<typeof fixtureSource>) => void) {
  state.records.clear();
  state.commits = 0;
  const source = fixtureSource();
  mutate?.(source);
  state.records.set(project, { title: 'Fixture project' });
  state.records.set(`${project}/protocol/main`, source.protocol!);
  state.records.set(`${project}/extractionTemplates/tpl_fx/versions/1`, JSON.parse(JSON.stringify(source.papers[0].template)));
  for (const paper of source.papers) {
    const paperPath = `papers/${paper.paperId}`;
    state.records.set(paperPath, { ...paper.paper, projectId: PROJECT_ID });
    const reviewerIds = paper.reviewerRecords.map((record) => String(record.reviewerId));
    state.records.set(`${project}/extractionAssignments/${paper.paperId}`, {
      reviewerIds: reviewerIds.length === 2 ? reviewerIds : ['rev_fx_1', 'rev_fx_2'], templateId: 'tpl_fx', templateVersion: 1,
    });
    if (paper.consensus) state.records.set(`${paperPath}/extractionRecords/consensus`, paper.consensus);
    for (const record of paper.reviewerRecords) state.records.set(`${paperPath}/extractionRecords/${record.reviewerId}`, record);
    for (const assessment of paper.qualityAssessments) state.records.set(`${paperPath}/qualityAssessments/${assessment.reviewerId}`, assessment);
  }
  for (const theme of source.themes) {
    state.records.set(`${project}/synthesisThemes/${theme.id}`, theme.data);
    for (const evidence of theme.evidence) state.records.set(`${project}/synthesisThemes/${theme.id}/evidence/${evidence.id}`, evidence.data);
  }
  for (const strategy of source.qualityStrategies) state.records.set(`${project}/qualityTemplates/${strategy.id}`, strategy.data);
  state.records.set(`${project}/searchSources/src_fx_1`, { name: 'Fixture index' });
}

const fixtureGraph = () => JSON.parse(readFileSync(new URL('./fixtures/slr-artifacts/a3-argument-graph.valid.json', import.meta.url), 'utf8'));
const invalidAi = {
  generate: async (context: any) => attachA3Metadata(context, {
    artifact_id: context.ids.A3, artifact_type: 'A3', schema_version: '1.0.0',
    nodes: [{ node_id: 'I1', type: 'I', content: 'Invented', content_kind: 'finding', provenance: [{ source_type: 'model' }] }],
    edges: [],
  }, { name: 'test', kind: 'ai', limitations: [] }),
};
const options = (extra = {}) => ({ ...DEFAULT_GENERATION_OPTIONS, ...extra });

describe('SLR artifacts service', () => {
  beforeEach(() => seed());

  it('keeps supplementary Unicode characters intact across payload chunk boundaries', () => {
    const serialized = JSON.stringify({ text: 'a😀b' });
    const chunks = splitStringAtCodePointBoundaries(serialized, 11);
    const firestoreRoundTrip = (value: string) => Buffer.from(value, 'utf8').toString('utf8');
    const unsafeRestored = [serialized.slice(0, 11), serialized.slice(11)].map(firestoreRoundTrip).join('');
    const restored = chunks.map(firestoreRoundTrip).join('');

    expect(unsafeRestored).not.toBe(serialized);
    expect(chunks).toEqual(['{"text":"a😀', 'b"}']);
    expect(restored).toBe(serialized);
    expect(contentHash(JSON.parse(restored))).toBe(contentHash(JSON.parse(serialized)));
  });

  it('stores a run whose artifacts read back exactly as generated', async () => {
    const service = new SlrArtifactsService(invalidAi);
    const { run, artifacts } = await service.generateRun(PROJECT_ID, 'owner_fx', options());
    expect(run.run_id).toMatch(/^run-[0-9]{14}-[a-z0-9]{6}$/);
    expect(run.artifacts.map((artifact) => artifact.artifact_type)).toEqual(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10']);
    expect(run.a3).toMatchObject({ mode: 'deterministic', validation_status: 'valid', error_count: 0 });

    const stored = await service.getArtifact(PROJECT_ID, run.run_id, 'A3') as any;
    const { reviews, ...metadata } = stored.metadata;
    expect({ ...stored, metadata }).toEqual(artifacts.A3);
    expect(reviews).toEqual([]);
    const corpus = await service.getArtifact(PROJECT_ID, run.run_id, 'corpus') as any;
    expect(corpus.findings.length).toBeGreaterThan(0);
    expect(await service.listRuns(PROJECT_ID)).toEqual([run]);
  });

  it('reads theme evidence from the evidence subcollection', async () => {
    const service = new SlrArtifactsService(invalidAi);
    const corpus = await service.buildCorpus(PROJECT_ID);
    expect(corpus.corpus_version).toBe('slr-artifact-corpus-v2');
    expect(corpus.claims.map((claim) => claim.items.map((item) => [item.item_id, item.link_status]))).toEqual([
      [['ev_fx_1', 'resolved'], ['ev_fx_2', 'resolved']],
      [['ev_fx_3', 'resolved'], ['ev_fx_4', 'unresolved'], ['ev_fx_5', 'resolved_not_reported']],
    ]);
    const { artifacts } = await service.generateRun(PROJECT_ID, 'owner_fx', options());
    expect(artifacts.A1.rows[0].study_ids).toEqual(['paper_fx_1', 'paper_fx_2']);
    expect(artifacts.A3.nodes.filter((node) => node.type === 'S')).toHaveLength(2);

    // Without evidence documents a theme has no support, whatever the theme document embeds.
    for (const key of [...state.records.keys()]) if (key.includes('/evidence/')) state.records.delete(key);
    state.records.set(`${project}/synthesisThemes/theme_fx_1`, { name: 'Chatbot tutoring and completion', evidence: [{ paperId: 'paper_fx_1' }] });
    const bare = await service.buildCorpus(PROJECT_ID);
    expect(bare.claims[0].items).toEqual([]);
    expect(bare.issues).toContainEqual(expect.objectContaining({ code: 'LEGACY_THEME_EVIDENCE_IGNORED', claim_id: 'theme_fx_1' }));
  });

  it('still reads and validates against a run stored with a v1 corpus', async () => {
    const v1 = JSON.parse(readFileSync(new URL('./fixtures/slr-artifacts/corpus-v1.snapshot.json', import.meta.url), 'utf8'));
    const runId = 'run-20260901000000-legacy';
    const runPath = `${project}/slrArtifactRuns/${runId}`;
    state.records.set(runPath, { run_id: runId, project_id: PROJECT_ID, generated_at: '2026-09-01T00:00:00.000Z', corpus_version: v1.corpus_version, artifacts: [], reviews: [] });
    state.records.set(`${runPath}/payloads/corpus`, { key: 'corpus', content_hash: contentHash(v1), chunk_count: 1, length: JSON.stringify(v1).length });
    state.records.set(`${runPath}/payloads/corpus/chunks/0000`, { index: 0, data: JSON.stringify(v1) });

    const service = new SlrArtifactsService(invalidAi);
    expect(await service.getArtifact(PROJECT_ID, runId, 'corpus')).toEqual(v1);
    expect((await service.validateA3Graph(PROJECT_ID, fixtureGraph(), runId)).status).toBe('valid');
  });

  it('splits large payloads into chunks and batches', async () => {
    seed((source) => {
      (source.papers[0].consensus!.values as Data)[FIELDS.findings] = 'Long finding. '.repeat(40_000);
    });
    const service = new SlrArtifactsService(invalidAi);
    const { run, artifacts } = await service.generateRun(PROJECT_ID, 'owner_fx', options());
    const header = state.records.get(`${project}/slrArtifactRuns/${run.run_id}/payloads/corpus`)!;
    expect(header.chunk_count).toBeGreaterThan(2);
    expect(state.commits).toBeGreaterThan(1);
    expect(await service.getArtifact(PROJECT_ID, run.run_id, 'A1')).toMatchObject({ rows: artifacts.A1.rows });
  });

  it('refuses to return a stored artifact that was altered', async () => {
    const service = new SlrArtifactsService(invalidAi);
    const { run } = await service.generateRun(PROJECT_ID, 'owner_fx', options());
    const chunkPath = `${project}/slrArtifactRuns/${run.run_id}/payloads/A1/chunks/0000`;
    const chunk = state.records.get(chunkPath)!;
    // Alter a value every artifact has, so the test never depends on what the fixture data contains.
    const altered = String(chunk.data).replace('"schema_version":"1.0.0"', '"schema_version":"1.0.1"');
    expect(altered).not.toBe(chunk.data);
    state.records.set(chunkPath, { ...chunk, data: altered });
    await expect(service.getArtifact(PROJECT_ID, run.run_id, 'A1')).rejects.toMatchObject({ code: 'ARTIFACT_HASH_MISMATCH' });
  });

  it('records reviews and never approves an invalid artifact', async () => {
    const service = new SlrArtifactsService(invalidAi);
    const { run } = await service.generateRun(PROJECT_ID, 'owner_fx', options({ a3Mode: 'ai' }));
    expect(run.a3.validation_status).toBe('invalid');
    await expect(service.reviewArtifact(PROJECT_ID, run.run_id, 'A3', 'owner_fx', { decision: 'APPROVED' }))
      .rejects.toMatchObject({ statusCode: 409, code: 'ARTIFACT_INVALID' });

    const updated = await service.reviewArtifact(PROJECT_ID, run.run_id, 'A1', 'owner_fx', { decision: 'APPROVED', note: 'Checked.' });
    expect(updated.artifacts.find((artifact) => artifact.artifact_type === 'A1')!.review_status).toBe('approved');
    const stored = await service.getArtifact(PROJECT_ID, run.run_id, 'A1') as any;
    expect(stored.metadata.review_status).toBe('approved');
    expect(stored.metadata.reviews).toEqual([expect.objectContaining({ decision: 'APPROVED', note: 'Checked.', reviewer_id: 'owner_fx' })]);
  });

  it('carries earlier runs and their reviews into the next traceability package', async () => {
    const service = new SlrArtifactsService(invalidAi);
    const first = await service.generateRun(PROJECT_ID, 'owner_fx', options());
    await service.reviewArtifact(PROJECT_ID, first.run.run_id, 'A1', 'owner_fx', { decision: 'REJECTED', note: 'Theme wording.' });
    const second = await service.generateRun(PROJECT_ID, 'owner_fx', options());
    const { A10 } = second.artifacts;
    expect(A10.change_log.map((entry) => entry.run_id)).toContain(first.run.run_id);
    expect(A10.decision_log).toContainEqual(expect.objectContaining({ kind: 'artifact_review', ref: `${first.run.run_id}/A1`, detail: 'REJECTED: Theme wording.' }));
  });

  it('rejects options that name unknown fields or research questions', async () => {
    const service = new SlrArtifactsService(invalidAi);
    await expect(service.generateRun(PROJECT_ID, 'owner_fx', options({ fieldRoles: { fld_typo: 'finding' } })))
      .rejects.toMatchObject({ statusCode: 400, code: 'UNKNOWN_FIELD' });
    await expect(service.generateRun(PROJECT_ID, 'owner_fx', options({ researchQuestionId: 'rq_missing' })))
      .rejects.toMatchObject({ statusCode: 400, code: 'UNKNOWN_RESEARCH_QUESTION' });
    expect([...state.records.keys()].some((key) => key.includes('slrArtifactRuns'))).toBe(false);
  });

  it('validates an edited graph against the corpus snapshot of a run', async () => {
    const service = new SlrArtifactsService(invalidAi);
    const { run } = await service.generateRun(PROJECT_ID, 'owner_fx', options());
    expect((await service.validateA3Graph(PROJECT_ID, fixtureGraph(), run.run_id)).status).toBe('valid');
    // A later change to the live data does not affect validation against the snapshot.
    state.records.delete('papers/paper_fx_2');
    expect((await service.validateA3Graph(PROJECT_ID, fixtureGraph(), run.run_id)).status).toBe('valid');
    expect((await service.validateA3Graph(PROJECT_ID, fixtureGraph())).status).toBe('invalid');
  });
});
