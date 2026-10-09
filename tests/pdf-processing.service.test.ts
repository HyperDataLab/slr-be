import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  store: new Map<string, Record<string, any>>(),
  kick: vi.fn(),
  failCommit: false,
}));

vi.mock('../src/config/firebase.js', () => {
  const ref = (path: string): any => ({
    path,
    collection: (name: string) => collection(`${path}/${name}`),
    get: async () => snapshot(path),
  });
  const collection = (path: string): any => ({ doc: (id: string) => ref(`${path}/${id}`) });
  const snapshot = (path: string) => ({
    exists: mocks.store.has(path),
    data: () => structuredClone(mocks.store.get(path)),
  });
  return {
    db: {
      collection,
      runTransaction: async (fn: (tx: any) => Promise<unknown>) => {
        const writes: Array<() => void> = [];
        const result = await fn({
          get: (doc: { path: string }) => snapshot(doc.path),
          set: (doc: { path: string }, data: Record<string, unknown>) => writes.push(() => {
            mocks.store.set(doc.path, structuredClone(data));
          }),
          update: (doc: { path: string }, patch: Record<string, unknown>) => writes.push(() => {
            const current = mocks.store.get(doc.path)!;
            for (const [key, value] of Object.entries(patch)) {
              const parts = key.split('.');
              let target = current;
              for (const part of parts.slice(0, -1)) target = target[part];
              target[parts.at(-1)!] = value;
            }
          }),
        });
        if (mocks.failCommit) throw new Error('Firestore commit failed');
        writes.forEach((write) => write());
        return result;
      },
    },
  };
});

vi.mock('../src/modules/pdf-processing/pdf-processing.worker.js', () => ({
  pdfProcessingWorker: { kick: mocks.kick },
}));

import { enqueuePdfProcessing, tryEnqueuePdfProcessing } from '../src/modules/pdf-processing/pdf-processing.service.js';

const paperPath = 'projects/project-1/papers/paper-1';
const jobPath = 'pdfProcessingJobs/project-1__paper-1';
const pdfPublicId = 'slr-system/projects/project-1/papers/paper.pdf';

describe('PDF processing enqueue', () => {
  beforeEach(() => {
    mocks.store.clear();
    mocks.kick.mockClear();
    mocks.failCommit = false;
    mocks.store.set(paperPath, { pdf: { storagePath: pdfPublicId, processingStatus: 'FAILED' } });
  });

  it('commits the job and paper status together before kicking the worker', async () => {
    const ticket = await enqueuePdfProcessing('project-1', 'paper-1', pdfPublicId);
    expect(ticket).toEqual({ jobId: 'project-1__paper-1', status: 'PENDING' });
    expect(mocks.store.get(jobPath)).toMatchObject({ pdfPublicId, status: 'PENDING' });
    expect(mocks.store.get(paperPath)!.pdf).toMatchObject({
      processingStatus: 'PENDING', processingJobId: ticket.jobId, processingError: null,
    });
    expect(mocks.kick).toHaveBeenCalledOnce();
  });

  it('does not report upload success or leave a pending paper when commit fails', async () => {
    mocks.failCommit = true;
    await expect(tryEnqueuePdfProcessing('project-1', 'paper-1', pdfPublicId)).rejects.toThrow('Firestore commit failed');
    expect(mocks.store.has(jobPath)).toBe(false);
    expect(mocks.store.get(paperPath)!.pdf.processingStatus).toBe('FAILED');
    expect(mocks.kick).not.toHaveBeenCalled();
  });

  it('does not queue a PDF replaced between upload and enqueue', async () => {
    await expect(enqueuePdfProcessing('project-1', 'paper-1', 'older.pdf')).rejects.toMatchObject({ code: 'PDF_REPLACED' });
    expect(mocks.store.has(jobPath)).toBe(false);
    expect(mocks.kick).not.toHaveBeenCalled();
  });
});
