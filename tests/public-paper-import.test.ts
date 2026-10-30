import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  destroy: vi.fn(),
  set: vi.fn(),
  verify: vi.fn(),
  enqueue: vi.fn(),
  processHeader: vi.fn(),
  processFulltext: vi.fn(),
  resolveWork: vi.fn(),
  registerArtifact: vi.fn(),
  getStorageLocation: vi.fn(),
  findReadyArtifactByChecksum: vi.fn(),
  downloadPdf: vi.fn(),
}));

vi.mock('../src/modules/research-repository/research-repository.service.js', () => ({
  researchRepository: {
    resolveOrCreateWork: mocks.resolveWork,
    registerArtifact: mocks.registerArtifact,
    getStorageLocation: mocks.getStorageLocation,
    findReadyArtifactByChecksum: mocks.findReadyArtifactByChecksum,
  },
}));

vi.mock('../src/config/firebase.js', () => ({
  db: {
    collection: () => ({
      where: () => ({
        limit: () => ({ get: vi.fn().mockResolvedValue({ docs: [] }) }),
      }),
      doc: () => ({
        id: 'paper-pub-1',
        set: mocks.set,
        get: vi.fn().mockResolvedValue({ exists: true, data: () => ({ name: 'Test Project 1' }) }),
        collection: () => ({
          doc: () => ({ id: 'paper-pub-1', set: mocks.set }),
        }),
      }),
      get: vi.fn().mockResolvedValue({
        docs: [
          {
            id: 'proj-1',
            data: () => ({ name: 'Test Project 1', description: 'Desc 1', status: 'ACTIVE' }),
          },
          {
            id: 'proj-archived',
            data: () => ({ name: 'Archived Project', status: 'ARCHIVED' }),
          },
        ],
      }),
    }),
  },
}));

vi.mock('../src/config/cloudinary.js', () => ({
  cloudinary: {
    url: (id: string) => `https://res.cloudinary.com/test/raw/upload/${id}`,
    utils: { private_download_url: (id: string) => `https://private.example/${id}` },
  },
  uploadToCloudinary: mocks.upload,
  deleteFromCloudinary: mocks.destroy,
  createUploadSignature: vi.fn().mockImplementation((opts: any) => ({
    signature: 'mock-signature-12345',
    timestamp: 1700000000,
    apiKey: 'mock-key',
    cloudName: 'mock-cloud',
    folder: opts.folder,
    publicId: opts.publicId,
    type: opts.deliveryType,
    uploadUrl: 'https://api.cloudinary.com/v1_1/mock-cloud/raw/upload',
  })),
}));

vi.mock('../src/modules/grobid/grobid.service.js', () => ({
  GrobidService: class {
    processHeader = mocks.processHeader;
    processFulltext = mocks.processFulltext;
  },
}));

vi.mock('../src/modules/papers/paper-assets.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/modules/papers/paper-assets.js')>()),
  verifyPaperPdfAsset: mocks.verify,
}));

vi.mock('../src/modules/pdf-processing/pdf-processing.service.js', () => ({
  tryEnqueuePdfProcessing: mocks.enqueue,
}));
vi.mock('../src/modules/pdf-processing/pdf-download.js', () => ({ downloadPaperPdf: mocks.downloadPdf }));

import publicPaperImportRoutes from '../src/modules/paper-import/public-paper-import.routes.js';
import { env } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import * as paperAssets from '../src/modules/papers/paper-assets.js';

const TEST_API_KEY = 'test-public-upload-api-key-12345';

describe('Public Paper Import API (/api/public/papers/upload-pdf)', () => {
  let app: express.Express;

  beforeAll(() => {
    // Explicitly configure API key for CI environments without .env
    (env as any).PUBLIC_UPLOAD_API_KEY = TEST_API_KEY;
    process.env.PUBLIC_UPLOAD_API_KEY = TEST_API_KEY;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.set.mockResolvedValue(undefined);
    mocks.resolveWork.mockResolvedValue({ workId: 'work-test', created: true });
    mocks.registerArtifact.mockResolvedValue('artifact-test');
    mocks.getStorageLocation.mockResolvedValue('j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test');
    mocks.findReadyArtifactByChecksum.mockResolvedValue(null);
    mocks.downloadPdf.mockResolvedValue(Buffer.from('%PDF-1.4 direct upload'));
    mocks.destroy.mockResolvedValue({ result: 'ok' });
    mocks.verify.mockImplementation(async (_projectId: string, _baseName: string, publicId: string) => ({
      publicId,
      url: `https://res.cloudinary.com/test/raw/upload/${publicId}`,
      bytes: 2048,
      deliveryType: publicId.includes('/repository/staging/') ? 'authenticated' : 'upload',
    }));
    mocks.enqueue.mockResolvedValue({ jobId: 'proj__paper', status: 'PENDING' });
    mocks.upload
      .mockResolvedValueOnce({ public_id: 'slr-system/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/originals/file.pdf', secure_url: 'https://res.cloudinary.com/test.pdf' })
      .mockResolvedValueOnce({ public_id: 'slr-system/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/metadata/file.md', secure_url: 'https://res.cloudinary.com/test.md' });

    app = express();
    app.use(express.json());
    app.use('/api/public/papers', publicPaperImportRoutes);
    app.use(errorHandler);
  });


  it('returns active projects list with X-API-Key', async () => {
    const res = await request(app)
      .get('/api/public/papers/projects')
      .set('X-API-Key', TEST_API_KEY);

    if (res.status !== 200) {
      console.log('STATUS:', res.status, 'BODY:', JSON.stringify(res.body));
    }
    expect(res.status).toBe(200);
    expect(res.body.isSuccess).toBe(true);
    expect(res.body.data).toEqual([
      {
        id: 'proj-1',
        name: 'Test Project 1',
        description: 'Desc 1',
        status: 'ACTIVE',
        createdAt: null,
      },
    ]);
  });

  it('rejects without X-API-Key with 401', async () => {
    const res = await request(app)
      .post('/api/public/papers/upload-pdf')
      .field('projectId', 'proj-1')
      .attach('file', Buffer.from('%PDF-1.4 test'), 'test.pdf');

    expect(res.status).toBe(401);
  });

  it('rejects with wrong X-API-Key with 401', async () => {
    const res = await request(app)
      .post('/api/public/papers/upload-pdf')
      .set('X-API-Key', 'wrong-api-key-that-does-not-match')
      .field('projectId', 'proj-1')
      .attach('file', Buffer.from('%PDF-1.4 test'), 'test.pdf');

    expect(res.status).toBe(401);
  });

  it('rejects missing projectId with 400', async () => {
    const res = await request(app)
      .post('/api/public/papers/upload-pdf')
      .set('X-API-Key', TEST_API_KEY)
      .attach('file', Buffer.from('%PDF-1.4 test'), 'test.pdf');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PROJECT_ID_REQUIRED');
  });

  it('rejects non-pdf file with 400', async () => {
    const res = await request(app)
      .post('/api/public/papers/upload-pdf')
      .set('X-API-Key', TEST_API_KEY)
      .field('projectId', 'proj-1')
      .attach('file', Buffer.from('hello world'), 'notes.txt');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
  });

  it('successfully uploads PDF and paired MD with [projectId][name][date] naming to Cloudinary', async () => {
    const res = await request(app)
      .post('/api/public/papers/upload-pdf')
      .set('X-API-Key', TEST_API_KEY)
      .field('projectId', 'proj-test')
      .attach('file', Buffer.from('%PDF-1.4 mock paper content'), 'Machine_Learning_2026.pdf');

    expect(res.status).toBe(201);
    expect(res.body.isSuccess).toBe(true);
    expect(res.body.data.importedRecords).toBe(1);
    expect(res.body.data.importedPaperIds).toEqual(['paper-pub-1']);
    expect(res.body.data.processing).toEqual({ jobId: 'proj__paper', status: 'PENDING' });
    expect(res.body.data.fullTextMarkdownUrl).toBe('/api/projects/proj-test/papers/paper-pub-1/fulltext-markdown');
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.processHeader).not.toHaveBeenCalled();

    // Check Cloudinary uploads
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    const pdfUploadOptions = mocks.upload.mock.calls[0][1];
    const mdUploadOptions = mocks.upload.mock.calls[1][1];

    expect(pdfUploadOptions.folder).toBe('slr-system/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/originals');
    expect(mdUploadOptions.folder).toBe('slr-system/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/metadata');
    expect(pdfUploadOptions.type).toBe('authenticated');
    expect(mdUploadOptions.type).toBe('authenticated');
    expect(pdfUploadOptions.public_id).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    expect(mdUploadOptions.public_id).toMatch(/^[0-9a-f-]{36}\.md$/);
  });

  it('generates direct upload signature with /upload-signature', async () => {
    const res = await request(app)
      .post('/api/public/papers/upload-signature')
      .set('X-API-Key', TEST_API_KEY)
      .send({
        projectId: 'proj-1',
        fileName: 'Deep_Learning_Survey.pdf',
      });

    expect(res.status).toBe(200);
    expect(res.body.isSuccess).toBe(true);
    expect(res.body.data.signature).toBe('mock-signature-12345');
    expect(res.body.data.folder).toBe('slr-system/repository/staging/proj-1');
    expect(res.body.data.type).toBe('authenticated');
    expect(res.body.data.uploadUrl).toBe('https://api.cloudinary.com/v1_1/mock-cloud/raw/upload');
  });

  it('finalizes direct upload, verifies the asset and queues background processing', async () => {
    mocks.upload
      .mockResolvedValueOnce({
      public_id: 'slr-system/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/originals/file.pdf',
      secure_url: 'https://res.cloudinary.com/test.pdf',
    })
      .mockResolvedValueOnce({
      public_id: 'slr-system/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/metadata/file.md',
      secure_url: 'https://res.cloudinary.com/test.md',
    });
    const publicId = 'slr-system/projects/proj-1/papers/[proj-1][Deep_Learning][20261009].pdf';

    const res = await request(app)
      .post('/api/public/papers/finalize-upload')
      .set('X-API-Key', TEST_API_KEY)
      .send({
        projectId: 'proj-1',
        baseName: '[proj-1][Deep_Learning][20261009]',
        publicId,
        secureUrl: 'https://evil.example/not-cloudinary.pdf',
        fileName: 'Deep_Learning.pdf',
        bytes: 1048576,
        metadata: {
          title: 'Deep Learning Direct Title',
          doi: '10.1000/182',
          authors: ['Alice Smith', 'Bob Jones'],
          year: 2026,
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.isSuccess).toBe(true);
    expect(res.body.data.importedRecords).toBe(1);
    expect(res.body.data.importedPaperIds).toEqual(['paper-pub-1']);
    expect(res.body.data.processing).toEqual({ jobId: 'proj__paper', status: 'PENDING' });
    expect(res.body.data.fullTextMarkdownUrl).toBe('/api/projects/proj-1/papers/paper-pub-1/fulltext-markdown');

    expect(mocks.verify).toHaveBeenCalledWith('proj-1', '[proj-1][Deep_Learning][20261009]', publicId);
    expect(mocks.enqueue).toHaveBeenCalledWith('proj-1', 'paper-pub-1', expect.stringContaining('/repository/j/'));
    // The client supplied URL is never stored; the server computed one is.
    const stored = mocks.set.mock.calls[0][0];
    expect(stored.pdf.url).toContain('https://private.example/');
    expect(stored.pdf.processingStatus).toBe('PENDING');
    expect(stored.pdfUrl).not.toContain('evil.example');
    expect(mocks.processHeader).not.toHaveBeenCalled();
    expect(mocks.processFulltext).not.toHaveBeenCalled();
  });

  it('marks the title provisional when finalize has no metadata title', async () => {
    mocks.upload.mockReset();
    mocks.upload
      .mockResolvedValueOnce({ public_id: 'slr-system/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/originals/file.pdf', secure_url: 'https://res.cloudinary.com/test.pdf' })
      .mockResolvedValueOnce({ public_id: 'slr-system/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/metadata/file.md', secure_url: 'https://res.cloudinary.com/test.md' });
    const res = await request(app)
      .post('/api/public/papers/finalize-upload')
      .set('X-API-Key', TEST_API_KEY)
      .send({
        projectId: 'proj-1',
        baseName: '[proj-1][Deep_Learning][20261009]',
        publicId: 'slr-system/projects/proj-1/papers/[proj-1][Deep_Learning][20261009].pdf',
        secureUrl: 'https://res.cloudinary.com/test.pdf',
        fileName: 'Deep_Learning.pdf',
      });

    expect(res.status).toBe(201);
    expect(mocks.set.mock.calls[0][0].pdf.provisionalTitle).toBe(true);
  });

  it('rejects finalize when the publicId does not match the signed upload target', async () => {
    mocks.verify.mockImplementation((...args: Parameters<typeof paperAssets.verifyPaperPdfAsset>) =>
      vi.importActual<typeof import('../src/modules/papers/paper-assets.js')>('../src/modules/papers/paper-assets.js')
        .then((actual) => actual.verifyPaperPdfAsset(...args)));

    const res = await request(app)
      .post('/api/public/papers/finalize-upload')
      .set('X-API-Key', TEST_API_KEY)
      .send({
        projectId: 'proj-1',
        baseName: '[proj-1][Deep_Learning][20261009]',
        publicId: 'slr-system/projects/other-project/papers/[proj-1][Deep_Learning][20261009].pdf',
        secureUrl: 'https://res.cloudinary.com/test.pdf',
        fileName: 'Deep_Learning.pdf',
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_ASSET');
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('rejects a proxy upload whose content is not a PDF', async () => {
    const res = await request(app)
      .post('/api/public/papers/upload-pdf')
      .set('X-API-Key', TEST_API_KEY)
      .field('projectId', 'proj-test')
      .attach('file', Buffer.from('this is not a pdf'), 'fake.pdf');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_PDF');
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
