import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  data: new Map<string, any>(),
  artifacts: [] as any[],
  upload: vi.fn(),
  createPaper: vi.fn(),
  registerArtifact: vi.fn(),
  failAfterUploads: null as number | null,
  transactionQueue: Promise.resolve(),
}));

function reference(path: string) {
  const id = path.split('/').pop()!;
  return {
    id,
    path,
    get: async () => ({ id, exists: mocks.data.has(path), data: () => mocks.data.get(path) }),
    create: async (value: any) => { if (mocks.data.has(path)) throw Object.assign(new Error('exists'), { code: 'ALREADY_EXISTS' }); mocks.data.set(path, structuredClone(value)); },
    set: async (value: any, options?: { merge?: boolean }) => mocks.data.set(path, options?.merge ? { ...mocks.data.get(path), ...structuredClone(value) } : structuredClone(value)),
    update: async (value: any) => { if (!mocks.data.has(path)) throw new Error('missing'); mocks.data.set(path, { ...mocks.data.get(path), ...structuredClone(value) }); },
    collection: (name: string) => collection(`${path}/${name}`),
  };
}

function collection(path: string) {
  return {
    doc: (id = `generated-${Math.random().toString(36).slice(2)}`) => reference(`${path}/${id}`),
    where: (field: string, _operator: string, value: unknown) => ({
      limit: (_count: number) => ({ get: async () => ({ docs: [...mocks.data.entries()].filter(([key, valueDoc]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/') && valueDoc[field] === value).map(([key, valueDoc]) => ({ id: key.split('/').pop(), data: () => valueDoc })) }) }),
      get: async () => ({ docs: [...mocks.data.entries()].filter(([key, valueDoc]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/') && valueDoc[field] === value).map(([key, valueDoc]) => ({ id: key.split('/').pop(), data: () => valueDoc })) }),
    }),
    get: async () => ({ docs: [...mocks.data.entries()].filter(([key]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')).map(([key, valueDoc]) => ({ id: key.split('/').pop(), data: () => valueDoc })) }),
    orderBy: (_field: string) => ({ limit: (_count: number) => ({ get: async () => ({ docs: [...mocks.data.entries()].filter(([key]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')).map(([key, valueDoc]) => ({ id: key.split('/').pop(), data: () => valueDoc })) }) }) }),
  };
}

vi.mock('../src/config/firebase.js', () => ({
  db: {
    collection,
    runTransaction: async (callback: (tx: any) => Promise<unknown>) => {
      let release!: () => void;
      const previous = mocks.transactionQueue;
      mocks.transactionQueue = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try { return await callback({ get: (ref: any) => ref.get(), create: (ref: any, value: any) => ref.create(value), update: (ref: any, value: any) => ref.update(value), set: (ref: any, value: any, options?: any) => ref.set(value, options) }); }
      finally { release(); }
    },
  },
}));

vi.mock('../src/config/cloudinary.js', () => ({
  uploadToCloudinary: mocks.upload,
}));

vi.mock('../src/modules/papers/paper-assets.js', () => ({
  hydratePaper: async (paper: any) => paper,
  hydratePapers: async (papers: any[]) => papers,
  paperArtifactDeliveryUrl: (asset: any) => `https://cloudinary.invalid/${asset.publicId}`,
}));

vi.mock('../src/modules/papers/papers.service.js', () => ({ PapersService: class { uploadPaperPdf = vi.fn(); createPaper = mocks.createPaper; } }));
vi.mock('../src/modules/pdf-processing/pdf-processing.service.js', () => ({ tryEnqueuePdfProcessing: vi.fn() }));
vi.mock('../src/modules/grobid/pdf-validation.js', () => ({ assertUploadablePdf: vi.fn() }));
vi.mock('../src/modules/research-repository/research-repository.service.js', () => ({
  identifierKey: (type: string, value: string) => `${type}_${value}`,
  normalizeDoi: (value?: string | null) => value?.toLowerCase().replace(/^doi:\s*/, ''),
  researchRepository: {
    resolveOrCreateWork: vi.fn().mockResolvedValue({ workId: 'work-a', created: false }),
    listArtifactsForProject: async () => structuredClone(mocks.artifacts),
    registerArtifact: mocks.registerArtifact,
    getStorageLocation: async () => 'journals/unclassified/volumes/unclassified/domains/unclassified/fields/unclassified/subfields/unclassified/topics/unclassified/works/work-a',
  },
}));

import { PaperAnalysisService } from '../src/modules/paper-analysis/paper-analysis.service.js';

const payload = {
  analysis: {
    doi: '10.1000/example', provider: 'ollama', model: 'test', status: 'DONE',
    draft: { summary: '', objective: '', methodology: '', population_or_data: '', intervention_or_topic: '', outcomes: '', key_findings: '', limitations: '', conclusion: '', review_relevance: '' },
    argumentation: { id: 'fetcher-run', prompt_versions: { extraction: '1' }, analysis_payload: { schema_version: 1 }, graph: { nodes: [], edges: [] }, sections: [], propositions: [], relations: [] },
  },
};
const uploadInput = () => ({
  projectId: 'project-a', paperId: 'paper-a', idempotencyKey: 'same-key',
  analysisFile: { originalname: 'analysis.json', mimetype: 'application/json', buffer: Buffer.from(JSON.stringify(payload)), size: Buffer.byteLength(JSON.stringify(payload)) },
  markdownFile: { originalname: 'fulltext.md', mimetype: 'text/markdown', buffer: Buffer.from('# Paper'), size: 8 },
});

describe('Paper Analysis run persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.data.clear();
    mocks.artifacts = [{ artifactId: 'pdf-artifact', kind: 'SOURCE_PDF', publicId: 'work/source.pdf', version: 1, checksum: 'pdf-checksum', accessPolicy: { allowedProjectIds: ['project-a'] } }];
    mocks.failAfterUploads = null;
    mocks.transactionQueue = Promise.resolve();
    mocks.data.set('projects/project-a', { name: 'Project A' });
    mocks.data.set('projects/project-a/papers/paper-a', {
      id: 'paper-a', projectId: 'project-a', workId: 'work-a', title: 'Paper A', doi: '10.1000/example',
      authors: [], normalizedTitle: 'paper a', source: 'MANUAL', status: 'IMPORTED', isDuplicate: false,
      pdf: { storagePath: 'work/source.pdf', fileName: 'source.pdf', sizeBytes: 100, processingStatus: 'COMPLETED' },
      createdAt: 'now', updatedAt: 'now',
    });
    mocks.upload.mockImplementation(async (_buffer: Buffer, options: any) => {
      if (mocks.failAfterUploads === 0) { mocks.failAfterUploads = null; throw new Error('simulated cloudinary outage'); }
      if (mocks.failAfterUploads !== null) mocks.failAfterUploads -= 1;
      return { public_id: `${options.folder}/${options.public_id}`, secure_url: 'https://cloudinary.invalid/private' };
    });
    mocks.registerArtifact.mockImplementation(async (input: any) => {
      const current = mocks.artifacts.find((artifact) => artifact.artifactId === input.artifactId);
      const next = { ...input, artifactId: input.artifactId, status: 'READY', accessPolicy: { allowedProjectIds: [input.projectId] }, version: current?.version || 1 };
      mocks.artifacts = [...mocks.artifacts.filter((artifact) => artifact.artifactId !== input.artifactId), next];
      return input.artifactId;
    });
    mocks.createPaper.mockReset();
  });

  it('derives the run schema from the payload version and flags unknown versions without rejecting', async () => {
    const service = new PaperAnalysisService();
    const known = await service.createRun(uploadInput());
    expect(known.schemaVersion).toBe('paper-fetcher-analysis.v1');
    expect(known.schemaSupport).toBe('SUPPORTED');

    const future = structuredClone(payload) as any;
    future.analysis.argumentation.analysis_payload.schema_version = 2;
    const buffer = Buffer.from(JSON.stringify(future));
    const flagged = await service.createRun({ ...uploadInput(), idempotencyKey: 'other-key', analysisFile: { originalname: 'analysis.json', mimetype: 'application/json', buffer, size: buffer.byteLength } });
    expect(flagged.status).toBe('READY');
    expect(flagged.schemaVersion).toBe('paper-fetcher-analysis.v2');
    expect(flagged.schemaSupport).toBe('UNKNOWN');
    expect(flagged.provenance?.sourceSchemaVersion).toBe(2);
  });

  it('records Paper Fetcher provenance and the source PDF lineage on the analysis artifacts', async () => {
    const service = new PaperAnalysisService();
    await service.createRun(uploadInput());

    const analysisArtifacts = mocks.registerArtifact.mock.calls.map(([input]) => input).filter((input: any) => input.kind !== 'SOURCE_PDF');
    expect(analysisArtifacts.map((input: any) => input.kind).sort()).toEqual(['FETCHER_FULLTEXT_MARKDOWN', 'PAPER_ANALYSIS_JSON']);
    for (const input of analysisArtifacts) {
      expect(input.provenance).toEqual({
        producer: { type: 'PAPER_FETCHER', name: 'SLR Paper Fetcher', version: null, provider: 'ollama', model: 'test', promptVersions: { extraction: '1' } },
        parserVersion: null,
      });
      expect(input.sourceArtifactId).toBe('pdf-artifact');
    }
  });

  it('is safe for concurrent idempotent requests and does not create a duplicate run', async () => {
    const service = new PaperAnalysisService();
    const results = await Promise.allSettled([service.createRun(uploadInput()), service.createRun(uploadInput())]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect([...mocks.data.keys()].filter((key) => key.includes('/analysisRuns/'))).toHaveLength(1);
    const run = [...mocks.data.entries()].find(([key]) => key.includes('/analysisRuns/'))?.[1];
    expect(run.status).toBe('READY');
  });

  it('retries a partial Cloudinary failure with the same key and keeps one run', async () => {
    const service = new PaperAnalysisService();
    mocks.failAfterUploads = 1;
    await expect(service.createRun(uploadInput())).rejects.toThrow('simulated cloudinary outage');
    const firstRun = [...mocks.data.entries()].find(([key]) => key.includes('/analysisRuns/'))?.[1];
    expect(firstRun.status).toBe('FAILED');
    expect(firstRun.artifacts['analysis-json'].status).toBe('READY');
    expect(firstRun.artifacts['fulltext-markdown'].status).toBe('PENDING');

    const retried = await service.createRun(uploadInput());
    expect(retried.status).toBe('READY');
    expect([...mocks.data.keys()].filter((key) => key.includes('/analysisRuns/'))).toHaveLength(1);
    expect(retried.artifacts['analysis-json'].status).toBe('READY');
    expect(retried.artifacts['fulltext-markdown'].status).toBe('READY');
    expect([...mocks.data.keys()].some((key) => key.includes('/extractionRecords/'))).toBe(false);
    expect([...mocks.data.keys()].some((key) => key.includes('/screeningDecisions/'))).toBe(false);
  });

  it('creates a DOI paper once from metadata and its uploaded PDF when no project paper exists', async () => {
    const service = new PaperAnalysisService();
    mocks.data.delete('projects/project-a/papers/paper-a');
    const input = {
      ...uploadInput(), paperId: undefined, doi: '10.1000/example',
      metadata: { title: 'Paper A', authors: ['Author A'], year: 2025 },
      pdfFile: { originalname: 'source.pdf', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nsource'), size: 15 },
    };
    mocks.createPaper.mockImplementation(async (projectId: string, data: any, pdf: any) => {
      const paper = {
        id: data.paperId, projectId, workId: 'work-a', title: data.title, doi: data.doi,
        authors: data.authors, normalizedTitle: 'paper a', status: 'IMPORTED', isDuplicate: false,
        pdf: { storagePath: 'work/source.pdf', fileName: 'source.pdf', sizeBytes: pdf.size, processingStatus: 'PENDING' },
      };
      mocks.data.set(`projects/${projectId}/papers/${paper.id}`, paper);
      mocks.artifacts = [...mocks.artifacts, { artifactId: 'pdf-artifact', kind: 'SOURCE_PDF', publicId: paper.pdf.storagePath, version: 1, accessPolicy: { allowedProjectIds: [projectId] } }];
      return paper;
    });

    const result = await service.createRun(input);
    const [, callMetadata, callPdf] = mocks.createPaper.mock.calls[0];
    expect(result.status).toBe('READY');
    expect(result.paperId).toMatch(/^paper_[a-f0-9]{32}$/);
    expect(callMetadata).toMatchObject({ doi: '10.1000/example', title: 'Paper A', sourcePriority: 10 });
    expect(callPdf.originalName).toBe('source.pdf');
  });
});

