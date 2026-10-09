import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  destroy: vi.fn(),
  set: vi.fn(),
}));

vi.mock('../src/config/firebase.js', () => ({
  db: {
    collection: () => ({
      doc: () => ({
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
  cloudinary: { url: (id: string) => `https://res.cloudinary.com/test/raw/upload/${id}` },
  uploadToCloudinary: mocks.upload,
  deleteFromCloudinary: mocks.destroy,
  createUploadSignature: vi.fn().mockImplementation((opts: any) => ({
    signature: 'mock-signature-12345',
    timestamp: 1700000000,
    apiKey: 'mock-key',
    cloudName: 'mock-cloud',
    folder: opts.folder,
    publicId: opts.publicId,
    uploadUrl: 'https://api.cloudinary.com/v1_1/mock-cloud/raw/upload',
  })),
}));

vi.mock('../src/modules/grobid/grobid.service.js', () => ({
  GrobidService: class {
    async processHeader() {
      return {
        title: 'Extracted Title from GROBID',
        abstract: 'Sample Abstract',
        authors: ['Author One'],
        doi: '10.1000/182',
      };
    }
  },
}));

import publicPaperImportRoutes from '../src/modules/paper-import/public-paper-import.routes.js';
import { env } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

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
    mocks.destroy.mockResolvedValue({ result: 'ok' });
    mocks.upload
      .mockResolvedValueOnce({ public_id: 'slr-system/projects/proj-test/papers/[proj-test][test][20261009].pdf', secure_url: 'https://res.cloudinary.com/test.pdf' })
      .mockResolvedValueOnce({ public_id: 'slr-system/projects/proj-test/papers/[proj-test][test][20261009].md', secure_url: 'https://res.cloudinary.com/test.md' });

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

    // Check Cloudinary uploads
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    const pdfUploadOptions = mocks.upload.mock.calls[0][1];
    const mdUploadOptions = mocks.upload.mock.calls[1][1];

    expect(pdfUploadOptions.folder).toBe('slr-system/projects/proj-test/papers');
    expect(mdUploadOptions.folder).toBe('slr-system/projects/proj-test/papers');

    // Matches [id project][name file][date up].*
    expect(pdfUploadOptions.public_id).toMatch(/^\[proj-test\]\[Machine_Learning_2026\]\[\d+T\d+Z\]\.pdf$/);
    expect(mdUploadOptions.public_id).toMatch(/^\[proj-test\]\[Machine_Learning_2026\]\[\d+T\d+Z\]\.md$/);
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
    expect(res.body.data.folder).toBe('slr-system/projects/proj-1/papers');
    expect(res.body.data.uploadUrl).toBe('https://api.cloudinary.com/v1_1/mock-cloud/raw/upload');
  });

  it('finalizes direct upload and imports paper with /finalize-upload', async () => {
    mocks.upload.mockResolvedValueOnce({
      public_id: 'slr-system/projects/proj-1/papers/[proj-1][test][20261009].md',
      secure_url: 'https://res.cloudinary.com/test.md',
    });

    const res = await request(app)
      .post('/api/public/papers/finalize-upload')
      .set('X-API-Key', TEST_API_KEY)
      .send({
        projectId: 'proj-1',
        baseName: '[proj-1][Deep_Learning][20261009]',
        publicId: 'slr-system/projects/proj-1/papers/[proj-1][Deep_Learning][20261009].pdf',
        secureUrl: 'https://res.cloudinary.com/test.pdf',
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
  });
});
