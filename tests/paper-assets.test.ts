import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';

const { uploadToCloudinary, deleteFromCloudinary } = vi.hoisted(() => ({
  uploadToCloudinary: vi.fn(),
  deleteFromCloudinary: vi.fn(),
}));
vi.mock('../src/config/cloudinary.js', () => ({
  cloudinary: { url: (publicId: string) => `https://res.cloudinary.com/test/raw/upload/${publicId}` },
  uploadToCloudinary,
  deleteFromCloudinary,
}));

import { env } from '../src/config/env.js';
import {
  hydratePaper, paperAssetBaseName, paperRecord, parsePaperMetadata, serializePaperMetadata,
  uploadPaperPair,
} from '../src/modules/papers/paper-assets.js';
import type { Paper } from '../src/modules/papers/papers.types.js';

const metadata = {
  title: 'A title',
  normalizedTitle: 'a title',
  abstract: 'Abstract with: colons, newlines\nand symbols',
  authors: [{ name: 'Nguyễn Văn A' }],
  doi: '10.1234/example',
  normalizedDoi: '10.1234/example',
  year: 2026,
  journal: 'Journal',
  source: 'PDF',
};

describe('Cloudinary paper assets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deleteFromCloudinary.mockResolvedValue({ result: 'ok' });
  });

  it('uses a shared safe base name for PDF and Markdown', () => {
    const base = paperAssetBaseName('project-1', 'Bài báo / 2026.pdf', new Date('2026-10-09T12:34:56.789Z'));
    expect(base).toBe('[project-1][Bai_bao_2026][20261009T123456789Z]');
    expect(`${base}.pdf`.replace(/\.pdf$/, '')).toBe(`${base}.md`.replace(/\.md$/, ''));
  });

  it('round-trips bibliography through a readable Markdown file', () => {
    const markdown = serializePaperMetadata(metadata);
    expect(markdown).toContain('# A title');
    expect(parsePaperMetadata(markdown)).toEqual(metadata);
  });

  it('removes bibliography fields from the Firestore record', () => {
    env.PAPER_BIBLIOGRAPHY_INLINE = false; // legacy mode guard; the inline mode is covered in paper-bibliography-inline.test.ts
    const record = paperRecord({ ...metadata, id: 'paper-1', projectId: 'project-1', status: 'IMPORTED',
      isDuplicate: false, createdAt: '', updatedAt: '' } as Paper);
    expect(record).not.toHaveProperty('title');
    expect(record).not.toHaveProperty('abstract');
    expect(record).not.toHaveProperty('authors');
    expect(record).not.toHaveProperty('doi');
    expect(record).toHaveProperty('status', 'IMPORTED');
  });

  it('uploads a pair and removes the PDF if Markdown upload fails', async () => {
    uploadToCloudinary
      .mockResolvedValueOnce({ public_id: 'folder/base.pdf', secure_url: 'https://example.com/base.pdf' })
      .mockRejectedValueOnce(new Error('Markdown upload failed'));
    await expect(uploadPaperPair('project-1', 'base', Buffer.from('pdf'), metadata))
      .rejects.toThrow('Markdown upload failed');
    expect(uploadToCloudinary).toHaveBeenCalledTimes(2);
    expect(uploadToCloudinary.mock.calls[0][1]).toMatchObject({ public_id: 'base.pdf', resource_type: 'raw' });
    expect(uploadToCloudinary.mock.calls[1][1]).toMatchObject({ public_id: 'base.md', resource_type: 'raw' });
    expect(deleteFromCloudinary).toHaveBeenCalledWith('folder/base.pdf', { resource_type: 'raw' });
  });

  it('returns both Cloudinary file references after a successful upload', async () => {
    uploadToCloudinary
      .mockResolvedValueOnce({ public_id: 'folder/base.pdf', secure_url: 'https://example.com/base.pdf' })
      .mockResolvedValueOnce({ public_id: 'folder/base.md', secure_url: 'https://example.com/base.md' });
    const pair = await uploadPaperPair('project-1', 'base', Buffer.from('pdf'), metadata);
    expect(pair.pdf.fileName).toBe('base.pdf');
    expect(pair.markdown.fileName).toBe('base.md');
    expect(pair.pdf.url).toBe('https://example.com/base.pdf');
    expect(pair.markdown.url).toBe('https://example.com/base.md');
  });

  it('loads Markdown once and combines it with operational state', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue({ data: serializePaperMetadata(metadata) });
    const stored = {
      id: 'paper-1', status: 'IMPORTED',
      metadataFile: { publicId: 'folder/paper-1.md', url: 'https://example.com/paper-1.md', fileName: 'paper-1.md' },
    };
    try {
      const [first, second] = await Promise.all([hydratePaper(stored), hydratePaper(stored)]);
      expect(first.title).toBe('A title');
      expect(second.status).toBe('IMPORTED');
      expect(get).toHaveBeenCalledTimes(1);
      expect(get.mock.calls[0][0]).toBe('https://res.cloudinary.com/test/raw/upload/folder/paper-1.md');
    } finally {
      get.mockRestore();
    }
  });
});
