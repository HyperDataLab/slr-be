export const CandidateStatus = {
  Detected: 0,
  Matched: 1,
  Rejected: 2,
  Suggested: 3,
} as const;

export type CandidateStatus = (typeof CandidateStatus)[keyof typeof CandidateStatus];

export interface CandidatePaperDto {
  candidateId: string;
  originPaperId: string;
  originPaperTitle: string;
  title: string;
  authors?: string;
  publicationYear?: string;
  doi?: string;
  rawReference?: string;
  status: CandidateStatus;
  statusText: string;
  confidenceScore: number;
  extractionQualityScore: number;
  matchConfidenceScore: number;
  isSelectedInProjectRepository: boolean;
  selectedAt?: string;
  validationNote?: string;
}

export interface PaperWithCandidateDto {
  id: string;
  title: string;
  authors: string;
  abstract: string;
  publicationYear: string;
  doi: string;
  sourceType: string;
  source: string;
  pdfUrl?: string;
  importedAt: string;
  candidateCount: number;
  suggestedCount: number;
  duplicateCount: number;
}
