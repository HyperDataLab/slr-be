import { randomUUID } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { wakeQueue } from '../../shared/utils/queue-wakeup.js';

export const PAPER_REFERENCE_EXTRACTION_JOBS = 'paperReferenceExtractionJobs';

export type PaperReferenceExtractionStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface PaperReferenceExtractionJob {
  jobId: string;
  paperId: string;
  projectId: string;
  status: PaperReferenceExtractionStatus;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  leaseUntilMs: number;
  attempts: number;
  found?: number;
  added?: number;
  error?: { code: string; message: string } | null;
}

export type PaperReferenceExtractionJobStatus = Omit<PaperReferenceExtractionJob, 'leaseUntilMs' | 'attempts'>;

const jobs = () => db.collection(PAPER_REFERENCE_EXTRACTION_JOBS);

/** One active job per paper makes retries after a client disconnect idempotent. */
export async function enqueuePaperReferenceExtraction(
  paperId: string,
  projectId: string,
): Promise<PaperReferenceExtractionJob> {
  const ref = jobs().doc(paperId);
  const now = new Date().toISOString();
  const jobId = randomUUID();

  const job = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const existing = snapshot.data() as PaperReferenceExtractionJob | undefined;
    if (existing && (existing.status === 'QUEUED' || existing.status === 'PROCESSING')) return existing;

    const job: PaperReferenceExtractionJob = {
      jobId,
      paperId,
      projectId,
      status: 'QUEUED',
      createdAt: now,
      updatedAt: now,
      leaseUntilMs: 0,
      attempts: 0,
      found: 0,
      added: 0,
      error: null,
    };
    transaction.set(ref, job);
    return job;
  });
  if (job.status === 'QUEUED') wakeQueue('paper-reference-extraction', paperId, job.jobId);
  return job;
}

export function referenceExtractionJobRef(paperId: string) {
  return jobs().doc(paperId);
}

export function toPaperReferenceExtractionJobStatus(job: PaperReferenceExtractionJob): PaperReferenceExtractionJobStatus {
  return {
    jobId: job.jobId,
    paperId: job.paperId,
    projectId: job.projectId,
    status: job.status,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.startedAt ? { startedAt: job.startedAt } : {}),
    ...(job.completedAt ? { completedAt: job.completedAt } : {}),
    ...(job.found !== undefined ? { found: job.found } : {}),
    ...(job.added !== undefined ? { added: job.added } : {}),
    ...(job.error !== undefined ? { error: job.error } : {}),
  };
}

export function watchPaperReferenceExtractionJob(
  paperId: string,
  jobId: string,
  onUpdate: (job: PaperReferenceExtractionJobStatus) => void,
  onError: (error: Error) => void,
): () => void {
  return referenceExtractionJobRef(paperId).onSnapshot((snapshot) => {
    const job = snapshot.data() as PaperReferenceExtractionJob | undefined;
    if (!job || job.jobId !== jobId) {
      onError(new Error('Reference extraction job is no longer active'));
      return;
    }
    onUpdate(toPaperReferenceExtractionJobStatus(job));
  }, onError);
}
