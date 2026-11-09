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

export class PaperReferenceExtractionWorker {
  private running = false;
  private active = new Map<string, Promise<void>>();
  private retryTimer?: NodeJS.Timeout;
  private unsubscribeWakeup?: () => void;
  private scanning = false;
  private scanRequested = false;
  private readonly scanBackoff = new QueueScanBackoff();
  private readonly service = new CandidatePapersService();

  start(): void {
    if (this.running || env.NODE_ENV === 'test') return;
    this.running = true;
    this.scanBackoff.reset();
    this.scanRequested = false;
    this.unsubscribeWakeup = subscribeToQueueWakeup('paper-reference-extraction', () => void this.scan());
    void this.scan();
    logger.info({ concurrency: CONCURRENCY }, 'Paper reference extraction worker started');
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
      const snapshot = await db.collection(PAPER_REFERENCE_EXTRACTION_JOBS)
        .where('leaseUntilMs', '<=', nowMs)
        .limit(20)
        .get();
      this.scanBackoff.reset();
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
      const candidates = snapshot.docs.filter((document) => {
        const data = document.data();
        return data.status === 'QUEUED' || (data.status === 'PROCESSING' && Number(data.leaseUntilMs || 0) <= nowMs);
      }).slice(0, remainingSlots);

      for (const document of candidates) {
        if (this.active.has(document.id)) continue;
        const jobId = String(document.get('jobId') || '');
        const job = this.processDocument(document.id, jobId).catch((error) => {
          logger.error({ err: error, paperId: document.id, jobId }, 'Paper reference extraction job crashed');
        });
        this.active.set(document.id, job);
        void job.finally(() => {
          this.active.delete(document.id);
          if (this.running) void this.scan();
        });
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
      if (this.scanRequested && this.running) {
        this.scanRequested = false;
        void this.scan();
      }
    }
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
