import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';

vi.mock('../src/config/cloudinary.js', () => ({
  cloudinary: { url: (publicId: string) => `https://res.cloudinary.com/test/raw/upload/${publicId}` },
  uploadToCloudinary: vi.fn(),
  deleteFromCloudinary: vi.fn(),
}));

import { env } from '../src/config/env.js';
import {
  bibliographyPatch, hydratePaper, inlineBibliographyFields, paperPdfPublicId, paperRecord,
  serializePaperMetadata,
} from '../src/modules/papers/paper-assets.js';
import {
  paperPdfPublicIdFor, projectPapersFolder, projectPapersPrefix,
} from '../src/modules/papers/paper-storage-paths.js';
import type { Paper } from '../src/modules/papers/papers.types.js';

const bibliography = {
  title: 'Inline title', normalizedTitle: 'inline title', abstract: 'Abs', authors: [{ name: 'A' }],
  doi: undefined, normalizedDoi: undefined, year: 2026, journal: 'J', source: 'MANUAL',
};
const base = { id: 'p1', projectId: 'proj', status: 'IMPORTED', isDuplicate: false, createdAt: '', updatedAt: '' };

describe('paper storage paths', () => {
  it('produce exactly the previously hard-coded Cloudinary strings', () => {
    expect(projectPapersFolder('proj-1')).toBe('slr-system/projects/proj-1/papers');
    expect(projectPapersPrefix('proj-1')).toBe('slr-system/projects/proj-1/papers/');
    expect(paperPdfPublicIdFor('proj-1', '[proj-1][a][2026]'))
      .toBe('slr-system/projects/proj-1/papers/[proj-1][a][2026].pdf');
    expect(paperPdfPublicId('proj-1', 'x')).toBe('slr-system/projects/proj-1/papers/x.pdf');
  });
});

describe('PAPER_BIBLIOGRAPHY_INLINE', () => {
  const original = env.PAPER_BIBLIOGRAPHY_INLINE;
  afterEach(() => { env.PAPER_BIBLIOGRAPHY_INLINE = original; vi.restoreAllMocks(); });

  it('flag off: paperRecord strips bibliography and patch deletes it', () => {
    env.PAPER_BIBLIOGRAPHY_INLINE = false;
    const record = paperRecord({ ...base, ...bibliography } as Paper);
    expect(record).not.toHaveProperty('title');
    const patch = bibliographyPatch(bibliography);
    expect(Object.keys(patch)).toHaveLength(9);
    expect(patch.title).not.toBe('Inline title');
  });

  it('flag on: paperRecord keeps bibliography; patch writes values and deletes undefined ones', () => {
    env.PAPER_BIBLIOGRAPHY_INLINE = true;
    const record = paperRecord({ ...base, ...bibliography } as Paper) as Paper;
    expect(record.title).toBe('Inline title');
    expect(record.authors).toEqual([{ name: 'A' }]);
    const patch = bibliographyPatch(bibliography);
    expect(patch.title).toBe('Inline title');
    expect(patch.year).toBe(2026);
    expect(patch.doi).not.toBeUndefined(); // FieldValue.delete() sentinel, never undefined
    expect(inlineBibliographyFields(bibliography)).not.toHaveProperty('doi');
  });

  it('rollback: after flipping the flag off, a doc with inline + Markdown reads the Markdown', async () => {
    const markdownTitle = 'Edited via Markdown while flag was off';
    const get = vi.spyOn(axios, 'get').mockResolvedValue({
      data: serializePaperMetadata({ ...bibliography, title: markdownTitle }),
    });
    const stored = {
      ...base, ...bibliography,
      metadataFile: { publicId: 'folder/rollback.md', url: 'https://example.com/rollback.md', fileName: 'rollback.md' },
    };
    env.PAPER_BIBLIOGRAPHY_INLINE = true;
    expect((await hydratePaper(stored)).title).toBe('Inline title');
    expect(get).not.toHaveBeenCalled();
    env.PAPER_BIBLIOGRAPHY_INLINE = false;
    expect((await hydratePaper(stored)).title).toBe(markdownTitle);
  });

  it('legacy inline doc without Markdown still reads inline with the flag off', async () => {
    env.PAPER_BIBLIOGRAPHY_INLINE = false;
    expect((await hydratePaper({ ...base, ...bibliography })).title).toBe('Inline title');
  });
});

beforeEach(() => vi.clearAllMocks());
