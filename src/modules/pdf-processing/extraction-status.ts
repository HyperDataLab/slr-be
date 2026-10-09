import type { PaperPdfMetadata } from '../papers/papers.types.js';

export interface ExtractionStatus {
  requested: boolean;
  provider: 'GROBID';
  status: 'not_requested' | 'pending' | 'succeeded' | 'failed' | 'partial';
  message: string | null;
  retryToken: string | null;
}

/**
 * Maps the PDF processing state on a paper to the `extraction` object the frontend reads.
 * Returns null when there is nothing to report (no PDF, or a legacy PDF that never went
 * through full-text processing), matching the previous behaviour.
 */
export function toExtractionStatus(
  pdf?: Pick<PaperPdfMetadata, 'processingStatus' | 'processingError' | 'fullText'> | null,
): ExtractionStatus | null {
  if (!pdf) return null;
  const base = { requested: true, provider: 'GROBID' as const, retryToken: null };
  switch (pdf.processingStatus) {
    case 'PENDING':
    case 'PROCESSING':
      return { ...base, status: 'pending', message: 'Full-text extraction in progress' };
    case 'FAILED':
      return { ...base, status: 'failed', message: pdf.processingError?.message || 'Full-text extraction failed' };
    case 'COMPLETED':
      if (pdf.fullText?.status === 'COMPLETED') {
        return { ...base, status: 'succeeded', message: 'Full-text extraction completed' };
      }
      if (pdf.fullText?.status === 'PARTIAL') {
        return {
          ...base,
          status: 'partial',
          message: 'Only metadata and references could be extracted from this PDF',
        };
      }
      return null;
    default:
      return null;
  }
}
