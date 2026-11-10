import { randomUUID } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { AppError } from '../../shared/errors/app-error.js';
import { QueueScanBackoff } from '../../shared/utils/queue-scan-backoff.js';
import { subscribeToQueueWakeup } from '../../shared/utils/queue-wakeup.js';
import { enqueuePaperAiAnalysis, paperSourceRevision } from './paper-ai-analysis.queue.js';
import { PaperAiAnalysisService, MAX_INACTIVE_LEASE } from './paper-ai-analysis.service.js';
import { PAPER_AI_ANALYSIS_COLLECTION } from './paper-ai-analysis.types.js';

import { PAPERS_COLLECTION, papersForProject } from '../papers/paper-collection.js';
const logger = createLogger('PAPER_AI_ANALYSIS_WORKER');
const LEASE_MS = 180_000;
const SHUTDOWN_WAIT_MS = 10_000;
const SCAN_LIMIT = 20;

export class PaperAiAnalysisWorker {
  private running = false;
  private active = new Map<string, Promise<void>>();
  private pending: string[] = [];
  private pendingIds = new Set<string>();
  private retryAfterActive = new Set<string>();
  private jobRetryTimers = new Map<string, NodeJS.Timeout>();
  private retryTimer?: NodeJS.Timeout;
  private unsubscribeWakeup?: () => void;
  private scanning = false;
  private recoveryHasMore = false;
  private readonly scanBackoff = new QueueScanBackoff();
  private readonly service = new PaperAiAnalysisService();

  start(): void {
    if (this.running) return;
    if (env.NODE_ENV === 'test') return;
    this.running = true;
    this.scanBackoff.reset();
    this.recoveryHasMore = false;
    this.unsubscribeWakeup = subscribeToQueueWakeup('paper-ai-analysis', ({ key }) => this.enqueue(key));
    void this.scan();
    logger.info({ concurrency: 2 }, 'Paper AI analysis worker started');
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
    this.retryAfterActive.clear();
    if (!this.active.size) return;
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([...this.active.values()]),
      new Promise<void>((resolve) => { timeout = setTimeout(resolve, SHUTDOWN_WAIT_MS); }),
    ]);
    if (timeout) clearTimeout(timeout);
  }

  /** Run one queued analysis synchronously for the local emulator corpus seeder. */
  async processPaperOnce(projectId: string, paperId: string): Promise<void> {
    await this.processDocument(`${PAPERS_COLLECTION}/${paperId}/${PAPER_AI_ANALYSIS_COLLECTION}/current`, projectId);
  }

  private async scan(): Promise<void> {
    if (!this.running || this.scanBackoff.shouldWait()) return;
    if (this.scanning) return;
    this.scanning = true;
    try {
      const snapshot = await db.collectionGroup(PAPER_AI_ANALYSIS_COLLECTION)
        .where('leaseUntilMs', '<=', Date.now())
        .limit(SCAN_LIMIT)
        .get();
      this.scanBackoff.reset();
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
      const candidates = snapshot.docs.filter((document) => {
        const data = document.data();
        return data.status === 'QUEUED' || (data.status === 'PROCESSING' && Number(data.leaseUntilMs || 0) <= Date.now());
      });
      this.recoveryHasMore = snapshot.size === SCAN_LIMIT && candidates.length > 0;
      for (const document of candidates) this.enqueue(document.ref.path);
    } catch (error) {
      const retryInMs = this.scanBackoff.recordFailure();
      logger.warn({ err: error, retryInMs }, 'Paper AI analysis queue scan failed');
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

  private enqueue(path: string): void {
    if (!this.running) return;
    const retryTimer = this.jobRetryTimers.get(path);
    if (retryTimer) clearTimeout(retryTimer);
    this.jobRetryTimers.delete(path);
    if (this.active.has(path)) {
      this.retryAfterActive.add(path);
      return;
    }
    if (this.pendingIds.has(path)) return;
    this.pendingIds.add(path);
    this.pending.push(path);
    this.pump();
  }

  private pump(): void {
    while (this.running && this.active.size < 2 && this.pending.length) {
      const path = this.pending.shift()!;
      this.pendingIds.delete(path);
      if (this.active.has(path)) continue;
      const promise = this.processDocument(path).catch((error) => {
        logger.error({ err: error, path }, 'Paper AI analysis job crashed');
        this.scheduleJobRetry(path);
      }).finally(() => {
        this.active.delete(path);
        if (this.retryAfterActive.delete(path)) this.enqueue(path);
        this.pump();
        this.continueRecoveryIfDrained();
      });
      this.active.set(path, promise);
    }
  }

  private scheduleJobRetry(path: string): void {
    const retryInMs = Math.max(LEASE_MS, this.scanBackoff.recordFailure());
    const previous = this.jobRetryTimers.get(path);
    if (previous) clearTimeout(previous);
    const timer = setTimeout(() => {
      this.jobRetryTimers.delete(path);
      this.enqueue(path);
    }, retryInMs);
    timer.unref();
    this.jobRetryTimers.set(path, timer);
  }

  private continueRecoveryIfDrained(): void {
    if (!this.running || this.scanning || this.active.size || this.pending.length || this.jobRetryTimers.size || !this.recoveryHasMore) return;
    this.recoveryHasMore = false;
    void this.scan();
  }

  private async processDocument(path: string, knownProjectId?: string): Promise<void> {
    const segments = path.split('/');
    if (segments.length !== 4 || segments[0] !== PAPERS_COLLECTION || segments[2] !== PAPER_AI_ANALYSIS_COLLECTION) return;
    const paperId = segments[1];
    const projectId = knownProjectId ?? String((await db.collection(PAPERS_COLLECTION).doc(paperId).get()).data()?.projectId ?? '');
    if (!projectId) return;
    const ref = db.doc(path);
    const leaseToken = randomUUID();
    const claimed = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return false;
      const data = snapshot.data() ?? {};
      const nowMs = Date.now();
      const isQueued = data.status === 'QUEUED';
      const isExpired = data.status === 'PROCESSING' && Number(data.leaseUntilMs || 0) <= nowMs;
      if (!isQueued && !isExpired) return false;
      const updatedAt = new Date(nowMs).toISOString();
      transaction.update(ref, {
        status: 'PROCESSING',
        leaseToken,
        leaseUntilMs: nowMs + LEASE_MS,
        attempts: Number(data.attempts || 0) + 1,
        updatedAt,
      });
      transaction.set(ref.parent.parent!, { aiPaperAnalysis: {
        status: 'PROCESSING', sourceRevision: data.sourceRevision ?? null,
        sourceLevel: null, updatedAt, argumentCount: 0, error: null,
        humanReviewStatus: 'UNREVIEWED', evidenceReviewedCount: 0, evidenceCount: 0,
        edgeReviewedCount: 0, edgeCount: 0,
      } }, { merge: true });
      return true;
    });
    if (!claimed) return;

    try {
      const sourcePaper = await papersForProject(db.collection('projects').doc(projectId)).doc(paperId).get();
      if (!sourcePaper.exists) throw new AppError('Paper no longer exists', 404, 'PAPER_NOT_FOUND');
      const currentRevision = paperSourceRevision(sourcePaper.data() ?? {});
      const queued = await ref.get();
      const queuedData = queued.data() ?? {};
      if (queuedData.leaseToken !== leaseToken) return;
      if (queuedData.sourceRevision !== currentRevision) {
        await enqueuePaperAiAnalysis(projectId, paperId, { force: true });
        return;
      }

      const result = await this.service.generatePaper(projectId, paperId);
      const now = new Date().toISOString();
      await db.runTransaction(async (transaction) => {
        const current = await transaction.get(ref);
        if (!current.exists || current.get('leaseToken') !== leaseToken) return;
        transaction.set(ref, {
          status: 'COMPLETED',
          sourceRevision: result.source.source_revision,
          sourceLevel: result.source.level,
          result,
          completedAt: now,
          updatedAt: now,
          leaseToken: null,
          leaseUntilMs: MAX_INACTIVE_LEASE,
          error: null,
        }, { merge: true });
        transaction.set(ref.parent.parent!, { aiPaperAnalysis: {
          status: 'COMPLETED', sourceRevision: result.source.source_revision,
          sourceLevel: result.source.level, updatedAt: now,
          argumentCount: result.toulmin_arguments.length, error: null,
          humanReviewStatus: result.human_review?.decision ?? 'UNREVIEWED',
          evidenceReviewedCount: result.human_review?.evidence_reviewed_count ?? 0,
          evidenceCount: result.human_review?.evidence_count ?? 0,
          edgeReviewedCount: result.human_review?.edge_reviewed_count ?? 0,
          edgeCount: result.human_review?.edge_count ?? 0,
        } }, { merge: true });
      });
      logger.info({ projectId, paperId, contentLevel: result.source.level, arguments: result.toulmin_arguments.length }, 'Paper AI analysis completed');
    } catch (error) {
      const known = error instanceof AppError;
      const failure = {
        code: known ? error.code : 'PAPER_AI_ANALYSIS_FAILED',
        message: known ? error.message : 'Paper AI analysis failed; retry it from the synthesis workspace.',
      };
      const now = new Date().toISOString();
      await db.runTransaction(async (transaction) => {
        const current = await transaction.get(ref);
        if (!current.exists || current.get('leaseToken') !== leaseToken) return;
        transaction.set(ref, {
          status: 'FAILED', error: failure, updatedAt: now,
          leaseToken: null, leaseUntilMs: MAX_INACTIVE_LEASE,
        }, { merge: true });
        transaction.set(ref.parent.parent!, { aiPaperAnalysis: {
          status: 'FAILED', sourceRevision: current.get('sourceRevision') ?? null,
          sourceLevel: null, updatedAt: now, argumentCount: 0, error: failure,
        } }, { merge: true });
      });
      logger.warn({ err: error, projectId, paperId, code: failure.code }, 'Paper AI analysis failed');
    }
  }
}

export const paperAiAnalysisWorker = new PaperAiAnalysisWorker();
