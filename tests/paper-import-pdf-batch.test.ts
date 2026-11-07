import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

const mocks = vi.hoisted(() => ({
  createPaper: vi.fn(),
  enqueue: vi.fn(),
  batchSet: vi.fn(),
}));

vi.mock('../src/config/firebase.js', () => ({
  db: {
    collection: () => ({
      doc: () => ({
        collection: () => ({
          doc: () => ({ id: 'batch-1', set: mocks.batchSet }),
        }),
      }),
    }),
  },
}));

vi.mock('../src/config/cloudinary.js', () => ({
  cloudinary: { url: (id: string) => `https://res.cloudinary.com/test/raw/upload/${id}` },
  uploadToCloudinary: vi.fn(),
  deleteFromCloudinary: vi.fn(),
}));

vi.mock('../src/middleware/auth.middleware.js', () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.user = { uid: 'lecturer-1', roles: ['USER'] }; next(); },
}));

vi.mock('../src/middleware/role.middleware.js', () => ({
  requireProjectRole: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../src/modules/papers/papers.service.js', () => ({
  PapersService: class {
    createPaper = mocks.createPaper;
  },
}));

vi.mock('../src/modules/pdf-processing/pdf-processing.service.js', () => ({
  tryEnqueuePdfProcessing: mocks.enqueue,
}));

import paperImportRoutes from '../src/modules/paper-import/paper-import.routes.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { env } from '../src/config/env.js';

const pdf = (label: string) => Buffer.from(`%PDF-1.4 ${label}`);

const app = express();
app.use(express.json());
app.use('/api/papers', paperImportRoutes);
app.use(errorHandler);

describe('PDF batch import (/api/papers/import/pdf/batch)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    let counter = 0;
    mocks.createPaper.mockImplementation(async (_projectId: string, data: any) => ({
      id: `paper-${++counter}`,
      title: data.title,
      pdf: { storagePath: `path-${counter}` },
    }));
    mocks.enqueue.mockResolvedValue({ jobId: 'job', status: 'PENDING' });
    mocks.batchSet.mockResolvedValue(undefined);
  });

  it('imports multiple PDFs under one import batch', async () => {
    const res = await request(app)
      .post('/api/papers/import/pdf/batch').query({ projectId: 'proj-1' })
      .field('projectId', 'proj-1')
      .field('searchSourceId', 'src-1')
      .attach('files', pdf('a'), 'a.pdf')
      .attach('files', pdf('b'), 'b.pdf')
      .attach('files', pdf('c'), 'c.pdf');

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      importBatchId: 'batch-1',
      totalRecords: 3,
      importedRecords: 3,
      skippedRecords: 0,
      errors: [],
    });
    expect(res.body.data.items.map((item: any) => item.fileName)).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
    expect(mocks.createPaper).toHaveBeenCalledTimes(3);
    expect(mocks.createPaper.mock.calls[0][1]).toMatchObject({ source: 'PDF', sourceId: 'src-1', importBatchId: 'batch-1' });
    expect(mocks.enqueue).toHaveBeenCalledTimes(3);
    expect(mocks.batchSet).toHaveBeenCalledWith(expect.objectContaining({ id: 'batch-1', source: 'PDF', count: 3 }));
  });

  it('keeps importing the other files when one file is invalid', async () => {
    const res = await request(app)
      .post('/api/papers/import/pdf/batch').query({ projectId: 'proj-1' })
      .field('projectId', 'proj-1')
      .attach('files', pdf('ok'), 'ok.pdf')
      .attach('files', Buffer.from('not a pdf'), 'broken.pdf')
      .attach('files', pdf('notes'), 'notes.txt');

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ totalRecords: 3, importedRecords: 1, skippedRecords: 2 });
    expect(res.body.data.items[0]).toMatchObject({ fileName: 'ok.pdf', status: 'IMPORTED', paperId: 'paper-1' });
    expect(res.body.data.items[1]).toMatchObject({ fileName: 'broken.pdf', status: 'FAILED', errorCode: 'INVALID_PDF' });
    expect(res.body.data.items[2]).toMatchObject({ fileName: 'notes.txt', status: 'FAILED', errorCode: 'INVALID_FILE_TYPE' });
    expect(res.body.errors).toHaveLength(2);
  });

  it('hides unexpected storage errors behind a generic message', async () => {
    mocks.createPaper.mockRejectedValueOnce(new Error('cloudinary secret detail'));

    const res = await request(app)
      .post('/api/papers/import/pdf/batch').query({ projectId: 'proj-1' })
      .field('projectId', 'proj-1')
      .attach('files', pdf('a'), 'a.pdf');

    expect(res.status).toBe(400);
    expect(res.body.isSuccess).toBe(false);
    expect(res.body.data.items[0]).toMatchObject({ status: 'FAILED', error: 'Failed to import PDF', errorCode: 'IMPORT_FAILED' });
    expect(res.body.data.importBatchId).toBeNull();
    expect(mocks.batchSet).not.toHaveBeenCalled();
  });

  it('rejects more than 10 files with 400', async () => {
    let req = request(app).post('/api/papers/import/pdf/batch').query({ projectId: 'proj-1' }).field('projectId', 'proj-1');
    for (let i = 0; i < 11; i += 1) req = req.attach('files', pdf(String(i)), `p${i}.pdf`);
    const res = await req;

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOO_MANY_FILES');
    expect(mocks.createPaper).not.toHaveBeenCalled();
  });

  it('accepts a PDF larger than the old 10MB limit', async () => {
    const big = Buffer.alloc(11 * 1024 * 1024, 0x20);
    big.write('%PDF-1.4', 0);

    const res = await request(app)
      .post('/api/papers/import/pdf/batch').query({ projectId: 'proj-1' })
      .field('projectId', 'proj-1')
      .attach('files', big, 'big.pdf');

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ importedRecords: 1 });
  });

  it('rejects a file over the server-wide PDF limit with 400', async () => {
    const big = Buffer.alloc(env.PDF_PROCESSING_MAX_BYTES + 1, 0x20);
    big.write('%PDF-1.4', 0);

    const res = await request(app)
      .post('/api/papers/import/pdf/batch').query({ projectId: 'proj-1' })
      .field('projectId', 'proj-1')
      .attach('files', big, 'big.pdf');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
  });

  it('requires at least one file', async () => {
    const res = await request(app)
      .post('/api/papers/import/pdf/batch').query({ projectId: 'proj-1' })
      .field('projectId', 'proj-1');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('FILE_REQUIRED');
  });
});
