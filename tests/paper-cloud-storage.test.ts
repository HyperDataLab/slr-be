import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  upload: vi.fn(),
  destroy: vi.fn(),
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
  cloudinary: { url: (id: string) => `https://res.cloudinary.com/test/raw/upload/${id}` },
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
      id: 'paper-1', status: 'IMPORTED', pdfUrl: 'https://example.com/base.pdf',
      metadataFile: { publicId: 'folder/base.md', url: 'https://example.com/base.md' },
    });
    for (const field of ['title', 'abstract', 'authors', 'doi', 'normalizedTitle', 'normalizedDoi', 'year', 'journal', 'source']) {
      expect(stored).not.toHaveProperty(field);
    }
    expect(paper.title).toBe('New title');
    expect(paper.pdfUrl).toBe('https://example.com/base.pdf');
    expect(mocks.upload.mock.calls[0][1].public_id.replace(/\.pdf$/, ''))
      .toBe(mocks.upload.mock.calls[1][1].public_id.replace(/\.md$/, ''));
  });

  it('removes both Cloudinary files if Firestore write fails', async () => {
    mocks.set.mockRejectedValueOnce(new Error('Firestore unavailable'));
    await expect(new PapersService().createPaper('project-1', { title: 'New title' },
      { buffer: Buffer.from('pdf'), originalName: 'uploaded.pdf', size: 3 }))
      .rejects.toThrow('Firestore unavailable');
    expect(mocks.destroy).toHaveBeenCalledWith('folder/base.pdf', { resource_type: 'raw' });
    expect(mocks.destroy).toHaveBeenCalledWith('folder/base.md', { resource_type: 'raw' });
  });
});
