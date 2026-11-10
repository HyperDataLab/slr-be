import { randomUUID } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { wakeQueue } from '../../shared/utils/queue-wakeup.js';
import type { ArtifactGenerationOptions } from './slr-artifacts.types.js';

export const SLR_ARTIFACT_GENERATION_JOBS = 'slrArtifactGenerationJobs';
const ACTIVE_JOBS = 'slrArtifactGenerationActiveJobs';

export type SlrArtifactGenerationStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface SlrArtifactGenerationJob {
  jobId: string;
  projectId: string;
  requestedBy: string;
  options: ArtifactGenerationOptions;
  status: SlrArtifactGenerationStatus;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  leaseUntilMs: number;
  attempts: number;
  runId?: string;
  error?: { code: string; message: string } | null;
}

export type SlrArtifactGenerationJobStatus = Omit<SlrArtifactGenerationJob, 'leaseUntilMs' | 'attempts' | 'requestedBy' | 'options'>;

const jobCollection = () => db.collection(SLR_ARTIFACT_GENERATION_JOBS);
const activeRef = (projectId: string) => db.collection(ACTIVE_JOBS).doc(projectId);

/** One active job per project prevents duplicate OpenRouter work after client reconnects. */
export async function enqueueSlrArtifactGeneration(
  projectId: string,
  requestedBy: string,
  options: ArtifactGenerationOptions,
): Promise<SlrArtifactGenerationJob> {
  const now = new Date().toISOString();
  const job = await db.runTransaction(async (transaction) => {
    const pointer = await transaction.get(activeRef(projectId));
    const activeJobId = pointer.get('jobId');
    if (typeof activeJobId === 'string') {
      const existingSnapshot = await transaction.get(jobCollection().doc(activeJobId));
      const existing = existingSnapshot.data() as SlrArtifactGenerationJob | undefined;
      if (existing && (existing.status === 'QUEUED' || existing.status === 'PROCESSING')) return existing;
    }

    const jobId = randomUUID();
    const job: SlrArtifactGenerationJob = {
      jobId,
      projectId,
      requestedBy,
      options,
      status: 'QUEUED',
      createdAt: now,
      updatedAt: now,
      leaseUntilMs: 0,
      attempts: 0,
      error: null,
    };
    transaction.create(jobCollection().doc(jobId), job);
    transaction.set(activeRef(projectId), { jobId, updatedAt: now });
    return job;
  });
  if (job.status === 'QUEUED') wakeQueue('slr-artifact-generation', job.jobId);
  return job;
}

export async function getSlrArtifactGenerationJob(projectId: string, jobId: string): Promise<SlrArtifactGenerationJob | null> {
  const snapshot = await jobCollection().doc(jobId).get();
  const job = snapshot.data() as SlrArtifactGenerationJob | undefined;
  return job?.projectId === projectId ? job : null;
}

export function slrArtifactGenerationJobRef(jobId: string) {
  return jobCollection().doc(jobId);
}

export function toSlrArtifactGenerationJobStatus(job: SlrArtifactGenerationJob): SlrArtifactGenerationJobStatus {
  return {
    jobId: job.jobId,
    projectId: job.projectId,
    status: job.status,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.startedAt ? { startedAt: job.startedAt } : {}),
    ...(job.completedAt ? { completedAt: job.completedAt } : {}),
    ...(job.runId ? { runId: job.runId } : {}),
    ...(job.error !== undefined ? { error: job.error } : {}),
  };
}

export function watchSlrArtifactGenerationJob(
  jobId: string,
  projectId: string,
  onUpdate: (job: SlrArtifactGenerationJobStatus) => void,
  onError: (error: Error) => void,
): () => void {
  return slrArtifactGenerationJobRef(jobId).onSnapshot((snapshot) => {
    const job = snapshot.data() as SlrArtifactGenerationJob | undefined;
    if (!job || job.projectId !== projectId) {
      onError(new Error('Artifact generation job was not found'));
      return;
    }
    onUpdate(toSlrArtifactGenerationJobStatus(job));
  }, onError);
}
