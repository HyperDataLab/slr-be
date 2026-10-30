import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import type { Paper } from '../papers/papers.types.js';

const logger = createLogger('PDF_PROCESSING');
import { pdfProcessingWorker } from './pdf-processing.worker.js';
import {
  PDF_JOBS_COLLECTION,
  pdfJobId,
  type PdfProcessingJob,
  type PdfProcessingTicket,
} from './pdf-processing.types.js';

import { papersForProject } from '../papers/paper-collection.js';
/**
 * Queues full-text processing for the paper's current PDF. The job id is deterministic,
 * so queueing again for the same paper replaces the previous job.
 */
export async function enqueuePdfProcessing(
  projectId: string,
  paperId: string,
  pdfPublicId: string,
): Promise<PdfProcessingTicket> {
  const jobId = pdfJobId(projectId, paperId);
  const now = new Date().toISOString();
  const job: PdfProcessingJob = {
    id: jobId,
    projectId,
    paperId,
    pdfPublicId,
    status: 'PENDING',
    attempts: 0,
    maxAttempts: env.PDF_PROCESSING_MAX_ATTEMPTS,
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
  };
  const paperRef = papersForProject(db.collection('projects').doc(projectId)).doc(paperId);
  const jobRef = db.collection(PDF_JOBS_COLLECTION).doc(jobId);
  await db.runTransaction(async (transaction) => {
    const paperSnapshot = await transaction.get(paperRef);
    if (!paperSnapshot.exists) throw new NotFoundError('Paper not found');
    if ((paperSnapshot.data() as Paper).pdf?.storagePath !== pdfPublicId) {
      throw new ConflictError('The PDF was replaced before extraction could be queued', 'PDF_REPLACED');
    }
    transaction.set(jobRef, job);
    transaction.update(paperRef, {
      'pdf.processingStatus': 'PENDING',
      'pdf.processingJobId': jobId,
      'pdf.processingError': null,
      'pdf.fullText': null,
    });
  });
  pdfProcessingWorker.kick(jobId);
  return { jobId, status: 'PENDING' };
}

/**
 * Queue failures must reach the caller. Returning an upload success without a durable job
 * would leave the paper in PENDING forever because the worker only scans queued jobs.
 */
export async function tryEnqueuePdfProcessing(
  projectId: string,
  paperId: string,
  pdfPublicId: string | undefined,
): Promise<PdfProcessingTicket> {
  if (!pdfPublicId) throw new BadRequestError('The paper has no uploaded PDF to process', 'PDF_NOT_FOUND');
  try {
    return await enqueuePdfProcessing(projectId, paperId, pdfPublicId);
  } catch (error) {
    logger.error({ err: error, projectId, paperId }, 'Could not enqueue PDF processing');
    throw error;
  }
}

export async function retryPdfProcessing(projectId: string, paperId: string): Promise<PdfProcessingTicket> {
  const paperSnapshot = await papersForProject(db.collection('projects').doc(projectId)).doc(paperId).get();
  if (!paperSnapshot.exists) throw new NotFoundError('Paper not found');
  const pdf = (paperSnapshot.data() as Paper).pdf;
  if (!pdf?.storagePath) {
    throw new BadRequestError('The paper has no uploaded PDF to process', 'PDF_NOT_FOUND');
  }

  if (pdf.processingStatus === 'PROCESSING') {
    const jobSnapshot = await db.collection(PDF_JOBS_COLLECTION).doc(pdfJobId(projectId, paperId)).get();
    const job = jobSnapshot.exists ? (jobSnapshot.data() as PdfProcessingJob) : undefined;
    if (job?.status === 'PROCESSING' && job.leaseUntil && Date.parse(job.leaseUntil) > Date.now()) {
      throw new ConflictError('Full-text extraction is already in progress', 'PROCESSING_IN_PROGRESS');
    }
  }
  return enqueuePdfProcessing(projectId, paperId, pdf.storagePath);
}
