import { z } from 'zod';

export const researchAuthorSchema = z.object({
  name: z.string().min(1),
  affiliation: z.string().optional(),
  orcid: z.string().optional(),
});

export const canonicalMetadataSchema = z.object({
  title: z.string().min(1),
  normalizedTitle: z.string(),
  abstract: z.string().optional(),
  authors: z.array(z.union([z.string(), researchAuthorSchema])).default([]),
  doi: z.string().optional(),
  normalizedDoi: z.string().optional(),
  openAlexId: z.string().optional(),
  isOpenAccess: z.boolean().optional(),
  openAccessUrl: z.string().optional(),
  externalIdentifiers: z.record(z.string(), z.string()).default({}),
  publicationYear: z.number().int().optional(),
  publicationDate: z.string().optional(),
  venue: z.string().optional(),
  journal: z.string().optional(),
  journalIssn: z.string().optional(),
  volume: z.string().optional(),
  issue: z.string().optional(),
  pages: z.string().optional(),
  publisher: z.string().optional(),
  language: z.string().optional(),
  publicationType: z.string().optional(),
  keywords: z.array(z.string()).default([]),
}).strict();

export type CanonicalMetadata = z.infer<typeof canonicalMetadataSchema>;
export type ArtifactKind = 'SOURCE_PDF' | 'METADATA_SNAPSHOT' | 'GROBID_TEI' | 'FULLTEXT_MARKDOWN' | 'STRUCTURED_SECTIONS' | 'REFERENCES' | 'TABLES' | 'FIGURES' | 'PAPER_ANALYSIS_JSON' | 'FETCHER_FULLTEXT_MARKDOWN' | 'FETCHER_FULLTEXT_MAPPING';
export type ArtifactStatus = 'PENDING' | 'UPLOADING' | 'PROCESSING' | 'READY' | 'FAILED';

export interface ResearchWorkRecord {
  schemaVersion: 2;
  canonicalMetadata: CanonicalMetadata;
  identifiers: { doi?: string; openAlexId?: string; external: Record<string, string>; aliases: string[] };
  classification: { primaryTopicId?: string; topicIds: string[]; subfieldIds: string[]; fieldIds: string[]; domainIds: string[]; taxonomyVersion?: string; taxonomyLabels?: { domain?: string; field?: string; subfield?: string; topic?: string } };
  /** Immutable Cloudinary namespace snapshot. Metadata changes do not move existing files. */
  storageLocation: string;
  currentArtifactIds: { sourcePdf?: string; metadataSnapshot?: string; fullTextMarkdown?: string; grobidTei?: string; structuredSections?: string; references?: string; tables?: string; figures?: string };
  contentAvailability: { hasPdf: boolean; hasFullText: boolean; hasAnalysis?: boolean; currentPdfArtifactId?: string; currentFullTextArtifactId?: string; processingStatus: 'NOT_STARTED' | 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' };
  accessPolicy: { visibility: 'SYSTEM_WIDE' | 'PROJECT_SCOPED' | 'RESTRICTED'; allowedProjectIds: string[] };
  metadataProvenance: { source: string; sourcePriority: number; retrievedAt: string; schemaVersion: number };
  /** Last DOI enrichment attempt against Crossref and OpenAlex, used to limit repeated provider calls. */
  metadataEnrichmentAttemptedAt?: string;
  /** Last OpenAlex taxonomy enrichment attempt, kept separate so older metadata attempts do not suppress taxonomy backfills. */
  taxonomyEnrichmentAttemptedAt?: string;
  taxonomyLabelsEnrichmentAttemptedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type ArtifactProducerType = 'USER_UPLOAD' | 'GROBID' | 'PAPER_FETCHER' | 'SYSTEM_DERIVED' | 'UNKNOWN';

/** Who or what produced an artifact. Recorded when the artifact is registered; absent on older artifacts. */
export interface ArtifactProvenance {
  producer: {
    type: ArtifactProducerType;
    name: string | null;
    version: string | null;
    provider?: string | null;
    model: string | null;
    promptVersions: Record<string, unknown> | null;
  };
  parserVersion: string | null;
}

export interface ArtifactRecord {
  artifactId: string;
  workId: string;
  kind: ArtifactKind;
  version: number;
  checksum: string | null;
  contentType: string;
  storageProvider: 'CLOUDINARY';
  publicId: string;
  resourceType: 'raw' | 'image' | 'video';
  deliveryType: string;
  sizeBytes: number | null;
  status: ArtifactStatus;
  sourceArtifactId: string | null;
  processingRunId: string | null;
  schemaVersion: number;
  accessPolicy: { visibility: 'SYSTEM_WIDE' | 'PROJECT_SCOPED' | 'RESTRICTED'; allowedProjectIds: string[] };
  provenance?: ArtifactProvenance;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentStructureRecord {
  structureId: string;
  sourceArtifactId: string;
  sectionsArtifactId: string;
  parserVersion: string;
  sectionCount: number;
  status: ArtifactStatus;
  createdAt: string;
  updatedAt: string;
}

