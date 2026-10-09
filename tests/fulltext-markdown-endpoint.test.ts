import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../src/shared/types/common.types.js';

const mocks = vi.hoisted(() => ({ getPaper: vi.fn() }));

vi.mock('../src/config/firebase.js', () => ({
  db: {
    collection: () => ({
      doc: () => ({ collection: () => ({ doc: () => ({ get: mocks.getPaper }) }) }),
    }),
  },
}));
vi.mock('../src/modules/papers/papers.service.js', () => ({ PapersService: class {} }));
vi.mock('../src/modules/pdf-processing/pdf-processing.service.js', () => ({ tryEnqueuePdfProcessing: vi.fn() }));

import { PapersController } from '../src/modules/papers/papers.controller.js';

const req = { params: { projectId: 'project-1', paperId: 'paper-1' } } as unknown as AuthenticatedRequest;
const markdownUrl = 'https://res.cloudinary.com/test/raw/upload/v2/project-1__fulltext.md';

function response() {
  return {
    set: vi.fn().mockReturnThis(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    redirect: vi.fn().mockReturnThis(),
  } as unknown as Response;
}

function paper(status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED', fullText = status === 'COMPLETED') {
  return {
    pdf: {
      storagePath: 'project-1/paper-1.pdf',
      processingStatus: status,
      processingError: status === 'FAILED' ? { code: 'GROBID_TIMEOUT', message: 'Timed out' } : null,
      fullText: fullText ? { status: 'COMPLETED' } : null,
    },
    metadataFile: { url: status === 'COMPLETED' ? markdownUrl : 'https://res.cloudinary.com/test/initial.md' },
  };
}

describe('GET paper full-text Markdown', () => {
  const controller = new PapersController();
  const next = vi.fn() as NextFunction;

  beforeEach(() => vi.clearAllMocks());

  it('returns 202 while GROBID is processing and never redirects to initial metadata', async () => {
    mocks.getPaper.mockResolvedValue({ exists: true, data: () => paper('PROCESSING') });
    const res = response();

    await controller.getFullTextMarkdown(req, res, next);

    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.set).toHaveBeenCalledWith('Retry-After', '10');
    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it('redirects to the current Cloudinary asset after extraction completes', async () => {
    mocks.getPaper.mockResolvedValue({ exists: true, data: () => paper('COMPLETED') });
    const res = response();

    await controller.getFullTextMarkdown(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith(303, markdownUrl);
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(next).not.toHaveBeenCalled();
  });

  it('reports extraction failure or legacy metadata without exposing the provisional URL', async () => {
    for (const candidate of [paper('FAILED'), paper('COMPLETED', false)]) {
      mocks.getPaper.mockResolvedValue({ exists: true, data: () => candidate });
      const res = response();
      await controller.getFullTextMarkdown(req, res, next);
      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.redirect).not.toHaveBeenCalled();
    }
    expect(next).not.toHaveBeenCalled();
  });
});
