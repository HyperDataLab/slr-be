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
const SCAN_LIMIT = 20;

export class SlrArtifactGenerationWorker {
  private running = false;
  private active = new Map<string, Promise<void>>();
  private pending: string[] = [];
  private pendingIds = new Set<string>();
  private jobRetryTimers = new Map<string, NodeJS.Timeout>();
  private retryTimer?: NodeJS.Timeout;
  private unsubscribeWakeup?: () => void;
  private scanning = false;
  private recoveryHasMore = false;
  private readonly scanBackoff = new QueueScanBackoff();
  private readonly service = new SlrArtifactsService();

  start(): void {
    if (this.running || env.NODE_ENV === 'test') return;
    this.running = true;
    this.scanBackoff.reset();
    this.recoveryHasMore = false;
    this.unsubscribeWakeup = subscribeToQueueWakeup('slr-artifact-generation', ({ key }) => this.enqueue(key));
    void this.scan();
    logger.info({ concurrency: CONCURRENCY }, 'SLR artifact generation worker started');
  }

  async stop(): Promise<void> {
    this.running = false;
    this.unsubscribeWakeup?.();
    this.unsubscribeWakeup = undefined;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    for (const timer of this.jobRetryTimers.values()) clearTimeout(timer);
    this.jobRetryTimers.clear();
    this.pending = [];
    this.pendingIds.clear();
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
    if (this.scanning) return;
    this.scanning = true;
    try {
      const nowMs = Date.now();
      const snapshot = await db.collection(SLR_ARTIFACT_GENERATION_JOBS)
        .where('leaseUntilMs', '<=', nowMs)
        .limit(SCAN_LIMIT)
        .get();
      this.scanBackoff.reset();
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
      const candidates = snapshot.docs.filter((document) => {
        const job = document.data();
        return job.status === 'QUEUED' || (job.status === 'PROCESSING' && Number(job.leaseUntilMs || 0) <= nowMs);
      });
      this.recoveryHasMore = snapshot.size === SCAN_LIMIT && candidates.length > 0;
      for (const document of candidates) this.enqueue(document.id);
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
      this.continueRecoveryIfDrained();
    }
  }

  private enqueue(jobId: string): void {
    if (!this.running) return;
    const retryTimer = this.jobRetryTimers.get(jobId);
    if (retryTimer) clearTimeout(retryTimer);
    this.jobRetryTimers.delete(jobId);
    if (this.active.has(jobId)) return;
    if (this.pendingIds.has(jobId)) return;
    this.pendingIds.add(jobId);
    this.pending.push(jobId);
    this.pump();
  }

  private pump(): void {
    while (this.running && this.active.size < CONCURRENCY && this.pending.length) {
      const jobId = this.pending.shift()!;
      this.pendingIds.delete(jobId);
      if (this.active.has(jobId)) continue;
      const promise = this.processJob(jobId).catch((error) => {
        logger.error({ err: error, jobId }, 'SLR artifact generation job crashed');
        this.scheduleJobRetry(jobId);
      }).finally(() => {
        this.active.delete(jobId);
        this.pump();
        this.continueRecoveryIfDrained();
      });
      this.active.set(jobId, promise);
    }
  }

  private scheduleJobRetry(jobId: string): void {
    const retryInMs = Math.max(LEASE_MS, this.scanBackoff.recordFailure());
    const previous = this.jobRetryTimers.get(jobId);
    if (previous) clearTimeout(previous);
    const timer = setTimeout(() => {
      this.jobRetryTimers.delete(jobId);
      this.enqueue(jobId);
    }, retryInMs);
    timer.unref();
    this.jobRetryTimers.set(jobId, timer);
  }

  private continueRecoveryIfDrained(): void {
    if (!this.running || this.scanning || this.active.size || this.pending.length || this.jobRetryTimers.size || !this.recoveryHasMore) return;
    this.recoveryHasMore = false;
    void this.scan();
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
