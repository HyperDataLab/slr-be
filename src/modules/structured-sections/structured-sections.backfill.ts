import { createHash } from 'node:crypto';
import { parseTei } from '../grobid/tei-parser.js';
import type { ArtifactRecord } from '../research-repository/repository.types.js';
import { buildStructuredSections } from './structured-sections.builder.js';

export interface BackfillCandidate { tei: ArtifactRecord; markdown: ArtifactRecord }

export type BackfillResult =
  | { teiArtifactId: string; status: 'dry-run' }
  | { teiArtifactId: string; status: 'created'; artifactId: string; alignment: 'COMPLETE' | 'PARTIAL'; unaligned: number }
  | { teiArtifactId: string; status: 'failed'; error: string };

export interface BackfillDeps {
  /** Returns the artifact's content decoded as UTF-8. */
  fetchText(artifact: ArtifactRecord): Promise<string>;
  /** Uploads and registers the sections JSON; must be safe to call again for the same artifactId. */
  publish(input: { workId: string; artifactId: string; tei: ArtifactRecord; content: Buffer }): Promise<void>;
}

/** Same id convention as the PDF worker (tei_<token> -> sections_<token>) so both paths agree. */
export function structuredSectionsArtifactId(teiArtifactId: string): string {
  return teiArtifactId.startsWith('tei_')
    ? `sections_${teiArtifactId.slice(4)}`
    : `sections_${createHash('sha256').update(teiArtifactId).digest('hex').slice(0, 24)}`;
}

/**
 * Pairs each READY TEI with the READY Markdown of the same processing run, skipping TEIs that already
 * have a STRUCTURED_SECTIONS artifact. The offsets only make sense against that Markdown, so a TEI with
 * no Markdown from the same run is left alone rather than aligned to a different rendering.
 */
export function planBackfill(artifacts: ArtifactRecord[]): BackfillCandidate[] {
  const ready = artifacts.filter((artifact) => artifact.status === 'READY');
  const done = new Set(ready.filter((artifact) => artifact.kind === 'STRUCTURED_SECTIONS').flatMap((artifact) => artifact.sourceArtifactId ? [artifact.sourceArtifactId] : []));
  const candidates: BackfillCandidate[] = [];
  for (const tei of ready.filter((artifact) => artifact.kind === 'GROBID_TEI' && !done.has(artifact.artifactId))) {
    if (!tei.processingRunId) continue;
    const markdown = ready
      .filter((artifact) => artifact.kind === 'FULLTEXT_MARKDOWN' && artifact.processingRunId === tei.processingRunId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
    if (markdown) candidates.push({ tei, markdown });
  }
  return candidates;
}

export async function backfillWork(workId: string, artifacts: ArtifactRecord[], deps: BackfillDeps, options: { apply: boolean }): Promise<BackfillResult[]> {
  const results: BackfillResult[] = [];
  for (const { tei, markdown } of planBackfill(artifacts)) {
    if (!options.apply) { results.push({ teiArtifactId: tei.artifactId, status: 'dry-run' }); continue; }
    try {
      const [teiXml, markdownText] = await Promise.all([deps.fetchText(tei), deps.fetchText(markdown)]);
      const sections = buildStructuredSections(parseTei(teiXml), markdownText, { workId, teiArtifactId: tei.artifactId, markdownArtifactId: markdown.artifactId });
      const artifactId = structuredSectionsArtifactId(tei.artifactId);
      await deps.publish({ workId, artifactId, tei, content: Buffer.from(JSON.stringify(sections), 'utf8') });
      results.push({ teiArtifactId: tei.artifactId, status: 'created', artifactId, alignment: sections.alignment.status, unaligned: sections.alignment.unaligned });
    } catch (error) {
      results.push({ teiArtifactId: tei.artifactId, status: 'failed', error: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}
