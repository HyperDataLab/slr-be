import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { parseTei } from '../src/modules/grobid/tei-parser.js';
import { buildFullTextInfo, renderPaperMarkdown } from '../src/modules/papers/paper-markdown.js';
import type { ArtifactRecord } from '../src/modules/research-repository/repository.types.js';
import { backfillWork, planBackfill, structuredSectionsArtifactId, type BackfillDeps } from '../src/modules/structured-sections/structured-sections.backfill.js';

const tei = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'grobid-fulltext.tei.xml'), 'utf8');
const doc = parseTei(tei);
const markdown = renderPaperMarkdown({ title: 'Fixture', normalizedTitle: 'fixture', abstract: '', authors: [], doi: undefined, normalizedDoi: undefined, year: undefined, journal: '', source: 'PDF' }, doc, buildFullTextInfo(doc));

const artifact = (overrides: Partial<ArtifactRecord>): ArtifactRecord => ({
  artifactId: 'a', workId: 'work-1', kind: 'GROBID_TEI', version: 1, checksum: 'x', contentType: 'application/tei+xml', storageProvider: 'CLOUDINARY',
  publicId: 'p', resourceType: 'raw', deliveryType: 'authenticated', sizeBytes: 1, status: 'READY', sourceArtifactId: null, processingRunId: 'run-1',
  schemaVersion: 2, accessPolicy: { visibility: 'SYSTEM_WIDE', allowedProjectIds: [] }, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...overrides,
});
const teiArtifact = (token: string, run = `run-${token}`) => artifact({ artifactId: `tei_${token}`, kind: 'GROBID_TEI', processingRunId: run, publicId: `tei/${token}` });
const markdownArtifact = (token: string, run = `run-${token}`) => artifact({ artifactId: `fulltext_${token}`, kind: 'FULLTEXT_MARKDOWN', contentType: 'text/markdown', processingRunId: run, publicId: `md/${token}` });

function deps(overrides: Partial<BackfillDeps> = {}) {
  const published: Array<{ artifactId: string; tei: string; content: any }> = [];
  const value: BackfillDeps = {
    fetchText: vi.fn(async (item: ArtifactRecord) => item.kind === 'GROBID_TEI' ? tei : markdown),
    publish: vi.fn(async ({ artifactId, tei: source, content }) => { published.push({ artifactId, tei: source.artifactId, content: JSON.parse(content.toString('utf8')) }); }),
    ...overrides,
  };
  return { value, published };
}

describe('structured sections backfill', () => {
  it('pairs a TEI with the Markdown of the same run and skips TEIs that are already done', () => {
    const artifacts = [
      teiArtifact('a'), markdownArtifact('a'),
      teiArtifact('b'), markdownArtifact('b'), artifact({ artifactId: 'sections_b', kind: 'STRUCTURED_SECTIONS', sourceArtifactId: 'tei_b', processingRunId: 'run-b' }),
    ];
    expect(planBackfill(artifacts).map((candidate) => [candidate.tei.artifactId, candidate.markdown.artifactId])).toEqual([['tei_a', 'fulltext_a']]);
  });

  it('does not align a TEI to Markdown from a different run, or without a run', () => {
    expect(planBackfill([teiArtifact('a', 'run-1'), markdownArtifact('a', 'run-2')])).toEqual([]);
    expect(planBackfill([artifact({ artifactId: 'tei_x', processingRunId: null }), artifact({ artifactId: 'fulltext_x', kind: 'FULLTEXT_MARKDOWN', processingRunId: null })])).toEqual([]);
  });

  it('ignores artifacts that are not READY', () => {
    expect(planBackfill([{ ...teiArtifact('a'), status: 'FAILED' }, markdownArtifact('a')])).toEqual([]);
    expect(planBackfill([teiArtifact('a'), { ...markdownArtifact('a'), status: 'PROCESSING' }])).toEqual([]);
  });

  it('uses the worker id convention, and a stable hash for other ids', () => {
    expect(structuredSectionsArtifactId('tei_abc')).toBe('sections_abc');
    expect(structuredSectionsArtifactId('custom-id')).toMatch(/^sections_[a-f0-9]{24}$/);
    expect(structuredSectionsArtifactId('custom-id')).toBe(structuredSectionsArtifactId('custom-id'));
  });

  it('dry-run reports candidates without fetching or publishing', async () => {
    const { value } = deps();
    const results = await backfillWork('work-1', [teiArtifact('a'), markdownArtifact('a')], value, { apply: false });
    expect(results).toEqual([{ teiArtifactId: 'tei_a', status: 'dry-run' }]);
    expect(value.fetchText).not.toHaveBeenCalled();
    expect(value.publish).not.toHaveBeenCalled();
  });

  it('builds aligned sections from the stored TEI and Markdown and publishes them with lineage', async () => {
    const { value, published } = deps();
    const results = await backfillWork('work-1', [teiArtifact('a'), markdownArtifact('a')], value, { apply: true });
    expect(results).toEqual([{ teiArtifactId: 'tei_a', status: 'created', artifactId: 'sections_a', alignment: 'COMPLETE', unaligned: 0 }]);
    expect(published).toHaveLength(1);
    expect(published[0].content.source).toEqual({ workId: 'work-1', teiArtifactId: 'tei_a', markdownArtifactId: 'fulltext_a' });
    const paragraph = published[0].content.sections[0].paragraphs[0];
    expect(markdown.slice(paragraph.markdownRange.start, paragraph.markdownRange.end)).toBe(paragraph.text);
  });

  it('is idempotent: once the artifact is registered a second run has nothing to do', async () => {
    const { value } = deps();
    const base = [teiArtifact('a'), markdownArtifact('a')];
    await backfillWork('work-1', base, value, { apply: true });
    const registered = artifact({ artifactId: 'sections_a', kind: 'STRUCTURED_SECTIONS', sourceArtifactId: 'tei_a', processingRunId: 'run-a' });
    expect(await backfillWork('work-1', [...base, registered], value, { apply: true })).toEqual([]);
    expect(value.publish).toHaveBeenCalledTimes(1);
  });

  it('keeps going when one TEI fails, and reports the failure', async () => {
    const { value, published } = deps({
      fetchText: vi.fn(async (item: ArtifactRecord) => {
        if (item.publicId === 'tei/bad') throw new Error('download failed');
        return item.kind === 'GROBID_TEI' ? tei : markdown;
      }),
    });
    const results = await backfillWork('work-1', [teiArtifact('bad'), markdownArtifact('bad'), teiArtifact('good'), markdownArtifact('good')], value, { apply: true });
    expect(results.map((result) => [result.teiArtifactId, result.status])).toEqual([['tei_bad', 'failed'], ['tei_good', 'created']]);
    expect(results[0]).toMatchObject({ error: 'download failed' });
    expect(published.map((item) => item.artifactId)).toEqual(['sections_good']);
  });

  it('flags PARTIAL alignment instead of hiding it when the stored Markdown does not match the TEI', async () => {
    const { value } = deps({ fetchText: vi.fn(async (item: ArtifactRecord) => item.kind === 'GROBID_TEI' ? tei : '# something else\n') });
    const [result] = await backfillWork('work-1', [teiArtifact('a'), markdownArtifact('a')], value, { apply: true });
    expect(result).toMatchObject({ status: 'created', alignment: 'PARTIAL' });
    expect((result as { unaligned: number }).unaligned).toBeGreaterThan(0);
  });
});
