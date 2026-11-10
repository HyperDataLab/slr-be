import { randomUUID } from 'node:crypto';
import type { DocumentReference } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { AppError } from '../../shared/errors/app-error.js';
import { QueueScanBackoff } from '../../shared/utils/queue-scan-backoff.js';
import { subscribeToQueueWakeup } from '../../shared/utils/queue-wakeup.js';
import { CandidatePapersService } from './candidate-papers.service.js';
import { PAPER_REFERENCE_EXTRACTION_JOBS, type PaperReferenceExtractionJob } from './paper-reference-extraction.jobs.js';

const logger = createLogger('PAPER_REFERENCE_EXTRACTION_WORKER');
const LEASE_MS = 60_000;
const LEASE_RENEW_INTERVAL_MS = 20_000;
const MAX_INACTIVE_LEASE = Number.MAX_SAFE_INTEGER;
const CONCURRENCY = 2;
const SHUTDOWN_WAIT_MS = 10_000;
const SCAN_LIMIT = 20;

export class PaperReferenceExtractionWorker {
  private running = false;
  private active = new Map<string, Promise<void>>();
  private pending: Array<{ paperId: string; jobId: string; key: string }> = [];
  private pendingIds = new Set<string>();
  private jobRetryTimers = new Map<string, NodeJS.Timeout>();
  private retryTimer?: NodeJS.Timeout;
  private unsubscribeWakeup?: () => void;
  private scanning = false;
  private recoveryHasMore = false;
  private readonly scanBackoff = new QueueScanBackoff();
  private readonly service = new CandidatePapersService();

  start(): void {
    if (this.running || env.NODE_ENV === 'test') return;
    this.running = true;
    this.scanBackoff.reset();
    this.recoveryHasMore = false;
    this.unsubscribeWakeup = subscribeToQueueWakeup('paper-reference-extraction', ({ key, token }) => {
      if (token) this.enqueue(key, token);
    });
    void this.scan();
    logger.info({ concurrency: CONCURRENCY }, 'Paper reference extraction worker started');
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
      const snapshot = await db.collection(PAPER_REFERENCE_EXTRACTION_JOBS)
        .where('leaseUntilMs', '<=', nowMs)
        .limit(SCAN_LIMIT)
        .get();
      this.scanBackoff.reset();
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
      const candidates = snapshot.docs.filter((document) => {
        const data = document.data();
        return data.status === 'QUEUED' || (data.status === 'PROCESSING' && Number(data.leaseUntilMs || 0) <= nowMs);
      });
      this.recoveryHasMore = snapshot.size === SCAN_LIMIT && candidates.length > 0;

      for (const document of candidates) {
        const jobId = String(document.get('jobId') || '');
        if (jobId) this.enqueue(document.id, jobId);
      }
    } catch (error) {
      const retryInMs = this.scanBackoff.recordFailure();
      logger.warn({ err: error, retryInMs }, 'Paper reference extraction queue scan failed');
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

  private enqueue(paperId: string, jobId: string): void {
    if (!this.running) return;
    const key = `${paperId}:${jobId}`;
    const retryTimer = this.jobRetryTimers.get(key);
    if (retryTimer) clearTimeout(retryTimer);
    this.jobRetryTimers.delete(key);
    if (this.active.has(key) || this.pendingIds.has(key)) return;
    this.pendingIds.add(key);
    this.pending.push({ paperId, jobId, key });
    this.pump();
  }

  private pump(): void {
    while (this.running && this.active.size < CONCURRENCY && this.pending.length) {
      const queued = this.pending.shift()!;
      this.pendingIds.delete(queued.key);
      if (this.active.has(queued.key)) continue;
      const promise = this.processDocument(queued.paperId, queued.jobId).catch((error) => {
        logger.error({ err: error, paperId: queued.paperId, jobId: queued.jobId }, 'Paper reference extraction job crashed');
        this.scheduleJobRetry(queued.paperId, queued.jobId, queued.key);
      }).finally(() => {
        this.active.delete(queued.key);
        this.pump();
        this.continueRecoveryIfDrained();
      });
      this.active.set(queued.key, promise);
    }
  }

  private scheduleJobRetry(paperId: string, jobId: string, key: string): void {
    const retryInMs = Math.max(LEASE_MS, this.scanBackoff.recordFailure());
    const previous = this.jobRetryTimers.get(key);
    if (previous) clearTimeout(previous);
    const timer = setTimeout(() => {
      this.jobRetryTimers.delete(key);
      this.enqueue(paperId, jobId);
    }, retryInMs);
    timer.unref();
    this.jobRetryTimers.set(key, timer);
  }

  private continueRecoveryIfDrained(): void {
    if (!this.running || this.scanning || this.active.size || this.pending.length || this.jobRetryTimers.size || !this.recoveryHasMore) return;
    this.recoveryHasMore = false;
    void this.scan();
  }

  private async processDocument(paperId: string, jobId: string): Promise<void> {
    const ref = db.collection(PAPER_REFERENCE_EXTRACTION_JOBS).doc(paperId);
    const leaseToken = randomUUID();
    const claimed = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists || snapshot.get('jobId') !== jobId) return false;
      const data = snapshot.data() as PaperReferenceExtractionJob;
      const nowMs = Date.now();
      const isQueued = data.status === 'QUEUED';
      const isExpired = data.status === 'PROCESSING' && Number(data.leaseUntilMs || 0) <= nowMs;
      if (!isQueued && !isExpired) return false;
      transaction.update(ref, {
        status: 'PROCESSING',
        leaseToken,
        leaseUntilMs: nowMs + LEASE_MS,
        attempts: Number(data.attempts || 0) + 1,
        startedAt: data.startedAt || new Date(nowMs).toISOString(),
        updatedAt: new Date(nowMs).toISOString(),
        error: null,
      });
      return true;
    });
    if (!claimed) return;

    const leaseTimer = setInterval(() => void this.renewLease(ref, jobId, leaseToken), LEASE_RENEW_INTERVAL_MS);
    leaseTimer.unref();
    try {
      const result = await this.service.processReferenceExtraction(paperId);
      const now = new Date().toISOString();
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists || snapshot.get('leaseToken') !== leaseToken || snapshot.get('jobId') !== jobId) return;
        transaction.update(ref, {
          status: 'COMPLETED',
          found: result.found,
          added: result.added,
          completedAt: now,
          updatedAt: now,
          leaseToken: null,
          leaseUntilMs: MAX_INACTIVE_LEASE,
          error: null,
        });
      });
      logger.info({ paperId, jobId, found: result.found, added: result.added }, 'Paper references extracted');
    } catch (error) {
      const failure = error instanceof AppError
        ? { code: error.code, message: error.message }
        : { code: 'REFERENCE_EXTRACTION_FAILED', message: 'Reference extraction failed. Retry the extraction.' };
      const now = new Date().toISOString();
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists || snapshot.get('leaseToken') !== leaseToken || snapshot.get('jobId') !== jobId) return;
        transaction.update(ref, {
          status: 'FAILED',
          error: failure,
          completedAt: now,
          updatedAt: now,
          leaseToken: null,
          leaseUntilMs: MAX_INACTIVE_LEASE,
        });
      });
      logger.warn({ err: error, paperId, jobId, code: failure.code }, 'Paper reference extraction failed');
    } finally {
      clearInterval(leaseTimer);
    }
  }

  private async renewLease(ref: DocumentReference, jobId: string, leaseToken: string): Promise<void> {
    try {
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists || snapshot.get('jobId') !== jobId || snapshot.get('leaseToken') !== leaseToken) return;
        transaction.update(ref, { leaseUntilMs: Date.now() + LEASE_MS });
      });
    } catch (error) {
      logger.warn({ err: error, jobId }, 'Could not renew paper reference extraction lease');
    }
  }
}

export const paperReferenceExtractionWorker = new PaperReferenceExtractionWorker();
