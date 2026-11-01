import axios from 'axios';
import { createHash } from 'node:crypto';
import type { DocumentReference } from 'firebase-admin/firestore';
import type { Paper } from '../papers/papers.types.js';
import { hydratePaper, hydratePapers, paperArtifactDeliveryUrl } from '../papers/paper-assets.js';
import { researchWorkProcessingFolder } from '../papers/paper-storage-paths.js';
import { PapersService } from '../papers/papers.service.js';
import { db } from '../../config/firebase.js';
import { uploadToCloudinary } from '../../config/cloudinary.js';
import { researchRepository, identifierKey, normalizeDoi } from '../research-repository/research-repository.service.js';
import { taxonomyLabelsFromProvenance } from '../research-repository/taxonomy-labels.js';
import { tryEnqueuePdfProcessing } from '../pdf-processing/pdf-processing.service.js';
import { assertUploadablePdf } from '../grobid/pdf-validation.js';
import { ConflictError, BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { fullTextMappingSchema, newPaperMetadataSchema, paperFetcherAnalysisSchema } from './paper-analysis.schemas.js';
import { resolveAnalysisSchemaVersion, type AnalysisSchemaSupport } from './analysis-schema-registry.js';

import { papersForProject } from '../papers/paper-collection.js';
const MAX_ANALYSIS_BYTES = 10 * 1024 * 1024;
const MAX_MARKDOWN_BYTES = 15 * 1024 * 1024;
const MAX_FULLTEXT_MAPPING_BYTES = 25 * 1024 * 1024;
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const nowIso = () => new Date().toISOString();

export function validatePaperAnalysisFiles(analysis: AnalysisUploadFile, markdown?: AnalysisUploadFile, pdf?: AnalysisUploadFile): void {
  if (!analysis.originalname.toLowerCase().endsWith('.json') || !['application/json', 'text/json', 'application/octet-stream'].includes(analysis.mimetype)) {
    throw new BadRequestError('Analysis must be a .json file', 'INVALID_ANALYSIS_FILE_TYPE');
  }
  if (analysis.size > MAX_ANALYSIS_BYTES) throw new BadRequestError('Analysis JSON exceeds 10 MB', 'ANALYSIS_TOO_LARGE');
  if (markdown) {
    if (!/\.(?:md|markdown)$/i.test(markdown.originalname) || !['text/markdown', 'text/plain', 'application/octet-stream'].includes(markdown.mimetype)) {
      throw new BadRequestError('Full text must be a Markdown file', 'INVALID_MARKDOWN_FILE_TYPE');
    }
    if (markdown.size > MAX_MARKDOWN_BYTES) throw new BadRequestError('Full-text Markdown exceeds 15 MB', 'MARKDOWN_TOO_LARGE');
  }
  if (pdf) {
    if (pdf.size > MAX_PDF_BYTES) throw new BadRequestError('PDF exceeds 50 MB', 'PDF_TOO_LARGE');
    if (!pdf.originalname.toLowerCase().endsWith('.pdf') || !['application/pdf', 'application/octet-stream'].includes(pdf.mimetype)) throw new BadRequestError('Source file must be a .pdf with a supported MIME type', 'INVALID_PDF_FILE_TYPE');
    assertUploadablePdf(pdf.buffer);
  }
}

export type AnalysisArtifactType = 'analysis-json' | 'fulltext-markdown' | 'fulltext-mapping' | 'source-pdf';
export interface AnalysisUploadFile { buffer: Buffer; originalname: string; mimetype: string; size: number }
export interface PaperAnalysisRun {
  runId: string;
  projectId?: string;
  paperId?: string;
  workId: string;
  status: 'RECEIVING' | 'VALIDATING' | 'READY' | 'FAILED';
  reviewStatus: 'DRAFT' | 'NEEDS_HUMAN_REVIEW';
  schemaVersion: string;
  /** Absent on runs stored before schema versions were resolved from the payload. */
  schemaSupport?: AnalysisSchemaSupport;
  source: 'SLR_PAPER_FETCHER';
  sourceRunId?: string;
  provenance?: { provider: string | null; model: string | null; promptVersions: Record<string, unknown> | null; receivedAt: string; sourceSchemaVersion: string | number | null };
  sourcePdfArtifactId?: string | null;
  sourcePdfFileName?: string | null;
  artifacts: Partial<Record<AnalysisArtifactType, { artifactId: string; kind: string; publicId: string; resourceType: 'raw'; deliveryType: 'authenticated'; contentType: string; fileName: string; byteSize: number; checksum: string; version: number; status: 'PENDING' | 'READY' }>>;
  idempotencyKeyHash: string;
  requestHash: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  errorCode?: string;
}

export class PaperAnalysisService {
  private readonly papers = new PapersService();

  async createRun(input: {
    projectId: string;
    paperId?: string;
    doi?: string;
    metadata?: unknown;
    idempotencyKey: string;
    analysisFile: AnalysisUploadFile;
    markdownFile?: AnalysisUploadFile;
    fullTextMappingFile?: AnalysisUploadFile;
    pdfFile?: AnalysisUploadFile;
  }): Promise<PaperAnalysisRun> {
    const projectRef = db.collection('projects').doc(input.projectId);
    if (!(await projectRef.get()).exists) throw new NotFoundError('Project not found', 'PROJECT_NOT_FOUND');
    validatePaperAnalysisFiles(input.analysisFile, input.markdownFile, input.pdfFile);
    if (!input.markdownFile && !input.fullTextMappingFile) {
      throw new BadRequestError('Provide fullTextMarkdown or fullTextMapping with the analysis JSON', 'ANALYSIS_ARTIFACTS_REQUIRED');
    }
    if (input.fullTextMappingFile) {
      if (!input.fullTextMappingFile.originalname.toLowerCase().endsWith('.json') || !['application/json', 'text/json', 'application/octet-stream'].includes(input.fullTextMappingFile.mimetype)) {
        throw new BadRequestError('Full-text mapping must be a .json file', 'INVALID_MAPPING_FILE_TYPE');
      }
      if (input.fullTextMappingFile.size > MAX_FULLTEXT_MAPPING_BYTES) throw new BadRequestError('Full-text mapping exceeds 25 MB', 'MAPPING_TOO_LARGE');
      let rawMapping: unknown;
      try { rawMapping = JSON.parse(input.fullTextMappingFile.buffer.toString('utf8')); }
      catch { throw new BadRequestError('Full-text mapping must contain valid JSON', 'INVALID_MAPPING_JSON'); }
      const parsedMapping = fullTextMappingSchema.safeParse(rawMapping);
      if (!parsedMapping.success) {
        throw new BadRequestError(`Full-text mapping is invalid: ${parsedMapping.error.issues.map((issue) => issue.path.join('.')).join(', ')}`, 'INVALID_MAPPING_SCHEMA');
      }
    }

    let analysis: unknown;
    try { analysis = JSON.parse(input.analysisFile.buffer.toString('utf8')); }
    catch { throw new BadRequestError('Analysis artifact must contain valid JSON', 'INVALID_ANALYSIS_JSON'); }
    const parsed = paperFetcherAnalysisSchema.safeParse(analysis);
    if (!parsed.success) {
      throw new BadRequestError(`Analysis JSON does not match the Paper Fetcher response envelope: ${parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')}`, 'INVALID_ANALYSIS_SCHEMA');
    }
    const fetcherDoi = normalizeDoi(parsed.data.analysis.doi);
    const requestedDoi = normalizeDoi(input.doi || fetcherDoi);
    if (input.paperId && !/^[A-Za-z0-9_-]{1,128}$/.test(input.paperId)) {
      throw new BadRequestError('paperId has an invalid format', 'INVALID_PAPER_ID');
    }
    if (input.doi && fetcherDoi && normalizeDoi(input.doi) !== fetcherDoi) {
      throw new ConflictError('Request DOI does not match the DOI in the analysis payload', 'DOI_MISMATCH');
    }
    if (!input.paperId && !requestedDoi) throw new BadRequestError('Provide paperId or a valid DOI', 'PAPER_ID_OR_DOI_REQUIRED');

    const metadata = input.metadata === undefined ? undefined : newPaperMetadataSchema.safeParse(
      typeof input.metadata === 'string' ? this.parseJsonField(input.metadata, 'metadata') : input.metadata,
    );
    if (metadata && !metadata.success) throw new BadRequestError(`Metadata is invalid: ${metadata.error.issues.map((issue) => issue.path.join('.')).join(', ')}`, 'INVALID_PAPER_METADATA');
    const metadataValue = metadata?.success ? metadata.data : undefined;
    const requestHash = sha256(JSON.stringify({
      paperId: input.paperId || null, doi: requestedDoi || null, metadata: metadataValue || null,
      analysis: sha256(input.analysisFile.buffer), markdown: input.markdownFile ? sha256(input.markdownFile.buffer) : null,
      fullTextMapping: input.fullTextMappingFile ? sha256(input.fullTextMappingFile.buffer) : null,
      pdf: input.pdfFile ? sha256(input.pdfFile.buffer) : null,
    }));
    const keyHash = sha256(input.idempotencyKey);
    const runId = `analysis_${keyHash.slice(0, 36)}`;
    const idempotencyRef = projectRef.collection('analysisIdempotency').doc(keyHash);
    const prior = await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(idempotencyRef);
      if (snapshot.exists) {
        const previous = snapshot.data()!;
        if (previous.requestHash !== requestHash) throw new ConflictError('Idempotency-Key was already used for a different request', 'IDEMPOTENCY_KEY_REUSED');
        if (previous.status === 'READY') return { ready: true as const, paperId: String(previous.paperId), runId: String(previous.runId) };
        if (previous.status === 'RECEIVING') throw new ConflictError('This request is already being received', 'ANALYSIS_RUN_IN_PROGRESS');
        tx.update(idempotencyRef, { status: 'RECEIVING', updatedAt: nowIso() });
        return { ready: false as const, paperId: previous.paperId ? String(previous.paperId) : undefined, runId: String(previous.runId) };
      }
      tx.create(idempotencyRef, { requestHash, status: 'RECEIVING', runId, paperId: input.paperId || null, createdAt: nowIso(), updatedAt: nowIso() });
      return { ready: false as const, paperId: input.paperId, runId };
    });
    if (prior.ready) {
      const snapshot = await papersForProject(projectRef).doc(prior.paperId).collection('analysisRuns').doc(prior.runId).get();
      if (snapshot.exists) return snapshot.data() as PaperAnalysisRun;
      throw new ConflictError('Idempotent run record is missing and needs reconciliation', 'ANALYSIS_RUN_INCOMPLETE');
    }

    let paperId = prior.paperId;
    let paper: Paper | undefined;
    let paperResolvedByExplicitId = false;
    try {
      paper = input.paperId ? await this.getProjectPaper(input.projectId, input.paperId) : undefined;
      paperResolvedByExplicitId = Boolean(paper);
      if (!paper && requestedDoi) paper = await this.findProjectPaperByDoi(input.projectId, requestedDoi);
      if (paper && requestedDoi && normalizeDoi(paper.doi || paper.normalizedDoi) && normalizeDoi(paper.doi || paper.normalizedDoi) !== requestedDoi) {
        throw new ConflictError('The paperId and DOI identify different papers', 'PAPER_DOI_CONFLICT');
      }
      if (paper && metadataValue && !paperResolvedByExplicitId && this.normalizeTitle(paper.title) !== this.normalizeTitle(metadataValue.title)) {
        throw new ConflictError('The DOI already exists in this project with different title metadata; provide its paperId to attach analysis', 'DOI_METADATA_CONFLICT');
      }

      if (!paper) {
        if (!requestedDoi || !metadataValue) {
          throw new NotFoundError('Paper not found. To create one, provide a valid DOI and metadata.title', 'PAPER_NOT_FOUND');
        }
        await this.assertCanonicalTitleCompatible(requestedDoi, metadataValue.title);
        paperId = paperId || `paper_${sha256(`${input.projectId}:${requestedDoi}`).slice(0, 32)}`;
        const pdf = input.pdfFile;
        if (pdf) assertUploadablePdf(pdf.buffer);
        const authors = metadataValue.authors;
        const keywords = Array.isArray(metadataValue.keywords)
          ? metadataValue.keywords
          : typeof metadataValue.keywords === 'string'
            ? metadataValue.keywords.split(/[;,]/).map((keyword) => keyword.trim()).filter(Boolean)
            : undefined;
        paper = await this.papers.createPaper(input.projectId, {
          paperId,
          title: metadataValue.title,
          abstract: metadataValue.abstract,
          authors,
          doi: requestedDoi,
          year: metadataValue.year,
          journal: metadataValue.journal,
          openAlexId: metadataValue.openAlexId,
          journalIssn: metadataValue.journalIssn,
          volume: metadataValue.volume,
          issue: metadataValue.issue,
          pages: metadataValue.pages,
          publicationDate: metadataValue.publicationDate,
          publisher: metadataValue.publisher,
          language: metadataValue.language,
          publicationType: metadataValue.publicationType,
          keywords,
          externalIdentifiers: metadataValue.externalIdentifiers,
          sourceUrl: metadataValue.sourceUrl,
          sourceId: metadataValue.sourceId,
          originalMetadata: metadataValue,
          source: metadataValue.sourceProvider || 'SLR_PAPER_FETCHER',
          sourcePriority: metadataValue.sourcePriority ?? 10,
        }, pdf ? { buffer: pdf.buffer, originalName: 'source.pdf', size: pdf.size } : undefined);
      } else {
        paperId = paper.id;
        if (input.pdfFile) {
          await this.attachPdfIfAbsent(input.projectId, paper, input.pdfFile);
          paper = await this.getProjectPaper(input.projectId, paper.id);
        }
      }
      if (!paper.workId) throw new ConflictError('Paper has no canonical Work identity', 'WORK_ID_MISSING');
      if (!paper.pdf?.storagePath) throw new BadRequestError('A source PDF is required: upload pdf or use a paper that already has one', 'SOURCE_PDF_REQUIRED');

      if (metadataValue) {
        const keywords = Array.isArray(metadataValue.keywords)
          ? metadataValue.keywords
          : typeof metadataValue.keywords === 'string'
            ? metadataValue.keywords.split(/[;,]/).map((keyword) => keyword.trim()).filter(Boolean)
            : undefined;
        await researchRepository.resolveOrCreateWork({
          metadata: {
            title: paper.title,
            normalizedTitle: paper.normalizedTitle,
            abstract: metadataValue.abstract ?? paper.abstract,
            authors: metadataValue.authors ?? paper.authors,
            doi: requestedDoi,
            normalizedDoi: requestedDoi,
            openAlexId: metadataValue.openAlexId,
            publicationYear: metadataValue.year ?? paper.year,
            publicationDate: metadataValue.publicationDate,
            venue: metadataValue.journal ?? paper.journal,
            journal: metadataValue.journal ?? paper.journal,
            journalIssn: metadataValue.journalIssn,
            volume: metadataValue.volume,
            issue: metadataValue.issue,
            pages: metadataValue.pages,
            publisher: metadataValue.publisher,
            language: metadataValue.language,
            publicationType: metadataValue.publicationType,
            keywords,
            externalIdentifiers: metadataValue.externalIdentifiers,
          },
          classification: metadataValue.classification ? {
            ...metadataValue.classification,
            taxonomyLabels: metadataValue.classification.taxonomyLabels
              || taxonomyLabelsFromProvenance(metadataValue.classificationProvenance, metadataValue.classification.primaryTopicId),
          } : undefined,
          identifier: { doi: requestedDoi, openAlexId: metadataValue.openAlexId, external: metadataValue.externalIdentifiers },
          source: {
            provider: metadataValue.sourceProvider || 'SLR_PAPER_FETCHER',
            externalId: metadataValue.sourceId || String(parsed.data.analysis.argumentation.id || ''),
            sourceUrl: metadataValue.sourceUrl,
            originalMetadata: metadataValue,
            priority: metadataValue.sourcePriority ?? 10,
          },
          projectId: input.projectId,
          internalIdentity: `${input.projectId}:${paper.id}`,
        });
      }

      const runPaperRef = papersForProject(projectRef).doc(paper.id).collection('analysisRuns').doc(runId);
      const existingRun = await runPaperRef.get();
      const now = nowIso();
      const schema = resolveAnalysisSchemaVersion(parsed.data.analysis.argumentation.analysis_payload.schema_version);
      const run: PaperAnalysisRun = existingRun.exists ? existingRun.data() as PaperAnalysisRun : {
        runId, projectId: input.projectId, paperId: paper.id, workId: paper.workId, status: 'RECEIVING',
        reviewStatus: 'NEEDS_HUMAN_REVIEW', schemaVersion: schema.schemaVersion, schemaSupport: schema.support, source: 'SLR_PAPER_FETCHER',
        sourceRunId: typeof parsed.data.analysis.argumentation.id === 'string' ? parsed.data.analysis.argumentation.id : undefined,
        provenance: {
          provider: parsed.data.analysis.provider || null,
          model: parsed.data.analysis.model || null,
          promptVersions: this.asRecord(parsed.data.analysis.argumentation.prompt_versions),
          receivedAt: now,
          sourceSchemaVersion: parsed.data.analysis.argumentation.analysis_payload.schema_version,
        },
        sourcePdfArtifactId: null, artifacts: {}, idempotencyKeyHash: keyHash, requestHash, createdAt: now, updatedAt: now,
      };
      if (!existingRun.exists) await runPaperRef.create(run);

      const artifacts = { ...run.artifacts };
      const registered = await researchRepository.listArtifactsForProject(paper.workId, input.projectId);
      const artifactVersion = (kind: string, artifactId: string) => registered.find((artifact) => artifact.artifactId === artifactId)?.version
        || registered.filter((artifact) => artifact.kind === kind).reduce((max, artifact) => Math.max(max, artifact.version), 0) + 1;
      let pdfArtifact = registered.find((artifact) => artifact.kind === 'SOURCE_PDF' && artifact.publicId === paper!.pdf?.storagePath);
      if (!pdfArtifact && paper.pdf?.storagePath) {
        const artifactId = await researchRepository.registerArtifact({
          workId: paper.workId, projectId: input.projectId, kind: 'SOURCE_PDF',
          publicId: paper.pdf.storagePath, contentType: 'application/pdf', sizeBytes: paper.pdf.sizeBytes,
          deliveryType: paper.pdf.deliveryType || 'upload',
        });
        pdfArtifact = (await researchRepository.listArtifactsForProject(paper.workId, input.projectId)).find((artifact) => artifact.artifactId === artifactId);
      }
      run.sourcePdfArtifactId = pdfArtifact?.artifactId || null;
      run.sourcePdfFileName = paper.pdf.fileName || 'source.pdf';
      const storageLocation = await researchRepository.getStorageLocation(paper.workId);
      const directory = researchWorkProcessingFolder(paper.workId, runId, storageLocation);
      const definitions: Array<{ type: AnalysisArtifactType; kind: 'PAPER_ANALYSIS_JSON' | 'FETCHER_FULLTEXT_MARKDOWN' | 'FETCHER_FULLTEXT_MAPPING'; file: AnalysisUploadFile; contentType: string; fileName: string; objectName: string }> = [
        { type: 'analysis-json', kind: 'PAPER_ANALYSIS_JSON', file: input.analysisFile, contentType: 'application/json', fileName: 'analysis.json', objectName: 'analysis' },
        ...(input.markdownFile ? [{ type: 'fulltext-markdown' as const, kind: 'FETCHER_FULLTEXT_MARKDOWN' as const, file: input.markdownFile, contentType: 'text/markdown; charset=utf-8', fileName: 'fulltext.md', objectName: 'fulltext' }] : []),
        ...(input.fullTextMappingFile ? [{ type: 'fulltext-mapping' as const, kind: 'FETCHER_FULLTEXT_MAPPING' as const, file: input.fullTextMappingFile, contentType: 'application/json', fileName: 'fulltext-mapping.json', objectName: 'fulltext-mapping' }] : []),
      ];
      for (const definition of definitions) {
        const artifactId = `artifact_${sha256(`${runId}:${definition.type}`).slice(0, 36)}`;
        artifacts[definition.type] = {
          artifactId,
          kind: definition.kind, publicId: `${directory}/${definition.objectName}`, resourceType: 'raw', deliveryType: 'authenticated',
          contentType: definition.contentType, fileName: definition.fileName,
          byteSize: definition.file.buffer.byteLength, checksum: sha256(definition.file.buffer), version: artifactVersion(definition.kind, artifactId), status: 'PENDING',
        };
      }
      await runPaperRef.update({ artifacts, sourcePdfArtifactId: run.sourcePdfArtifactId, sourcePdfFileName: run.sourcePdfFileName, updatedAt: nowIso() });
      for (const [index, definition] of definitions.entries()) {
        const checksum = sha256(definition.file.buffer);
        const artifactId = `artifact_${sha256(`${runId}:${definition.type}`).slice(0, 36)}`;
        const publicId = `${directory}/${definition.objectName}`;
        const uploaded = await uploadToCloudinary(definition.file.buffer, {
          resource_type: 'raw', type: 'authenticated', folder: directory,
          public_id: definition.objectName, overwrite: true,
          format: definition.type === 'fulltext-markdown' ? 'md' : 'json',
        });
        await researchRepository.registerArtifact({
          workId: paper.workId, projectId: input.projectId, artifactId, kind: definition.kind,
          publicId: uploaded.public_id || publicId, contentType: definition.contentType,
          checksum, sizeBytes: definition.file.buffer.byteLength, deliveryType: 'authenticated', resourceType: 'raw',
          processingRunId: runId, sourceArtifactId: run.sourcePdfArtifactId || null,
          provenance: {
            producer: {
              type: 'PAPER_FETCHER', name: 'SLR Paper Fetcher', version: null,
              provider: run.provenance?.provider ?? null, model: run.provenance?.model ?? null, promptVersions: run.provenance?.promptVersions ?? null,
            },
            parserVersion: null,
          },
        });
        artifacts[definition.type] = {
          artifactId, kind: definition.kind, publicId: uploaded.public_id || publicId,
          resourceType: 'raw', deliveryType: 'authenticated', contentType: definition.contentType,
          fileName: definition.fileName, byteSize: definition.file.buffer.byteLength, checksum, version: artifactVersion(definition.kind, artifactId), status: 'READY',
        };
        await runPaperRef.update({ status: 'VALIDATING', artifacts, sourcePdfArtifactId: run.sourcePdfArtifactId, sourcePdfFileName: run.sourcePdfFileName, updatedAt: nowIso() });
        if (index === 0) await this.markIdempotency(projectRef, keyHash, 'RECEIVING', paper.id, runId);
      }
      if (input.pdfFile && paper.pdf?.storagePath && paper.pdf.processingStatus === 'PENDING') {
        await tryEnqueuePdfProcessing(input.projectId, paper.id, paper.pdf.storagePath);
      }
      const completedAt = nowIso();
      const complete: PaperAnalysisRun = { ...run, artifacts, status: 'READY', updatedAt: completedAt, completedAt };
      await runPaperRef.set(complete);
      await this.markIdempotency(projectRef, keyHash, 'READY', paper.id, runId);
      return complete;
    } catch (error) {
      const failedAt = nowIso();
      if (paper && paperId) {
        await papersForProject(projectRef).doc(paperId).collection('analysisRuns').doc(runId).set({
          runId, projectId: input.projectId, paperId, status: 'FAILED', reviewStatus: 'NEEDS_HUMAN_REVIEW',
          idempotencyKeyHash: keyHash, requestHash, updatedAt: failedAt, errorCode: (error as { code?: string })?.code || 'ANALYSIS_RUN_FAILED',
        }, { merge: true }).catch(() => undefined);
      }
      await this.markIdempotency(projectRef, keyHash, 'FAILED', paperId || null, runId).catch(() => undefined);
      throw error;
    }
  }

  async listRuns(projectId: string, paperId: string): Promise<PaperAnalysisRun[]> {
    await this.getProjectPaper(projectId, paperId);
    const snapshot = await papersForProject(db.collection('projects').doc(projectId)).doc(paperId)
      .collection('analysisRuns').orderBy('createdAt', 'desc').limit(50).get();
    return snapshot.docs.map((doc) => doc.data() as PaperAnalysisRun);
  }

  async getRun(projectId: string, paperId: string, runId: string): Promise<PaperAnalysisRun> {
    await this.getProjectPaper(projectId, paperId);
    const snapshot = await papersForProject(db.collection('projects').doc(projectId)).doc(paperId)
      .collection('analysisRuns').doc(runId).get();
    if (!snapshot.exists) throw new NotFoundError('Analysis run not found', 'ANALYSIS_RUN_NOT_FOUND');
    return snapshot.data() as PaperAnalysisRun;
  }

  async readArtifact(projectId: string, paperId: string, runId: string, type: AnalysisArtifactType): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const run = await this.getRun(projectId, paperId, runId);
    if (run.status !== 'READY') throw new ConflictError('Artifacts are available only for READY runs', 'ANALYSIS_RUN_NOT_READY');
    if (type === 'source-pdf') {
      if (!run.sourcePdfArtifactId) throw new NotFoundError('Source PDF not found for this analysis run', 'ARTIFACT_NOT_FOUND');
      const pdfArtifact = (await researchRepository.listArtifactsForProject(run.workId, projectId))
        .find((artifact) => artifact.artifactId === run.sourcePdfArtifactId && artifact.kind === 'SOURCE_PDF');
      if (!pdfArtifact) throw new NotFoundError('Source PDF artifact is unavailable for this project', 'ARTIFACT_NOT_FOUND');
      const pdfAsset = { publicId: pdfArtifact.publicId, deliveryType: pdfArtifact.deliveryType, fileName: run.sourcePdfFileName || 'source.pdf' };
      const response = await axios.get<ArrayBuffer>(paperArtifactDeliveryUrl(pdfAsset), { responseType: 'arraybuffer', timeout: 30000, maxContentLength: MAX_PDF_BYTES });
      return { buffer: Buffer.from(response.data), contentType: 'application/pdf', fileName: pdfAsset.fileName };
    }
    const artifact = run.artifacts[type];
    if (!artifact) throw new NotFoundError('Artifact not found', 'ARTIFACT_NOT_FOUND');
    const registered = (await researchRepository.listArtifactsForProject(run.workId, projectId))
      .find((candidate) => candidate.artifactId === artifact.artifactId && candidate.publicId === artifact.publicId);
    if (!registered) throw new NotFoundError('Artifact is unavailable for this project', 'ARTIFACT_NOT_FOUND');
    const url = paperArtifactDeliveryUrl(artifact);
    const maxContentLength = type === 'analysis-json' ? MAX_ANALYSIS_BYTES : type === 'fulltext-mapping' ? MAX_FULLTEXT_MAPPING_BYTES : MAX_MARKDOWN_BYTES;
    const response = await axios.get<ArrayBuffer>(url, { responseType: 'arraybuffer', timeout: 30000, maxContentLength });
    return { buffer: Buffer.from(response.data), contentType: artifact.contentType, fileName: artifact.fileName };
  }

  private parseJsonField(value: string, name: string): unknown {
    try { return JSON.parse(value); } catch { throw new BadRequestError(`${name} must be valid JSON`, `INVALID_${name.toUpperCase()}_JSON`); }
  }

  private async getProjectPaper(projectId: string, paperId: string): Promise<Paper> {
    const ref = papersForProject(db.collection('projects').doc(projectId)).doc(paperId);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw new NotFoundError('Paper not found in this project', 'PAPER_NOT_FOUND');
    return hydratePaper(snapshot.data() as Paper);
  }

  private async findProjectPaperByDoi(projectId: string, doi: string): Promise<Paper | undefined> {
    const projectPapers = papersForProject(db.collection('projects').doc(projectId));
    const identifier = await db.collection('researchIdentifiers').doc(identifierKey('doi', doi)).get();
    if (identifier.exists) {
      const matches = await projectPapers.where('workId', '==', String(identifier.data()?.workId)).limit(2).get();
      if (matches.size > 1) throw new ConflictError('More than one project paper is linked to this DOI Work', 'DOI_MEMBERSHIP_CONFLICT');
      if (matches.docs[0]) return hydratePaper(matches.docs[0].data() as Paper);
    }
    const inlineMatches = await projectPapers.where('normalizedDoi', '==', doi).limit(2).get();
    if (inlineMatches.size > 1) throw new ConflictError('More than one paper in this project has the requested DOI', 'DOI_MEMBERSHIP_CONFLICT');
    if (inlineMatches.docs[0]) return hydratePaper(inlineMatches.docs[0].data() as Paper);
    // Legacy records can keep bibliography only in Markdown, so check those only as a fallback.
    const all = await projectPapers.get();
    const legacyPapers = await hydratePapers(all.docs.map((doc) => doc.data() as Paper));
    const legacyMatches = legacyPapers.filter((paper) => normalizeDoi(paper.doi || paper.normalizedDoi) === doi);
    if (legacyMatches.length > 1) throw new ConflictError('More than one legacy paper in this project has the requested DOI', 'DOI_MEMBERSHIP_CONFLICT');
    return legacyMatches[0];
  }

  private async assertCanonicalTitleCompatible(doi: string, incomingTitle: string): Promise<void> {
    const mapping = await db.collection('researchIdentifiers').doc(identifierKey('doi', doi)).get();
    if (!mapping.exists) return;
    const work = await db.collection('researchWorks').doc(String(mapping.data()?.workId || '')).get();
    const canonicalTitle = work.data()?.canonicalMetadata?.title;
    if (typeof canonicalTitle === 'string' && this.normalizeTitle(canonicalTitle) !== this.normalizeTitle(incomingTitle)) {
      throw new ConflictError('The DOI is already mapped to a canonical Work with a different title; resolve metadata and provide the matching paperId', 'DOI_METADATA_CONFLICT');
    }
  }

  private async attachPdfIfAbsent(projectId: string, paper: Paper, file: AnalysisUploadFile): Promise<void> {
    if (paper.pdf?.storagePath) {
      const artifacts = paper.workId ? await researchRepository.listArtifactsForProject(paper.workId, projectId) : [];
      const current = artifacts.find((artifact) => artifact.kind === 'SOURCE_PDF' && artifact.publicId === paper.pdf?.storagePath);
      if (current?.checksum === sha256(file.buffer)) return;
      throw new ConflictError('Paper already has a different or unverifiable PDF; omit the PDF to reuse the saved source', 'PDF_ALREADY_EXISTS');
    }
    await this.papers.uploadPaperPdf(projectId, paper.id, file.buffer, 'source.pdf', file.size);
  }

  private normalizeTitle(title: string): string { return title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

  private asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  }

  private async markIdempotency(projectRef: DocumentReference, keyHash: string, status: string, paperId: string | null, runId: string): Promise<void> {
    await projectRef.collection('analysisIdempotency').doc(keyHash).set({ status, paperId, runId, updatedAt: nowIso() }, { merge: true });
  }
}

export const paperAnalysisService = new PaperAnalysisService();
