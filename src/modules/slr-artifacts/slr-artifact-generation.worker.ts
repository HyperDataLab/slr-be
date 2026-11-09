import { randomUUID } from 'node:crypto';
import type { DocumentReference } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { AppError } from '../../shared/errors/app-error.js';
import { QueueScanBackoff } from '../../shared/utils/queue-scan-backoff.js';
import { subscribeToQueueWakeup } from '../../shared/utils/queue-wakeup.js';
import { SlrArtifactsService } from './slr-artifacts.service.js';
import { SLR_ARTIFACT_GENERATION_JOBS, type SlrArtifactGenerationJob } from './slr-artifact-generation.jobs.js';

const logger = createLogger('SLR_ARTIFACT_GENERATION_WORKER');
const LEASE_MS = 60_000;
const LEASE_RENEW_INTERVAL_MS = 20_000;
const MAX_INACTIVE_LEASE = Number.MAX_SAFE_INTEGER;
const CONCURRENCY = 2;
const SHUTDOWN_WAIT_MS = 10_000;

export class SlrArtifactGenerationWorker {
  private running = false;
  private active = new Map<string, Promise<void>>();
  private retryTimer?: NodeJS.Timeout;
  private unsubscribeWakeup?: () => void;
  private scanning = false;
  private scanRequested = false;
  private readonly scanBackoff = new QueueScanBackoff();
  private readonly service = new SlrArtifactsService();

  start(): void {
    if (this.running || env.NODE_ENV === 'test') return;
    this.running = true;
    this.scanBackoff.reset();
    this.scanRequested = false;
    this.unsubscribeWakeup = subscribeToQueueWakeup('slr-artifact-generation', () => void this.scan());
    void this.scan();
    logger.info({ concurrency: CONCURRENCY }, 'SLR artifact generation worker started');
  }

  async stop(): Promise<void> {
    this.running = false;
    this.unsubscribeWakeup?.();
    this.unsubscribeWakeup = undefined;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    if (!this.active.size) return;
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([...this.active.values()]),
      new Promise<void>((resolve) => { timeout = setTimeout(resolve, SHUTDOWN_WAIT_MS); }),
    ]);
    if (timeout) clearTimeout(timeout);
  }

  private async scan(): Promise<void> {
    if (!this.running || this.scanBackoff.shouldWait()) return;
    if (this.scanning) {
      this.scanRequested = true;
      return;
    }
    this.scanning = true;
    try {
      const remainingSlots = Math.max(0, CONCURRENCY - this.active.size);
      if (!remainingSlots) return;
      const nowMs = Date.now();
      const snapshot = await db.collection(SLR_ARTIFACT_GENERATION_JOBS)
        .where('leaseUntilMs', '<=', nowMs)
        .limit(20)
        .get();
      this.scanBackoff.reset();
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
      const candidates = snapshot.docs.filter((document) => {
        const job = document.data();
        return job.status === 'QUEUED' || (job.status === 'PROCESSING' && Number(job.leaseUntilMs || 0) <= nowMs);
      }).slice(0, remainingSlots);

      for (const document of candidates) {
        if (this.active.has(document.id)) continue;
        const promise = this.processJob(document.id).catch((error) => {
          logger.error({ err: error, jobId: document.id }, 'SLR artifact generation job crashed');
        });
        this.active.set(document.id, promise);
        void promise.finally(() => {
          this.active.delete(document.id);
          if (this.running) void this.scan();
        });
      }
    } catch (error) {
      const retryInMs = this.scanBackoff.recordFailure();
      logger.warn({ err: error, retryInMs }, 'SLR artifact generation queue scan failed');
      this.retryTimer = setTimeout(() => {
        this.retryTimer = undefined;
        void this.scan();
      }, retryInMs);
      this.retryTimer.unref();
    } finally {
      this.scanning = false;
      if (this.scanRequested && this.running) {
        this.scanRequested = false;
        void this.scan();
      }
    }
  }

  private async processJob(jobId: string): Promise<void> {
    const ref = db.collection(SLR_ARTIFACT_GENERATION_JOBS).doc(jobId);
    const leaseToken = randomUUID();
    let job: SlrArtifactGenerationJob | undefined;
    const claimed = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return false;
      job = snapshot.data() as SlrArtifactGenerationJob;
      const nowMs = Date.now();
      const isQueued = job.status === 'QUEUED';
      const isExpired = job.status === 'PROCESSING' && Number(job.leaseUntilMs || 0) <= nowMs;
      if (!isQueued && !isExpired) return false;
      transaction.update(ref, {
        status: 'PROCESSING',
        leaseToken,
        leaseUntilMs: nowMs + LEASE_MS,
        attempts: Number(job.attempts || 0) + 1,
        startedAt: job.startedAt || new Date(nowMs).toISOString(),
        updatedAt: new Date(nowMs).toISOString(),
        error: null,
      });
      return true;
    });
    if (!claimed || !job) return;

    const leaseTimer = setInterval(() => void this.renewLease(ref, jobId, leaseToken), LEASE_RENEW_INTERVAL_MS);
    leaseTimer.unref();
    try {
      const result = await this.service.generateRun(job.projectId, job.requestedBy, job.options);
      const now = new Date().toISOString();
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists || snapshot.get('leaseToken') !== leaseToken) return;
        transaction.update(ref, {
          status: 'COMPLETED',
          runId: result.run.run_id,
          completedAt: now,
          updatedAt: now,
          leaseToken: null,
          leaseUntilMs: MAX_INACTIVE_LEASE,
          error: null,
        });
      });
      logger.info({ jobId, projectId: job.projectId, runId: result.run.run_id }, 'SLR artifacts generated');
    } catch (error) {
      const failure = error instanceof AppError
        ? { code: error.code, message: error.message }
        : { code: 'ARTIFACT_GENERATION_FAILED', message: 'Artifact generation failed. Retry the generation.' };
      const now = new Date().toISOString();
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists || snapshot.get('leaseToken') !== leaseToken) return;
        transaction.update(ref, {
          status: 'FAILED',
          error: failure,
          completedAt: now,
          updatedAt: now,
          leaseToken: null,
          leaseUntilMs: MAX_INACTIVE_LEASE,
        });
      });
      logger.warn({ err: error, jobId, projectId: job.projectId, code: failure.code }, 'SLR artifact generation failed');
    } finally {
      clearInterval(leaseTimer);
    }
  }

  private async renewLease(ref: DocumentReference, jobId: string, leaseToken: string): Promise<void> {
    try {
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists || snapshot.get('leaseToken') !== leaseToken) return;
        transaction.update(ref, { leaseUntilMs: Date.now() + LEASE_MS });
      });
    } catch (error) {
      logger.warn({ err: error, jobId }, 'Could not renew SLR artifact generation lease');
    }
  }
}

export const slrArtifactGenerationWorker = new SlrArtifactGenerationWorker();
