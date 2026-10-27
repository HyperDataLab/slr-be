import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  upload: vi.fn(),
  destroy: vi.fn(),
  resolveWork: vi.fn(),
  registerArtifact: vi.fn(),
  getStorageLocation: vi.fn(),
  findReadyArtifactByChecksum: vi.fn(),
  privateDownload: vi.fn((publicId: string) => `https://private.example/${publicId}`),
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
      doc: () => ({
        collection: () => ({
          doc: () => ({ id: 'paper-1', set: mocks.set }),
        }),
      }),
    }),
  },
}));
vi.mock('../src/config/cloudinary.js', () => ({
  cloudinary: {
    url: (id: string) => `https://res.cloudinary.com/test/raw/upload/${id}`,
    utils: { private_download_url: mocks.privateDownload },
  },
  uploadToCloudinary: mocks.upload,
  deleteFromCloudinary: mocks.destroy,
}));

import { env } from '../src/config/env.js';
import { PapersService } from '../src/modules/papers/papers.service.js';

describe('paper creation with Cloudinary assets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.set.mockResolvedValue(undefined);
    mocks.destroy.mockResolvedValue({ result: 'ok' });
    mocks.resolveWork.mockResolvedValue({ workId: 'work-test', created: true });
    mocks.registerArtifact.mockResolvedValue('artifact-test');
    mocks.getStorageLocation.mockResolvedValue('j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test');
    mocks.findReadyArtifactByChecksum.mockResolvedValue(null);
    mocks.upload
      .mockResolvedValueOnce({ public_id: 'folder/base.pdf', secure_url: 'https://example.com/base.pdf' })
      .mockResolvedValueOnce({ public_id: 'folder/base.md', secure_url: 'https://example.com/base.md' });
  });

  it('stores only workflow fields and asset references in Firestore', async () => {
    env.PAPER_BIBLIOGRAPHY_INLINE = false; // legacy mode guard; the inline mode is covered in paper-bibliography-inline.test.ts
    const paper = await new PapersService().createPaper('project-1', {
      title: 'New title', abstract: 'An abstract', authors: [{ name: 'A' }], doi: '10.1234/paper',
    }, { buffer: Buffer.from('pdf'), originalName: 'uploaded.pdf', size: 3 });

    const stored = mocks.set.mock.calls[0][0];
    expect(stored).toMatchObject({
      id: 'paper-1', status: 'IMPORTED', pdfUrl: 'https://private.example/folder/base.pdf',
      metadataFile: { publicId: 'folder/base.md', url: 'https://private.example/folder/base.md' },
    });
    for (const field of ['title', 'abstract', 'authors', 'doi', 'normalizedTitle', 'normalizedDoi', 'year', 'journal', 'source']) {
      expect(stored).not.toHaveProperty(field);
    }
    expect(paper.title).toBe('New title');
    expect(paper.pdfUrl).toBe('https://private.example/folder/base.pdf');
    expect(mocks.upload.mock.calls[0][1].folder).toContain('/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/originals');
    expect(mocks.upload.mock.calls[1][1].folder).toContain('/repository/j/unclassified/v/unclassified/d/unclassified/f/unclassified/s/unclassified/t/unclassified/w/test/metadata');
    expect(paper.workId).toBe('work-test');
  });

  it('retains uploaded artifacts if the membership Firestore write fails', async () => {
    mocks.set.mockRejectedValueOnce(new Error('Firestore unavailable'));
    await expect(new PapersService().createPaper('project-1', { title: 'New title' },
      { buffer: Buffer.from('pdf'), originalName: 'uploaded.pdf', size: 3 }))
      .rejects.toThrow('Firestore unavailable');
    expect(mocks.destroy).not.toHaveBeenCalled();
  });
});
