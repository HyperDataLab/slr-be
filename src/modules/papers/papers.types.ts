import type { PaperAsset } from './paper-assets.js';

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
  storagePath: string;
  fileName: string;
  sizeBytes: number;
  uploadedAt: string;
  processingStatus: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  grobidExtracted?: boolean;
  url?: string;
}

export interface Paper {
  id: string;
  projectId: string;
  title: string;
  normalizedTitle: string;
  abstract?: string;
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
