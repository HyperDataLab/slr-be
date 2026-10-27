import type { PaperAsset } from './paper-assets.js';
import type { FullTextInfo } from './paper-markdown.js';

export type PaperStatus =
  | 'IMPORTED'
  | 'DUPLICATE'
  | 'SCREENING_TITLE_ABSTRACT'
  | 'SCREENING_FULL_TEXT'
  | 'INCLUDED'
  | 'EXCLUDED';

export interface PaperAuthor {
  name: string;
  affiliation?: string;
}

export interface PaperPdfMetadata {
  /** Canonical reference to researchWorks/{workId}/artifacts/{artifactId}. */
  artifactId?: string;
  storagePath: string;
  deliveryType?: string;
  fileName: string;
  sizeBytes: number;
  uploadedAt: string;
  processingStatus: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  grobidExtracted?: boolean;
  url?: string;
  processingJobId?: string;
  processingError?: { code: string; message: string } | null;
  /** Summary of the GROBID full-text result; the text itself lives in the companion Markdown. */
  fullText?: FullTextInfo | null;
  /** The title came from the file name; GROBID may replace it. */
  provisionalTitle?: boolean;
}

export interface Paper {
  id: string;
  projectId: string;
  /** Canonical repository identity; review state remains project-scoped. */
  workId?: string;
  title: string;
  normalizedTitle: string;
  abstract?: string;
  /** Optional publisher/import metadata; legacy records may store a delimited string. */
  keywords?: string[] | string | null;
  authors: (string | PaperAuthor)[];
  doi?: string;
  normalizedDoi?: string;
  year?: number;
  journal?: string;
  source: string; // e.g. 'MANUAL', 'SEMANTIC_SCHOLAR', 'CROSSREF', 'FILE_UPLOAD'
  sourceId?: string;
  importBatchId?: string;
  status: PaperStatus;
  isDuplicate: boolean;
  duplicateOfPaperId?: string;
  pdf?: PaperPdfMetadata;
  pdfUrl?: string;
  pdfFileName?: string;
  metadataFile?: PaperAsset;
  isConflict?: boolean;
  conflictResolvedBy?: string | null;
  conflictResolvedReason?: string | null;
  exclusionReasonId?: string | null;
  screeningStage?: 'TITLE_ABSTRACT' | 'FULL_TEXT';
  createdAt: string;
  updatedAt: string;
}
