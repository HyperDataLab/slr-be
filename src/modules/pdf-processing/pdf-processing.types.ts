export type PdfJobStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface PdfJobError {
  code: string;
  message: string;
  retryable?: boolean;
}

export interface PdfProcessingJob {
  id: string;
  projectId: string;
  paperId: string;
  pdfPublicId: string;
  /** Fences an in-flight attempt after a retry, re-upload or expired lease. */
  claimToken?: string;
  status: PdfJobStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  leaseUntil?: string;
  lastError?: PdfJobError;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface PdfProcessingTicket {
  jobId: string;
  status: 'PENDING';
}

export const PDF_JOBS_COLLECTION = 'pdfProcessingJobs';

export const pdfJobId = (projectId: string, paperId: string): string => `${projectId}__${paperId}`;
