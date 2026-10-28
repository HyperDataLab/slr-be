import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mocks = vi.hoisted(() => ({
  store: new Map<string, Record<string, any>>(),
  upload: vi.fn(),
  remove: vi.fn(),
  fulltext: vi.fn(),
  alive: vi.fn(),
  version: vi.fn(),
  axiosGet: vi.fn(),
  privateDownloadUrl: vi.fn((publicId: string, format: string, options: { resource_type?: string; type?: string }) =>
    `https://res.cloudinary.com/test/${options.resource_type}/${options.type}/${publicId}?format=${format}&sig=fixture`),
  resolveWork: vi.fn(),
  registerArtifact: vi.fn(),
  listArtifacts: vi.fn(),
  getStorageLocation: vi.fn(),
}));

vi.mock('../src/modules/research-repository/research-repository.service.js', () => ({
  researchRepository: {
    resolveOrCreateWork: mocks.resolveWork,
    registerArtifact: mocks.registerArtifact,
    listArtifactsForProject: mocks.listArtifacts,
    getStorageLocation: mocks.getStorageLocation,
  },
}));

const DELETE = vi.hoisted(() => Symbol('delete'));

vi.mock('firebase-admin/firestore', () => ({ FieldValue: { delete: () => DELETE } }));

vi.mock('../src/config/firebase.js', () => {
  const clone = <T,>(value: T): T => structuredClone(value);
  const snapshot = (path: string) => {
    const value = mocks.store.get(path);
    return { exists: value !== undefined, id: path.split('/').pop(), data: () => (value === undefined ? undefined : clone(value)) };
  };
  const applyUpdate = (path: string, updates: Record<string, unknown>) => {
    const target = mocks.store.get(path);
    if (!target) throw new Error(`No document to update: ${path}`);
    for (const [key, value] of Object.entries(updates)) {
      const parts = key.split('.');
      let node: Record<string, any> = target;
      for (const part of parts.slice(0, -1)) {
        node[part] = node[part] && typeof node[part] === 'object' ? node[part] : {};
        node = node[part];
      }
      const last = parts[parts.length - 1];
      if (value === DELETE) delete node[last];
      else node[last] = clone(value);
    }
  };
  const docRef = (path: string): any => ({
    path,
    id: path.split('/').pop(),
    get: async () => snapshot(path),
    set: async (data: Record<string, unknown>) => { mocks.store.set(path, clone(data)); },
    update: async (updates: Record<string, unknown>) => applyUpdate(path, updates),
    collection: (name: string) => collectionRef(`${path}/${name}`),
  });
  const collectionRef = (path: string): any => ({
    doc: (id: string) => docRef(`${path}/${id}`),
    where: (field: string, _op: string, values: unknown[]) => ({
      get: async () => ({
        docs: [...mocks.store.entries()]
          .filter(([key, value]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/') && values.includes(value[field]))
          .map(([key]) => snapshot(key)),
      }),
    }),
  });
  return {
    db: {
      collection: (name: string) => collectionRef(name),
      runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({
        get: (ref: { get: () => Promise<unknown> }) => ref.get(),
        update: (ref: { update: (u: Record<string, unknown>) => Promise<void> }, updates: Record<string, unknown>) => ref.update(updates),
      }),
    },
  };
});

vi.mock('../src/config/cloudinary.js', () => ({
  cloudinary: {
    url: (publicId: string) => `https://res.cloudinary.com/test/raw/upload/${publicId}`,
    utils: { private_download_url: mocks.privateDownloadUrl },
  },
  uploadToCloudinary: mocks.upload,
  deleteFromCloudinary: mocks.remove,
}));

vi.mock('axios', () => ({ default: { get: mocks.axiosGet, post: vi.fn(), head: vi.fn() } }));

vi.mock('../src/modules/grobid/grobid.service.js', () => ({
  GrobidService: class {
    processFulltext = mocks.fulltext;
    isAlive = mocks.alive;
    getVersion = mocks.version;
  },
}));

import { env } from '../src/config/env.js';
import { PdfProcessingWorker, teiSourceMetadata } from '../src/modules/pdf-processing/pdf-processing.worker.js';
import { parseTei } from '../src/modules/grobid/tei-parser.js';
import { PdfProcessingError } from '../src/modules/grobid/grobid.errors.js';
import { parsePaperMetadata, serializePaperMetadata } from '../src/modules/papers/paper-assets.js';
import { parsePaperFullTextInfo } from '../src/modules/papers/paper-markdown.js';

const tei = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'grobid-fulltext.tei.xml'),
  'utf8',
);

const projectId = 'proj-1';
const paperId = 'paper-1';
const jobId = `${projectId}__${paperId}`;
const folder = `slr-system/projects/${projectId}/papers`;
// Unique asset ids per test avoid hits in the in-process metadata cache.
let pdfId = '';
let mdId = '';
const paperPath = `projects/${projectId}/papers/${paperId}`;
const jobPath = `pdfProcessingJobs/${jobId}`;

const bibliography = {
  title: 'file',
  normalizedTitle: 'file',
  abstract: '',
  authors: [],
  doi: undefined,
  normalizedDoi: undefined,
  year: undefined,
  journal: '',
  source: 'PDF',
};

let seedCount = 0;

function seed(overrides: { job?: Record<string, unknown>; pdf?: Record<string, unknown> } = {}) {
  seedCount += 1;
  pdfId = `${folder}/[proj-1][file][${seedCount}].pdf`;
  mdId = `${folder}/[proj-1][file][${seedCount}].md`;
  mocks.store.clear();
  mocks.store.set(paperPath, {
    id: paperId,
    projectId,
    status: 'IMPORTED',
    metadataFile: { publicId: mdId, url: 'https://res.cloudinary.com/old.md', fileName: 'x.md' },
    pdf: {
      storagePath: pdfId,
      fileName: 'file.pdf',
      sizeBytes: 100,
      uploadedAt: '2026-10-09T00:00:00.000Z',
      processingStatus: 'PENDING',
      processingJobId: jobId,
      provisionalTitle: true,
      ...overrides.pdf,
    },
    createdAt: '',
    updatedAt: '',
  });
  mocks.store.set(jobPath, {
    id: jobId,
    projectId,
    paperId,
    pdfPublicId: pdfId,
    status: 'PENDING',
    attempts: 0,
    maxAttempts: 3,
    nextAttemptAt: new Date(Date.now() - 1000).toISOString(),
    createdAt: '',
    updatedAt: '',
    ...overrides.job,
  });
}

describe('PdfProcessingWorker', () => {
  let worker: PdfProcessingWorker;
  let counter = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveWork.mockResolvedValue({ workId: 'work-test', created: true });
    mocks.registerArtifact.mockResolvedValue('artifact-test');
    mocks.listArtifacts.mockResolvedValue([]);
    mocks.getStorageLocation.mockResolvedValue('j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test');
    mocks.alive.mockResolvedValue(true);
    mocks.version.mockResolvedValue('0.9.1');
    counter += 1;
    worker = new PdfProcessingWorker();
    mocks.upload.mockImplementation(async (_buffer: Buffer, options: { public_id: string }) => ({
      public_id: options.public_id,
      secure_url: `https://res.cloudinary.com/new/${options.public_id}`,
      type: 'authenticated',
    }));
    // The metadata md is read back by hydratePaper; the pdf is downloaded as bytes.
    // Unique ids per test avoid the in-process metadata cache.
    mocks.axiosGet.mockImplementation(async (url: string) =>
      url.endsWith('.md')
        ? { data: serializePaperMetadata({ ...bibliography, title: `file ${counter}` }) }
        : { data: Buffer.from('%PDF-1.7 fake') });
  });

  it('processes a job: publishes immutable Markdown, merges metadata and marks everything COMPLETED', async () => {
    seed();
    mocks.fulltext.mockResolvedValue(tei);

    await worker.processJob(jobId);

    // The worker downloads the PDF through Cloudinary's signed server-built URL.
    expect(mocks.privateDownloadUrl).toHaveBeenCalledWith(pdfId, 'pdf', expect.objectContaining({
      resource_type: 'raw',
      type: 'upload',
      expires_at: expect.any(Number),
    }));
    const pdfDownloadUrl = mocks.axiosGet.mock.calls
      .map(([url]) => url as string)
      .find((url) => url.includes(pdfId));
    expect(pdfDownloadUrl).toContain('?format=pdf&sig=fixture');
    expect(mocks.privateDownloadUrl.mock.results.some(({ value }) => value === pdfDownloadUrl)).toBe(true);
    expect(mocks.fulltext).toHaveBeenCalledTimes(1);

    // The new asset is published before the paper pointer is changed.
    expect(mocks.upload).toHaveBeenCalledTimes(3);
    const [buffer, options] = mocks.upload.mock.calls[0];
    expect(options).toMatchObject({ resource_type: 'raw', overwrite: false });
    expect(options.public_id).toContain('/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/processing/');
    expect(options.public_id.endsWith('.md')).toBe(true);
    expect(options.folder).toBeUndefined();
    expect(options.type).toBe('authenticated');
    const markdown = (buffer as Buffer).toString('utf8');
    const merged = parsePaperMetadata(markdown);
    expect(merged.title).toBe('Automating Systematic Literature Reviews with Machine Learning');
    expect(merged.doi).toBe('10.1234/jes.2023.001');
    expect(merged.normalizedDoi).toBe('10.1234/jes.2023.001');
    expect(merged.year).toBe(2023);
    expect(merged.authors.map((a) => (typeof a === 'string' ? a : a.name))).toEqual(['Alice B Nguyen', 'Bob Tran']);
    expect(markdown).toContain('## Full Text');
    expect(parsePaperFullTextInfo(markdown)?.status).toBe('COMPLETED');

    const paper = mocks.store.get(paperPath)!;
    expect(paper.pdf).toMatchObject({
      processingStatus: 'COMPLETED',
      grobidExtracted: true,
      processingError: null,
      provisionalTitle: false,
      fullText: { status: 'COMPLETED', provider: 'GROBID', endpoint: 'processFulltextDocument' },
    });
    expect(paper.metadataFile.publicId).toBe(options.public_id);
    expect(mocks.remove).not.toHaveBeenCalled();
    // Bibliography never lands in Firestore
    for (const field of ['title', 'abstract', 'authors', 'doi', 'year', 'journal']) {
      expect(paper).not.toHaveProperty(field);
    }

    const job = mocks.store.get(jobPath)!;
    expect(job).toMatchObject({ status: 'COMPLETED', attempts: 1 });
    expect(job.leaseUntil).toBeUndefined();
    expect(job.lastError).toBeUndefined();
    expect(job.finishedAt).toBeTruthy();
  });

  // Firestore rejects an array directly inside an array, and `undefined` anywhere.
  const firestoreProblems = (value: unknown, path = '$'): string[] => {
    if (value === undefined) return [`${path} is undefined`];
    if (Array.isArray(value)) {
      return value.flatMap((item, index) => Array.isArray(item) ? [`${path}[${index}] is an array inside an array`] : firestoreProblems(item, `${path}[${index}]`));
    }
    if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => firestoreProblems(item, `${path}.${key}`));
    return [];
  };

  it('stores only Firestore-safe bibliographic metadata as the Work source, even when the TEI has tables', async () => {
    // Guard the premise: the fixture really contains the shape Firestore rejects.
    expect(firestoreProblems(parseTei(tei))).not.toEqual([]);
    seed();
    mocks.fulltext.mockResolvedValue(tei);

    await worker.processJob(jobId);

    const { source } = mocks.resolveWork.mock.calls[0][0];
    expect(source.provider).toBe('GROBID');
    expect(firestoreProblems(source.originalMetadata)).toEqual([]);
    expect(source.originalMetadata).not.toHaveProperty('sections');
    expect(source.originalMetadata).not.toHaveProperty('figures');
    expect(source.originalMetadata).not.toHaveProperty('references');
    expect(source.originalMetadata).toMatchObject({ title: expect.any(String), doi: '10.1234/jes.2023.001', year: 2023 });
    expect(source.originalMetadata.counts.figures).toBeGreaterThan(0);
    expect(mocks.store.get(jobPath)).toMatchObject({ status: 'COMPLETED' });
  });

  it('teiSourceMetadata turns missing header fields into null rather than undefined', () => {
    const metadata = teiSourceMetadata(parseTei('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body/></text></TEI>'));
    expect(firestoreProblems(metadata)).toEqual([]);
    expect(metadata).toMatchObject({ title: null, abstract: null, doi: null, year: null, journal: null, authors: [], keywords: [] });
  });

  it('registers Markdown, TEI and structured sections with lineage and recorded provenance', async () => {
    seed();
    mocks.fulltext.mockResolvedValue(tei);

    await worker.processJob(jobId);

    const registered = mocks.registerArtifact.mock.calls.map(([input]) => input);
    expect(registered.map((input) => input.kind)).toEqual(['FULLTEXT_MARKDOWN', 'GROBID_TEI', 'STRUCTURED_SECTIONS']);
    const [markdownArtifact, teiArtifact, sectionsArtifact] = registered;
    expect(markdownArtifact.provenance).toEqual({
      producer: { type: 'GROBID', name: 'GROBID', version: '0.9.1', model: null, promptVersions: null }, parserVersion: 'slr-tei-parser/1',
    });
    expect(teiArtifact.provenance.producer.version).toBe('0.9.1');
    expect(sectionsArtifact).toMatchObject({
      sourceArtifactId: teiArtifact.artifactId, processingRunId: teiArtifact.processingRunId, contentType: 'application/json', deliveryType: 'authenticated',
      provenance: { producer: { type: 'SYSTEM_DERIVED', name: 'slr-tei-parser' }, parserVersion: 'slr-tei-parser/1' },
    });

    // The published sections must index the exact Markdown that was uploaded, end to end.
    const [sectionsBuffer, sectionsOptions] = mocks.upload.mock.calls[2];
    expect(sectionsOptions).toMatchObject({ public_id: 'structured-sections', format: 'json', type: 'authenticated', overwrite: false });
    expect(sectionsArtifact.checksum).toBe(createHash('sha256').update(sectionsBuffer as Buffer).digest('hex'));
    const sections = JSON.parse((sectionsBuffer as Buffer).toString('utf8'));
    const uploadedMarkdown = (mocks.upload.mock.calls[0][0] as Buffer).toString('utf8');
    expect(sections.alignment).toEqual({ status: 'COMPLETE', unaligned: 0 });
    expect(sections.source).toMatchObject({ workId: 'work-test', teiArtifactId: teiArtifact.artifactId, markdownArtifactId: markdownArtifact.artifactId });
    const paragraphs = sections.sections.flatMap((section: any) => section.paragraphs);
    expect(paragraphs.length).toBeGreaterThan(0);
    for (const paragraph of paragraphs) expect(uploadedMarkdown.slice(paragraph.markdownRange.start, paragraph.markdownRange.end)).toBe(paragraph.text);
  });

  it('records a null GROBID version when it cannot be read, without failing the job', async () => {
    seed();
    mocks.fulltext.mockResolvedValue(tei);
    mocks.version.mockRejectedValue(new Error('version endpoint down'));

    await worker.processJob(jobId);

    expect(mocks.registerArtifact.mock.calls[0][0].provenance.producer.version).toBeNull();
    expect(mocks.store.get(jobPath)).toMatchObject({ status: 'COMPLETED' });
  });

  it('still completes the job when structured sections cannot be published', async () => {
    seed();
    mocks.fulltext.mockResolvedValue(tei);
    mocks.upload.mockImplementation(async (_buffer: Buffer, options: { public_id: string }) => {
      if (options.public_id === 'structured-sections') throw new Error('cloudinary rejected sections');
      return { public_id: options.public_id, secure_url: `https://res.cloudinary.com/new/${options.public_id}`, type: 'authenticated' };
    });

    await worker.processJob(jobId);

    expect(mocks.store.get(jobPath)).toMatchObject({ status: 'COMPLETED' });
    expect(mocks.store.get(paperPath)!.pdf).toMatchObject({ processingStatus: 'COMPLETED' });
    expect(mocks.registerArtifact.mock.calls.map(([input]) => input.kind)).toEqual(['FULLTEXT_MARKDOWN', 'GROBID_TEI']);
  });

  it('keeps an explicit title when it was not provisional (fill-only merge)', async () => {
    seed({ pdf: { provisionalTitle: false } });
    mocks.fulltext.mockResolvedValue(tei);

    await worker.processJob(jobId);

    const merged = parsePaperMetadata((mocks.upload.mock.calls[0][0] as Buffer).toString('utf8'));
    expect(merged.title).toBe(`file ${counter}`);
    expect(merged.doi).toBe('10.1234/jes.2023.001');
  });

  it('marks a superseded job completed without touching the paper', async () => {
    seed({ pdf: { storagePath: `${folder}/another.pdf` } });
    const before = JSON.stringify(mocks.store.get(paperPath));

    await worker.processJob(jobId);

    expect(mocks.fulltext).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.store.get(paperPath))).toBe(before);
    expect(mocks.store.get(jobPath)).toMatchObject({ status: 'COMPLETED', lastError: { code: 'SUPERSEDED' } });
  });

  it('reschedules a retryable failure with backoff and keeps the paper PENDING', async () => {
    seed();
    mocks.fulltext.mockRejectedValue(new PdfProcessingError('GROBID_BUSY', 'busy', true));

    const startedAt = Date.now();
    await worker.processJob(jobId);

    const job = mocks.store.get(jobPath)!;
    expect(job).toMatchObject({ status: 'PENDING', attempts: 1, lastError: { code: 'GROBID_BUSY', retryable: true } });
    expect(Date.parse(job.nextAttemptAt)).toBeGreaterThanOrEqual(startedAt + 29_000);
    expect(mocks.store.get(paperPath)!.pdf).toMatchObject({
      processingStatus: 'PENDING',
      processingError: { code: 'GROBID_BUSY' },
    });
    expect(mocks.upload).not.toHaveBeenCalled();

    // Not due yet: another attempt right now is a no-op
    mocks.fulltext.mockClear();
    await worker.processJob(jobId);
    expect(mocks.fulltext).not.toHaveBeenCalled();
  });

  it('keeps the job pending without using attempts when GROBID is offline, then completes after recovery', async () => {
    seed({ job: { attempts: 2 } });
    mocks.alive.mockResolvedValueOnce(false).mockResolvedValue(true);
    mocks.fulltext.mockResolvedValue(tei);

    await worker.processJob(jobId);

    expect(mocks.store.get(jobPath)).toMatchObject({
      status: 'PENDING',
      attempts: 2,
      lastError: { code: 'GROBID_UNAVAILABLE', retryable: true },
    });
    expect(mocks.store.get(paperPath)!.pdf).toMatchObject({ processingStatus: 'PENDING' });
    expect(mocks.axiosGet).not.toHaveBeenCalled();

    mocks.store.get(jobPath)!.nextAttemptAt = new Date(Date.now() - 1000).toISOString();
    await worker.processJob(jobId);

    expect(mocks.store.get(jobPath)).toMatchObject({ status: 'COMPLETED', attempts: 3 });
    expect(mocks.store.get(jobPath)!.lastError).toBeUndefined();
    expect(mocks.store.get(paperPath)!.pdf).toMatchObject({ processingStatus: 'COMPLETED' });
  });

  it('does not exhaust attempts when GROBID refuses a request after passing the health check', async () => {
    seed({ job: { attempts: 2 } });
    mocks.fulltext.mockRejectedValue(new PdfProcessingError('GROBID_UNAVAILABLE', 'GROBID service is unreachable', true));

    await worker.processJob(jobId);

    expect(mocks.store.get(jobPath)).toMatchObject({
      status: 'PENDING',
      attempts: 2,
      lastError: { code: 'GROBID_UNAVAILABLE', retryable: true },
    });
    expect(mocks.store.get(paperPath)!.pdf).toMatchObject({ processingStatus: 'PENDING' });
  });

  it('fails permanently on a terminal error', async () => {
    seed();
    mocks.fulltext.mockResolvedValue('<html>not tei</html>');

    await worker.processJob(jobId);

    expect(mocks.store.get(jobPath)).toMatchObject({ status: 'FAILED', lastError: { code: 'MALFORMED_TEI', retryable: false } });
    expect(mocks.store.get(paperPath)!.pdf).toMatchObject({
      processingStatus: 'FAILED',
      processingError: { code: 'MALFORMED_TEI' },
    });
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('fails permanently when retries are exhausted', async () => {
    seed({ job: { attempts: 2 } });
    mocks.fulltext.mockRejectedValue(new PdfProcessingError('GROBID_TIMEOUT', 'timeout', true));

    await worker.processJob(jobId);

    expect(mocks.store.get(jobPath)).toMatchObject({ status: 'FAILED', attempts: 3 });
    expect(mocks.store.get(paperPath)!.pdf).toMatchObject({ processingStatus: 'FAILED', processingError: { code: 'GROBID_TIMEOUT' } });
  });

  it('treats a missing PDF in storage as terminal and unexpected errors as retryable', async () => {
    seed();
    mocks.axiosGet.mockImplementation(async (url: string) => {
      if (url.endsWith('.md')) return { data: serializePaperMetadata(bibliography) };
      throw Object.assign(new Error('Not found'), { response: { status: 404 } });
    });
    await worker.processJob(jobId);
    expect(mocks.store.get(jobPath)).toMatchObject({ status: 'FAILED', lastError: { code: 'PDF_NOT_FOUND' } });

    seed();
    mocks.axiosGet.mockImplementation(async (url: string) =>
      url.endsWith('.md') ? { data: serializePaperMetadata(bibliography) } : { data: Buffer.from('%PDF-1.7 fake') });
    mocks.fulltext.mockRejectedValue(new Error('kaboom'));
    await worker.processJob(jobId);
    expect(mocks.store.get(jobPath)).toMatchObject({ status: 'PENDING', lastError: { code: 'INTERNAL', retryable: true } });
  });

  it('takes over a job whose lease expired but not one still leased', async () => {
    seed({ job: { status: 'PROCESSING', attempts: 1, leaseUntil: new Date(Date.now() + 60_000).toISOString() } });
    mocks.fulltext.mockResolvedValue(tei);
    await worker.processJob(jobId);
    expect(mocks.fulltext).not.toHaveBeenCalled();

    seed({ job: { status: 'PROCESSING', attempts: 1, leaseUntil: new Date(Date.now() - 1000).toISOString() } });
    await worker.processJob(jobId);
    expect(mocks.fulltext).toHaveBeenCalledTimes(1);
    expect(mocks.store.get(jobPath)).toMatchObject({ status: 'COMPLETED', attempts: 2 });
  });

  it('does not publish a stale result after the same PDF is queued again', async () => {
    seed();
    let release!: (value: string) => void;
    mocks.fulltext.mockReturnValue(new Promise<string>((resolve) => { release = resolve; }));
    const processing = worker.processJob(jobId);
    await vi.waitFor(() => expect(mocks.fulltext).toHaveBeenCalledTimes(1));

    // A retry replaces the deterministic job id while the first GROBID call is in flight.
    Object.assign(mocks.store.get(jobPath)!, { status: 'PENDING', claimToken: undefined, attempts: 0 });
    mocks.store.get(paperPath)!.pdf.processingStatus = 'PENDING';
    release(tei);
    await processing;

    const outputPublicId = mocks.upload.mock.calls[0][1].public_id;
    expect(outputPublicId).toContain('/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/processing/');
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.store.get(paperPath)!.metadataFile.publicId).toBe(mdId);
    expect(mocks.store.get(paperPath)!.pdf.processingStatus).toBe('PENDING');
    expect(mocks.store.get(jobPath)!.status).toBe('PENDING');
  });

  it('does not start in the test environment', () => {
    worker.start();
    worker.kick(jobId);
    expect(mocks.fulltext).not.toHaveBeenCalled();
  });
  describe('with PAPER_BIBLIOGRAPHY_INLINE on', () => {
    beforeEach(() => { env.PAPER_BIBLIOGRAPHY_INLINE = true; });
    afterEach(() => { env.PAPER_BIBLIOGRAPHY_INLINE = false; });

    it('writes GROBID bibliography inline inside the fenced update (provisional title replaced)', async () => {
      seed();
      Object.assign(mocks.store.get(paperPath)!, { ...bibliography, title: 'file' });
      mocks.fulltext.mockResolvedValue(tei);
      await worker.processJob(jobId);
      const paper = mocks.store.get(paperPath)!;
      expect(paper.title).toBe('Automating Systematic Literature Reviews with Machine Learning');
      expect(paper.doi).toBe('10.1234/jes.2023.001');
      expect(paper.year).toBe(2023);
      expect(paper.authors.map((a: { name: string }) => a.name)).toEqual(['Alice B Nguyen', 'Bob Tran']);
    });

    it('keeps a non-provisional inline title (user edit wins) and fills only missing fields', async () => {
      seed({ pdf: { provisionalTitle: false } });
      Object.assign(mocks.store.get(paperPath)!, { ...bibliography, title: 'My edited title' });
      mocks.fulltext.mockResolvedValue(tei);
      await worker.processJob(jobId);
      const paper = mocks.store.get(paperPath)!;
      expect(paper.title).toBe('My edited title');
      expect(paper.year).toBe(2023);
    });

    it('does not add inline bibliography to a legacy doc that has none', async () => {
      seed();
      mocks.fulltext.mockResolvedValue(tei);
      await worker.processJob(jobId);
      expect(mocks.store.get(paperPath)).not.toHaveProperty('title');
    });
  });
});
