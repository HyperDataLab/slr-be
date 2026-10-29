import type { ArtifactKind, ArtifactProvenance, ArtifactRecord } from '../research-repository/repository.types.js';

type ManifestSource = Pick<ArtifactRecord,
  'artifactId' | 'kind' | 'version' | 'checksum' | 'contentType' | 'sizeBytes' | 'status' | 'sourceArtifactId' | 'processingRunId' | 'createdAt' | 'updatedAt'
> & { provenance?: ArtifactProvenance };

const inferredProducers: Record<ArtifactKind, ArtifactProvenance['producer']['type']> = {
  SOURCE_PDF: 'UNKNOWN',
  METADATA_SNAPSHOT: 'SYSTEM_DERIVED',
  GROBID_TEI: 'GROBID',
  FULLTEXT_MARKDOWN: 'GROBID',
  STRUCTURED_SECTIONS: 'SYSTEM_DERIVED',
  REFERENCES: 'UNKNOWN',
  TABLES: 'UNKNOWN',
  FIGURES: 'UNKNOWN',
  PAPER_ANALYSIS_JSON: 'PAPER_FETCHER',
  FETCHER_FULLTEXT_MARKDOWN: 'PAPER_FETCHER',
  FETCHER_FULLTEXT_MAPPING: 'PAPER_FETCHER',
};

/**
 * Provenance for the manifest. Artifacts registered before provenance was recorded get a best-effort
 * producer type from their kind and no version, and are marked INFERRED so callers do not rely on it.
 */
export function manifestProvenance(artifact: Pick<ManifestSource, 'kind' | 'provenance'>) {
  if (artifact.provenance) return { source: 'RECORDED' as const, ...artifact.provenance };
  return {
    source: 'INFERRED' as const,
    producer: { type: inferredProducers[artifact.kind] ?? 'UNKNOWN', name: null, version: null, model: null, promptVersions: null },
    parserVersion: null,
  };
}

/** Single manifest shape for every artifact kind, used by the artifact routes and analysis run summaries. */
export function buildArtifactManifest(workId: string, artifact: ManifestSource) {
  return {
    artifactId: artifact.artifactId,
    workId,
    kind: artifact.kind,
    version: artifact.version,
    checksum: artifact.checksum,
    checksumAlgorithm: artifact.checksum ? 'SHA-256' : null,
    contentType: artifact.contentType,
    sizeBytes: artifact.sizeBytes,
    status: artifact.status,
    sourceArtifactId: artifact.sourceArtifactId,
    processingRunId: artifact.processingRunId,
    provenance: manifestProvenance(artifact),
    createdAt: artifact.createdAt,
    updatedAt: artifact.updatedAt,
    downloadUrl: `/api/public/v1/repository/works/${encodeURIComponent(workId)}/artifacts/${encodeURIComponent(artifact.artifactId)}/download`,
  };
}
