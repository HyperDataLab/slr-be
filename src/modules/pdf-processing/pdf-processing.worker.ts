import { createHash, randomUUID } from 'node:crypto';
import { uploadToCloudinary } from '../../config/cloudinary.js';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { QueueScanBackoff } from '../../shared/utils/queue-scan-backoff.js';
import { DeduplicationService } from '../deduplication/deduplication.service.js';
import { PdfProcessingError } from '../grobid/grobid.errors.js';
import { GrobidService } from '../grobid/grobid.service.js';
import { assertPdfBuffer } from '../grobid/pdf-validation.js';
import { parseTei, TEI_PARSER_VERSION, type TeiDocument } from '../grobid/tei-parser.js';
import {
  bibliographyPatch, hydratePaper, paperBibliography, uploadProcessedPaperMarkdown,
  type PaperAsset, type PaperBibliography,
} from '../papers/paper-assets.js';
import { buildFullTextInfo, renderPaperMarkdown } from '../papers/paper-markdown.js';
import type { Paper } from '../papers/papers.types.js';
import { researchRepository } from '../research-repository/research-repository.service.js';
import type { ArtifactProvenance } from '../research-repository/repository.types.js';
import { buildStructuredSections } from '../structured-sections/structured-sections.builder.js';
import { researchWorkProcessingFolder } from '../papers/paper-storage-paths.js';
import { enqueuePaperAiAnalysis } from '../paper-ai-analysis/paper-ai-analysis.queue.js';
import { downloadPaperPdf, PDF_DOWNLOAD_TIMEOUT_MS } from './pdf-download.js';
import {
  PDF_JOBS_COLLECTION,
  type PdfJobError,
  type PdfProcessingJob,
} from './pdf-processing.types.js';

import { papersForProject } from '../papers/paper-collection.js';
const logger = createLogger('PDF_WORKER');

const RETRY_BASE_DELAY_MS = 30_000;
const GROBID_RETRY_DELAY_MS = 60_000;
const LEASE_GRACE_MS = 180_000;
const SHUTDOWN_WAIT_MS = 10_000;

const deduplicationService = new DeduplicationService();

const jobsCollection = () => db.collection(PDF_JOBS_COLLECTION);
const paperDocRef = (projectId: string, paperId: string) =>
  papersForProject(db.collection('projects').doc(projectId)).doc(paperId);

const isoNow = () => new Date().toISOString();

function toProcessingError(error: unknown): PdfProcessingError {
  if (error instanceof PdfProcessingError) return error;
  const message = error instanceof Error ? error.message : 'Unexpected error while processing the PDF';
  return new PdfProcessingError('INTERNAL', message, true, { cause: error });
}

function splitPublicId(publicId: string): { folder: string; baseName: string } {
  const slash = publicId.lastIndexOf('/');
  const file = slash >= 0 ? publicId.slice(slash + 1) : publicId;
  return { folder: slash >= 0 ? publicId.slice(0, slash) : '', baseName: file.replace(/\.pdf$/i, '') };
}

/**
 * What is stored as the Work source's `originalMetadata`: the bibliographic header of the TEI only.
 * The parsed body holds tables as string[][], which Firestore rejects (nested arrays), and whole paragraphs
 * that can push the document past its size limit. The full text stays in the TEI and Markdown artifacts.
 */
export function teiSourceMetadata(doc: TeiDocument) {
  return {
    title: doc.title ?? null,
    authors: doc.authors,
    abstract: doc.abstract ?? null,
    keywords: doc.keywords,
    doi: doc.doi ?? null,
    year: doc.year ?? null,
    journal: doc.journal ?? null,
    counts: { sections: doc.sections.length, backSections: doc.backSections.length, references: doc.references.length, figures: doc.figures.length },
  };
}

/** Fill-only merge of GROBID metadata into the existing bibliography. */
export function mergeBibliography(
  current: PaperBibliography,
  doc: TeiDocument,
  provisionalTitle: boolean,
): PaperBibliography {
  const merged: PaperBibliography = { ...current };
  if (doc.title && (provisionalTitle || !merged.title?.trim())) merged.title = doc.title;
  if (!merged.abstract && doc.abstract) merged.abstract = doc.abstract;
  if (!merged.doi && doc.doi) merged.doi = doc.doi;
  if (!merged.year && doc.year) merged.year = doc.year;
  if (!merged.journal && doc.journal) merged.journal = doc.journal;
  if (!merged.authors.length && doc.authors.length) {
    merged.authors = doc.authors.map((author) => ({
      name: author.name,
      ...(author.affiliation ? { affiliation: author.affiliation } : {}),
    }));
  }
  merged.normalizedTitle = deduplicationService.normalizeTitle(merged.title);
  merged.normalizedDoi = deduplicationService.normalizeDoi(merged.doi);
  return merged;
}

type ClaimResult =
  | { kind: 'claimed'; job: PdfProcessingJob }
  | { kind: 'exhausted'; job: PdfProcessingJob }
  | { kind: 'skipped' };

export class PdfProcessingWorker {
  private running = false;
  private queue: string[] = [];
  private queued = new Set<string>();
  private active = new Map<string, Promise<void>>();
  private timers = new Map<string, NodeJS.Timeout>();
  private recoveryTimer?: NodeJS.Timeout;
  private readonly scanBackoff = new QueueScanBackoff();
  private grobid = new GrobidService();

  start(): void {
    if (this.running) return;
    if (!env.PDF_PROCESSING_ENABLED || env.NODE_ENV === 'test') {
      logger.info('PDF processing worker is disabled');
      return;
    }
    this.running = true;
    this.scanBackoff.reset();
    this.grobid.isAlive()
      .then((alive) => logger.info({ alive, url: env.GROBID_URL }, 'GROBID health check'))
      .catch(() => undefined);
    void this.scan();
    logger.info({ concurrency: env.PDF_PROCESSING_CONCURRENCY }, 'PDF processing worker started');
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = undefined;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.queue = [];
    this.queued.clear();
    if (!this.active.size) return;
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([...this.active.values()]),
      new Promise<void>((resolve) => { timeout = setTimeout(resolve, SHUTDOWN_WAIT_MS); }),
    ]);
    if (timeout) clearTimeout(timeout);
  }

  /** Never awaited by HTTP handlers. */
  kick(jobId: string): void {
    if (!this.running || this.queued.has(jobId) || this.active.has(jobId)) return;
    const timer = this.timers.get(jobId);
    if (timer) clearTimeout(timer);
    this.timers.delete(jobId);
    this.queued.add(jobId);
    this.queue.push(jobId);
    this.pump();
  }

  private scheduleKick(jobId: string, delayMs: number): void {
    const previous = this.timers.get(jobId);
    if (previous) clearTimeout(previous);
    const timer = setTimeout(() => {
      this.timers.delete(jobId);
      this.kick(jobId);
    }, delayMs);
    timer.unref();
    this.timers.set(jobId, timer);
  }

  private pump(): void {
    while (this.running && this.active.size < env.PDF_PROCESSING_CONCURRENCY && this.queue.length) {
      const jobId = this.queue.shift()!;
      this.queued.delete(jobId);
      const promise = this.processJob(jobId)
        .catch((error) => {
          logger.error({ err: error, jobId }, 'PDF processing job crashed');
          void this.scan();
        })
        .finally(() => {
          this.active.delete(jobId);
          this.pump();
        });
      this.active.set(jobId, promise);
    }
  }

  /** Recovers jobs left behind by a restart and picks up due retries. */
  async scan(): Promise<void> {
    if (!this.running || this.scanBackoff.shouldWait()) return;
    try {
      const snapshot = await jobsCollection().where('status', 'in', ['PENDING', 'PROCESSING']).get();
      const now = Date.now();
      this.scanBackoff.reset();
      for (const doc of snapshot.docs) {
        const job = doc.data() as PdfProcessingJob;
        const due = job.status === 'PENDING' && Date.parse(job.nextAttemptAt) <= now;
        const expired = job.status === 'PROCESSING' && (!job.leaseUntil || Date.parse(job.leaseUntil) < now);
        if (due || expired) {
          this.kick(doc.id);
        } else if (job.status === 'PENDING') {
          const retryAt = Date.parse(job.nextAttemptAt);
          if (Number.isFinite(retryAt)) this.scheduleKick(doc.id, Math.max(1_000, retryAt - now));
        } else if (job.leaseUntil) {
          const leaseAt = Date.parse(job.leaseUntil);
          if (Number.isFinite(leaseAt)) this.scheduleKick(doc.id, Math.max(1_000, leaseAt - now));
        }
      }
    } catch (error) {
      const retryInMs = this.scanBackoff.recordFailure();
      logger.error({ err: error, retryInMs }, 'PDF processing job scan failed');
      this.recoveryTimer = setTimeout(() => {
        this.recoveryTimer = undefined;
        void this.scan();
      }, retryInMs);
      this.recoveryTimer.unref();
    }
  }

  private async claim(jobId: string): Promise<ClaimResult> {
    const ref = jobsCollection().doc(jobId);
    return db.runTransaction(async (transaction): Promise<ClaimResult> => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return { kind: 'skipped' };
      const job = snapshot.data() as PdfProcessingJob;
      const nowMs = Date.now();
      const due = job.status === 'PENDING' && Date.parse(job.nextAttemptAt) <= nowMs;
      const expired = job.status === 'PROCESSING' && (!job.leaseUntil || Date.parse(job.leaseUntil) < nowMs);
      if (!due && !expired) return { kind: 'skipped' };

      const now = new Date(nowMs).toISOString();
      if (expired && job.attempts >= job.maxAttempts) {
        const lastError: PdfJobError = {
          code: 'LEASE_EXPIRED',
          message: 'Processing did not finish before the lease expired',
          retryable: false,
        };
        const failed = { ...job, status: 'FAILED' as const, lastError, finishedAt: now, updatedAt: now };
        transaction.update(ref, { status: 'FAILED', lastError, finishedAt: now, updatedAt: now, leaseUntil: FieldValue.delete() });
        return { kind: 'exhausted', job: failed };
      }

      const leaseUntil = new Date(nowMs + PDF_DOWNLOAD_TIMEOUT_MS + env.GROBID_FULLTEXT_TIMEOUT_MS + LEASE_GRACE_MS).toISOString();
      const claimed: PdfProcessingJob = {
        ...job,
        status: 'PROCESSING',
        attempts: job.attempts + 1,
        claimToken: randomUUID(),
        startedAt: now,
        leaseUntil,
        updatedAt: now,
      };
      transaction.update(ref, {
        status: 'PROCESSING',
        attempts: claimed.attempts,
        claimToken: claimed.claimToken,
        startedAt: now,
        leaseUntil,
        updatedAt: now,
      });
      return { kind: 'claimed', job: claimed };
    });
  }

  /** A worker may write only while its own claim still owns the job. */
  private async updateJob(job: PdfProcessingJob, patch: Record<string, unknown>): Promise<boolean> {
    const ref = jobsCollection().doc(job.id);
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const current = snapshot.exists ? snapshot.data() as PdfProcessingJob : undefined;
      if (!current || current.pdfPublicId !== job.pdfPublicId || current.claimToken !== job.claimToken) return false;
      transaction.update(ref, { ...patch, updatedAt: isoNow() });
      return true;
    });
  }

  /** `patch` may be a function of the paper as read inside the fenced transaction. */
  private async updatePaperIfCurrent(
    job: PdfProcessingJob,
    patch: Record<string, unknown> | ((paper: Paper) => Record<string, unknown>),
  ): Promise<boolean> {
    const ref = paperDocRef(job.projectId, job.paperId);
    return db.runTransaction(async (transaction) => {
      const jobSnapshot = await transaction.get(jobsCollection().doc(job.id));
      const snapshot = await transaction.get(ref);
      const currentJob = jobSnapshot.exists ? jobSnapshot.data() as PdfProcessingJob : undefined;
      if (!currentJob || currentJob.pdfPublicId !== job.pdfPublicId || currentJob.claimToken !== job.claimToken
        || !snapshot.exists || (snapshot.data() as Paper).pdf?.storagePath !== job.pdfPublicId) return false;
      const fields = typeof patch === 'function' ? patch(snapshot.data() as Paper) : patch;
      transaction.update(ref, { ...fields, updatedAt: isoNow() });
      return true;
    });
  }

  /**
   * Inline bibliography written with the fenced completion update. Fill-only against the doc's
   * current fields (user edits made during processing win). Docs without inline bibliography
   * (legacy, not backfilled) keep reading the Markdown, so nothing is written for them.
   */
  private inlineBibliographyPatch(doc: TeiDocument): (paper: Paper) => Record<string, unknown> {
    return (paper) => {
      const inline = typeof paper.title === 'string' && paper.title.trim() && Array.isArray(paper.authors);
      if (!env.PAPER_BIBLIOGRAPHY_INLINE || !inline) return {};
      return bibliographyPatch(mergeBibliography(paperBibliography(paper), doc, Boolean(paper.pdf?.provisionalTitle)));
    };
  }

  /** Best-effort GROBID version for provenance; a failure here must never fail the job. */
  private async grobidVersion(): Promise<string | null> {
    try {
      return await this.grobid.getVersion();
    } catch {
      return null;
    }
  }

  /**
   * Publishes the STRUCTURED_SECTIONS artifact next to the Markdown and TEI of the same run. It is derived
   * data, so any failure is logged and the PDF job still completes; the backfill script can add it later.
   */
  private async publishStructuredSections(input: {
    job: PdfProcessingJob; workId: string; folder: string; processingRunId: string; doc: TeiDocument; markdown: string;
    teiArtifactId: string; markdownArtifactId: string;
  }): Promise<void> {
    try {
      const sections = buildStructuredSections(input.doc, input.markdown, {
        workId: input.workId, teiArtifactId: input.teiArtifactId, markdownArtifactId: input.markdownArtifactId,
      });
      const content = Buffer.from(JSON.stringify(sections), 'utf8');
      const uploaded = await uploadToCloudinary(content, {
        folder: input.folder, public_id: 'structured-sections', format: 'json', resource_type: 'raw', type: 'authenticated', overwrite: false,
      });
      await researchRepository.registerArtifact({
        workId: input.workId, kind: 'STRUCTURED_SECTIONS', artifactId: `sections_${input.job.claimToken}`,
        publicId: uploaded.public_id, contentType: 'application/json', sourceArtifactId: input.teiArtifactId,
        processingRunId: input.processingRunId, checksum: createHash('sha256').update(content).digest('hex'), sizeBytes: content.byteLength,
        projectId: input.job.projectId, deliveryType: 'authenticated',
        provenance: {
          producer: { type: 'SYSTEM_DERIVED', name: 'slr-tei-parser', version: TEI_PARSER_VERSION, model: null, promptVersions: null },
          parserVersion: TEI_PARSER_VERSION,
        },
      });
    } catch (error) {
      logger.warn({ err: error, jobId: input.job.id, workId: input.workId }, 'Structured sections were not published');
    }
  }

  async processJob(jobId: string): Promise<void> {
    const claim = await this.claim(jobId);
    if (claim.kind === 'skipped') return;
    if (claim.kind === 'exhausted') {
      await this.updatePaperIfCurrent(claim.job, {
        'pdf.processingStatus': 'FAILED',
        'pdf.processingError': { code: claim.job.lastError!.code, message: claim.job.lastError!.message },
      });
      return;
    }

    const job = claim.job;
    const startedAt = Date.now();
    try {
      const paperSnapshot = await paperDocRef(job.projectId, job.paperId).get();
      const paper = paperSnapshot.exists ? (paperSnapshot.data() as Paper) : undefined;
      if (!paper || paper.pdf?.storagePath !== job.pdfPublicId) {
        await this.updateJob(job, {
          status: 'COMPLETED',
          lastError: { code: 'SUPERSEDED', message: 'The PDF was replaced or the paper was deleted', retryable: false },
          finishedAt: isoNow(),
          leaseUntil: FieldValue.delete(),
        });
        return;
      }
      if (!await this.updatePaperIfCurrent(job, { 'pdf.processingStatus': 'PROCESSING' })) return;

      // An unavailable GROBID instance is a deployment outage, not a bad PDF.
      // Check before downloading the asset so offline periods do not waste bandwidth.
      if (!await this.grobid.isAlive()) {
        throw new PdfProcessingError('GROBID_UNAVAILABLE', 'GROBID service is unreachable', true);
      }

      const hydrated = await hydratePaper(paper);
      const current = paperBibliography(hydrated);

      const pdfBuffer = await downloadPaperPdf(job.pdfPublicId, paper.pdf.deliveryType);
      assertPdfBuffer(pdfBuffer);
      const tei = await this.grobid.processFulltext(pdfBuffer);
      const doc = parseTei(tei);

      const merged = mergeBibliography(current, doc, Boolean(paper.pdf?.provisionalTitle));
      const resolved = await researchRepository.resolveOrCreateWork({
        metadata: { title: merged.title, normalizedTitle: merged.normalizedTitle, abstract: merged.abstract, authors: merged.authors, doi: merged.doi, normalizedDoi: merged.normalizedDoi, publicationYear: merged.year, venue: merged.journal },
        identifier: { doi: merged.normalizedDoi },
        source: { provider: 'GROBID', externalId: job.id, originalMetadata: teiSourceMetadata(doc), priority: 80 },
        projectId: job.projectId,
        internalIdentity: `${job.projectId}:${job.paperId}`,
      });
      const info = buildFullTextInfo(doc);
      const markdown = renderPaperMarkdown(merged, doc, info);

      const { baseName } = splitPublicId(job.pdfPublicId);
      const existing: PaperAsset = paper.metadataFile ?? {
        publicId: `${baseName}.md`,
        url: '',
        fileName: `${baseName}.md`,
      };
      // Each processing attempt has an immutable Work-first namespace.
      const processingRunId = `${job.id}_${job.claimToken}`;
      const storageLocation = await researchRepository.getStorageLocation(resolved.workId);
      const folder = researchWorkProcessingFolder(resolved.workId, processingRunId, storageLocation);
      const outputPublicId = `${folder}/fulltext.md`;
      const metadataFile = await uploadProcessedPaperMarkdown(outputPublicId, existing.fileName, markdown, merged);
      const teiUpload = await uploadToCloudinary(Buffer.from(tei, 'utf8'), {
        folder, public_id: 'fulltext.tei', resource_type: 'raw', type: 'authenticated', overwrite: false,
      });
      const pdfArtifact = (await researchRepository.listArtifactsForProject(resolved.workId, job.projectId))
        .find((artifact) => artifact.publicId === job.pdfPublicId);
      const grobidVersion = await this.grobidVersion();
      const grobidProvenance: ArtifactProvenance = {
        producer: { type: 'GROBID', name: 'GROBID', version: grobidVersion, model: null, promptVersions: null },
        parserVersion: TEI_PARSER_VERSION,
      };
      const markdownArtifactId = `fulltext_${job.claimToken}`;
      const teiArtifactId = `tei_${job.claimToken}`;
      await researchRepository.registerArtifact({
        workId: resolved.workId, kind: 'FULLTEXT_MARKDOWN', artifactId: markdownArtifactId,
        publicId: metadataFile.publicId, contentType: 'text/markdown', sourceArtifactId: pdfArtifact?.artifactId || null,
        processingRunId, checksum: metadataFile.checksum, sizeBytes: Buffer.byteLength(markdown), projectId: job.projectId,
        deliveryType: metadataFile.deliveryType, provenance: grobidProvenance,
      });
      await researchRepository.registerArtifact({
        workId: resolved.workId, kind: 'GROBID_TEI', artifactId: teiArtifactId,
        publicId: teiUpload.public_id, contentType: 'application/tei+xml', sourceArtifactId: pdfArtifact?.artifactId || null,
        processingRunId, checksum: createHash('sha256').update(tei).digest('hex'), sizeBytes: Buffer.byteLength(tei), projectId: job.projectId,
        deliveryType: 'authenticated', provenance: grobidProvenance,
      });
      await this.publishStructuredSections({
        job, workId: resolved.workId, folder, processingRunId, doc, markdown, teiArtifactId, markdownArtifactId,
      });
      let updated = false;
      try {
        const inlinePatch = this.inlineBibliographyPatch(doc);
        updated = await this.updatePaperIfCurrent(job, (currentPaper) => ({
          ...inlinePatch(currentPaper),
          workId: resolved.workId,
          metadataFile,
          'pdf.processingStatus': 'COMPLETED',
          'pdf.grobidExtracted': true,
          'pdf.fullText': info,
          'pdf.processingError': null,
          'pdf.provisionalTitle': false,
        }));
      } finally {
        // Keep published output immutable; reconciliation can mark unreferenced attempts.
      }
      await this.updateJob(job, {
        status: 'COMPLETED',
        finishedAt: isoNow(),
        leaseUntil: FieldValue.delete(),
        lastError: updated
          ? FieldValue.delete()
          : { code: 'SUPERSEDED', message: 'The PDF was replaced during processing', retryable: false },
      });
      if (updated) await enqueuePaperAiAnalysis(job.projectId, job.paperId, { force: true }).catch((error) => {
        logger.warn({ err: error, projectId: job.projectId, paperId: job.paperId }, 'Could not queue paper AI analysis after full-text processing');
      });
      logger.info(
        { jobId, projectId: job.projectId, paperId: job.paperId, durationMs: Date.now() - startedAt, status: info.status },
        'PDF full-text processing completed',
      );
    } catch (error) {
      await this.handleFailure(job, toProcessingError(error));
    }
  }

  private async handleFailure(job: PdfProcessingJob, error: PdfProcessingError): Promise<void> {
    const lastError: PdfJobError = { code: error.code, message: error.message, retryable: error.retryable };
    logger.warn(
      { err: error, jobId: job.id, attempts: job.attempts, maxAttempts: job.maxAttempts, code: error.code },
      'PDF full-text processing failed',
    );
    try {
      // Keep outage retries pending until GROBID recovers. A connection refusal must
      // not exhaust the PDF's attempt budget while the dependency is offline.
      const grobidUnavailable = error.code === 'GROBID_UNAVAILABLE';
      if (error.retryable && (grobidUnavailable || job.attempts < job.maxAttempts)) {
        const delay = grobidUnavailable
          ? GROBID_RETRY_DELAY_MS
          : RETRY_BASE_DELAY_MS * 2 ** (job.attempts - 1);
        await this.updateJob(job, {
          status: 'PENDING',
          ...(grobidUnavailable ? { attempts: Math.max(0, job.attempts - 1) } : {}),
          nextAttemptAt: new Date(Date.now() + delay).toISOString(),
          lastError,
          leaseUntil: FieldValue.delete(),
        });
        await this.updatePaperIfCurrent(job, {
          'pdf.processingStatus': 'PENDING',
          'pdf.processingError': { code: error.code, message: error.message },
        });
        this.scheduleKick(job.id, delay);
        return;
      }
      await this.updateJob(job, {
        status: 'FAILED',
        lastError,
        finishedAt: isoNow(),
        leaseUntil: FieldValue.delete(),
      });
      await this.updatePaperIfCurrent(job, {
        'pdf.processingStatus': 'FAILED',
        'pdf.processingError': { code: error.code, message: error.message },
      });
    } catch (persistError) {
      logger.error({ err: persistError, jobId: job.id }, 'Could not persist PDF processing failure');
    }
  }
}

export const pdfProcessingWorker = new PdfProcessingWorker();
