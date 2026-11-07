import { createHash } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { uploadToCloudinary } from '../../config/cloudinary.js';
import { assertUploadablePdf } from '../grobid/pdf-validation.js';
import { researchWorkFolder, researchWorkProcessingFolder } from '../papers/paper-storage-paths.js';
import { researchRepository, normalizeDoi } from '../research-repository/research-repository.service.js';
import type { ArtifactRecord } from '../research-repository/repository.types.js';
import { taxonomyLabelsFromProvenance } from '../research-repository/taxonomy-labels.js';
import { fullTextMappingSchema, newPaperMetadataSchema, paperFetcherAnalysisSchema } from '../paper-analysis/paper-analysis.schemas.js';
import { resolveAnalysisSchemaVersion } from '../paper-analysis/analysis-schema-registry.js';
import type { AnalysisUploadFile, PaperAnalysisRun } from '../paper-analysis/paper-analysis.service.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';

const MAX_ANALYSIS_BYTES = 10 * 1024 * 1024;
const MAX_MAPPING_BYTES = 25 * 1024 * 1024;
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const nowIso = () => new Date().toISOString();

export interface RepositoryImportResult {
  workId: string;
  doi: string;
  sourcePdfArtifactId: string | null;
  sourceArtifactId: string;
  analysisStatus: 'READY' | 'NOT_AVAILABLE';
  analysisRunId: string | null;
  artifactIds: { sourcePdf: string | null; source: string; analysisJson: string | null; fullTextMapping: string | null };
  links: { work: string; analysis: string | null };
  idempotentReplay?: boolean;
}

export class RepositoryImportService {
  async importPaper(input: {
    clientId: string;
    idempotencyKey: string;
    workId?: string;
    doi?: string;
    metadata: unknown;
    pdfFile?: AnalysisUploadFile;
    sourceArtifactId?: string;
    analysisFile?: AnalysisUploadFile;
    fullTextMappingFile?: AnalysisUploadFile;
  }): Promise<RepositoryImportResult> {
    if (input.pdfFile && input.sourceArtifactId) throw new BadRequestError('Provide pdf or sourceArtifactId, not both', 'SOURCE_ARTIFACT_AMBIGUOUS');
    if (!input.pdfFile && (!input.workId || !input.sourceArtifactId)) throw new BadRequestError('A PDF or source artifact on a target Work is required', 'SOURCE_ARTIFACT_REQUIRED');
    if (input.pdfFile) {
      if (input.pdfFile.size > MAX_PDF_BYTES) throw new BadRequestError('PDF exceeds 50 MB', 'PDF_TOO_LARGE');
      if (!input.pdfFile.originalname.toLowerCase().endsWith('.pdf') || !['application/pdf', 'application/octet-stream'].includes(input.pdfFile.mimetype)) {
        throw new BadRequestError('Source file must be a .pdf with a supported MIME type', 'INVALID_PDF_FILE_TYPE');
      }
      assertUploadablePdf(input.pdfFile.buffer);
    }
    if (Boolean(input.analysisFile) !== Boolean(input.fullTextMappingFile)) {
      throw new BadRequestError('analysis and fullTextMapping must be supplied together', 'ANALYSIS_ARTIFACTS_REQUIRED');
    }

    const rawMetadata = typeof input.metadata === 'string' ? this.parseJsonField(input.metadata, 'metadata') : input.metadata;
    const metadataResult = newPaperMetadataSchema.safeParse(rawMetadata);
    if (!metadataResult.success) {
      throw new BadRequestError(`Metadata is invalid: ${metadataResult.error.issues.map((issue) => issue.path.join('.')).join(', ')}`, 'INVALID_PAPER_METADATA');
    }
    const metadata = metadataResult.data;
    const classification = metadata.classification ? {
      ...metadata.classification,
      taxonomyLabels: metadata.classification.taxonomyLabels
        || taxonomyLabelsFromProvenance(metadata.classificationProvenance, metadata.classification.primaryTopicId),
    } : undefined;

    let parsedAnalysis: ReturnType<typeof paperFetcherAnalysisSchema.parse> | undefined;
    if (input.analysisFile) {
      if (input.analysisFile.size > MAX_ANALYSIS_BYTES) throw new BadRequestError('Analysis JSON exceeds 10 MB', 'ANALYSIS_TOO_LARGE');
      if (!input.analysisFile.originalname.toLowerCase().endsWith('.json') || !['application/json', 'text/json', 'application/octet-stream'].includes(input.analysisFile.mimetype)) {
        throw new BadRequestError('Analysis must be a .json file', 'INVALID_ANALYSIS_FILE_TYPE');
      }
      let rawAnalysis: unknown;
      try { rawAnalysis = JSON.parse(input.analysisFile.buffer.toString('utf8')); }
      catch { throw new BadRequestError('Analysis artifact must contain valid JSON', 'INVALID_ANALYSIS_JSON'); }
      const analysisResult = paperFetcherAnalysisSchema.safeParse(rawAnalysis);
      if (!analysisResult.success) {
        throw new BadRequestError(`Analysis JSON does not match the Paper Fetcher response envelope: ${analysisResult.error.issues.map((issue) => issue.path.join('.')).join(', ')}`, 'INVALID_ANALYSIS_SCHEMA');
      }
      parsedAnalysis = analysisResult.data;

      if (!input.fullTextMappingFile || input.fullTextMappingFile.size > MAX_MAPPING_BYTES) {
        throw new BadRequestError('Full-text mapping is required and must not exceed 25 MB', 'MAPPING_TOO_LARGE');
      }
      if (!input.fullTextMappingFile.originalname.toLowerCase().endsWith('.json') || !['application/json', 'text/json', 'application/octet-stream'].includes(input.fullTextMappingFile.mimetype)) {
        throw new BadRequestError('Full-text mapping must be a .json file', 'INVALID_MAPPING_FILE_TYPE');
      }
      let rawMapping: unknown;
      try { rawMapping = JSON.parse(input.fullTextMappingFile.buffer.toString('utf8')); }
      catch { throw new BadRequestError('Full-text mapping must contain valid JSON', 'INVALID_MAPPING_JSON'); }
      const mappingResult = fullTextMappingSchema.safeParse(rawMapping);
      if (!mappingResult.success) {
        throw new BadRequestError(`Full-text mapping is invalid: ${mappingResult.error.issues.map((issue) => issue.path.join('.')).join(', ')}`, 'INVALID_MAPPING_SCHEMA');
      }
    }

    const metadataDoi = typeof metadata.doi === 'string' ? metadata.doi : undefined;
    const analysisDoi = parsedAnalysis?.analysis.doi;
    const doi = normalizeDoi(input.doi || metadataDoi || analysisDoi);
    if (!doi && !input.workId) throw new BadRequestError('A valid DOI or target Work ID is required for a repository import', 'DOI_REQUIRED');
    if (input.doi && analysisDoi && normalizeDoi(input.doi) !== normalizeDoi(analysisDoi)) {
      throw new ConflictError('Request DOI does not match the DOI in the analysis payload', 'DOI_MISMATCH');
    }

    const analysisHash = input.analysisFile ? sha256(input.analysisFile.buffer) : null;
    const mappingHash = input.fullTextMappingFile ? sha256(input.fullTextMappingFile.buffer) : null;
    const sourceHash = input.pdfFile ? sha256(input.pdfFile.buffer) : input.sourceArtifactId;
    const requestHash = sha256(JSON.stringify({ workId: input.workId || null, doi: doi || null, metadata, sourceHash, analysisHash, mappingHash }));
    const keyHash = sha256(`${input.clientId}:${input.idempotencyKey}`);
    const importId = `import_${keyHash.slice(0, 36)}`;
    const runId = parsedAnalysis ? `analysis_${sha256(`${keyHash}:analysis`).slice(0, 36)}` : null;
    const idempotencyRef = db.collection('repositoryImportIdempotency').doc(keyHash);
    const prior = await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(idempotencyRef);
      if (snapshot.exists) {
        const record = snapshot.data()!;
        if (record.requestHash !== requestHash) throw new ConflictError('Idempotency-Key was already used for a different repository import', 'IDEMPOTENCY_KEY_REUSED');
        if (record.status === 'READY' && record.result) return { ready: true as const, result: record.result as RepositoryImportResult };
        if (record.status === 'RECEIVING') throw new ConflictError('This repository import is already being received', 'REPOSITORY_IMPORT_IN_PROGRESS');
        tx.update(idempotencyRef, { status: 'RECEIVING', updatedAt: nowIso() });
        return { ready: false as const };
      }
      tx.create(idempotencyRef, { clientId: input.clientId, importId, runId, requestHash, status: 'RECEIVING', createdAt: nowIso(), updatedAt: nowIso() });
      return { ready: false as const };
    });
    if (prior.ready) {
      // An older importer version accepted taxonomy in the payload but failed to
      // persist it. Replayed requests can safely fill missing hierarchy levels.
      if (classification && prior.result.workId) {
        await researchRepository.mergeWorkClassification(prior.result.workId, classification);
      }
      return { ...prior.result, idempotentReplay: true };
    }

    let resolvedWorkId: string | undefined;
    let runRef: FirebaseFirestore.DocumentReference | undefined;
    try {
      const normalizedTitle = this.normalizeTitle(metadata.title);
      const authors = metadata.authors || [];
      const keywords = Array.isArray(metadata.keywords)
        ? metadata.keywords
        : typeof metadata.keywords === 'string'
          ? metadata.keywords.split(/[;,]/).map((keyword) => keyword.trim()).filter(Boolean)
          : [];
      const sourceProvider = metadata.sourceProvider || 'SLR_PAPER_FETCHER';
      const payloadRunId = parsedAnalysis?.analysis.argumentation.id;
      const sourceId = metadata.sourceId || (typeof payloadRunId === 'string' ? payloadRunId : undefined) || importId;
      const work = input.workId ? { workId: input.workId, created: false } : await researchRepository.resolveOrCreateWork({
        metadata: {
          title: metadata.title,
          normalizedTitle,
          abstract: metadata.abstract,
          authors,
          doi,
          normalizedDoi: doi,
          openAlexId: metadata.openAlexId,
          publicationYear: metadata.year,
          publicationDate: metadata.publicationDate,
          venue: metadata.journal,
          journal: metadata.journal,
          journalIssn: metadata.journalIssn,
          volume: metadata.volume,
          issue: metadata.issue,
          pages: metadata.pages,
          publisher: metadata.publisher,
          language: metadata.language,
          publicationType: metadata.publicationType,
          keywords,
          isOpenAccess: metadata.isOpenAccess,
          openAccessUrl: metadata.openAccessUrl,
          externalIdentifiers: metadata.externalIdentifiers,
        },
        classification,
        identifier: { doi, openAlexId: metadata.openAlexId, external: metadata.externalIdentifiers },
        rejectRestrictedWork: {
          message: 'This DOI is attached to a restricted Work and cannot be imported into the shared repository',
          code: 'RESTRICTED_WORK_IMPORT',
        },
        source: { provider: sourceProvider, externalId: sourceId, sourceUrl: metadata.sourceUrl, originalMetadata: metadata, priority: metadata.sourcePriority ?? 10 },
      });
      resolvedWorkId = work.workId;
      const workSnapshot = await db.collection('researchWorks').doc(work.workId).get();
      if (!workSnapshot.exists) throw new NotFoundError('Target Research Work was not found', 'WORK_NOT_FOUND');
      if (workSnapshot.data()?.accessPolicy?.visibility === 'RESTRICTED') {
        throw new ForbiddenError('This DOI is attached to a restricted Work and cannot be imported into the shared repository', 'RESTRICTED_WORK_IMPORT');
      }
      const existingWorkDoi = normalizeDoi(workSnapshot.data()?.identifiers?.doi || workSnapshot.data()?.canonicalMetadata?.doi);
      if (input.workId && doi && existingWorkDoi && doi !== existingWorkDoi) {
        throw new ConflictError('Request DOI does not match the target Work', 'DOI_MISMATCH');
      }
      if (input.workId && classification) {
        await researchRepository.mergeWorkClassification(work.workId, classification);
      }
      await idempotencyRef.update({ workId: work.workId, updatedAt: nowIso() });

      const artifactCollection = db.collection('researchWorks').doc(work.workId).collection('artifacts');
      let sourceArtifact: ArtifactRecord | undefined;
      if (input.sourceArtifactId) {
        const sourceSnapshot = await artifactCollection.doc(input.sourceArtifactId).get();
        sourceArtifact = sourceSnapshot.exists ? sourceSnapshot.data() as ArtifactRecord : undefined;
        if (!sourceArtifact || sourceArtifact.status !== 'READY' || !['SOURCE_PDF', 'FULLTEXT_MARKDOWN', 'FETCHER_FULLTEXT_MARKDOWN'].includes(sourceArtifact.kind)) {
          throw new NotFoundError('Ready PDF or Markdown source artifact was not found on the target Work', 'SOURCE_ARTIFACT_NOT_FOUND');
        }
      }
      const isPdfSource = sourceArtifact ? sourceArtifact.kind === 'SOURCE_PDF' : true;
      const pdfHash = input.pdfFile ? sha256(input.pdfFile.buffer) : null;
      if (input.pdfFile) {
        const currentPdfArtifacts = await artifactCollection.where('kind', '==', 'SOURCE_PDF').get();
        const existingPdf = currentPdfArtifacts.docs.map((doc) => doc.data() as ArtifactRecord)
          .find((artifact) => artifact.status === 'READY' && artifact.checksum === pdfHash);
        sourceArtifact = existingPdf;
      }
      if (input.pdfFile && !sourceArtifact) {
        const storageLocation = await researchRepository.getStorageLocation(work.workId);
        const pdfPublicId = `${researchWorkFolder(work.workId, 'originals', storageLocation)}/source-${pdfHash!.slice(0, 24)}`;
        const uploadedPdf = await uploadToCloudinary(input.pdfFile.buffer, {
          resource_type: 'raw', type: 'authenticated', folder: researchWorkFolder(work.workId, 'originals', storageLocation),
          public_id: `source-${pdfHash!.slice(0, 24)}`, overwrite: true, format: 'pdf',
        });
        const sourcePdfArtifactId = `artifact_${sha256(`${work.workId}:repository-import:pdf:${pdfHash}`).slice(0, 36)}`;
        await researchRepository.registerArtifact({
          workId: work.workId, artifactId: sourcePdfArtifactId, kind: 'SOURCE_PDF',
          publicId: uploadedPdf.public_id || pdfPublicId, contentType: 'application/pdf',
          checksum: pdfHash, sizeBytes: input.pdfFile.buffer.byteLength, deliveryType: 'authenticated', resourceType: 'raw',
          processingRunId: importId,
          provenance: { producer: { type: 'PAPER_FETCHER', name: 'SLR Paper Fetcher', version: null, provider: sourceProvider, model: parsedAnalysis?.analysis.model || null, promptVersions: parsedAnalysis ? this.asRecord(parsedAnalysis.analysis.argumentation.prompt_versions) : null }, parserVersion: null },
        });
        const registered = await artifactCollection.doc(sourcePdfArtifactId).get();
        sourceArtifact = registered.data() as ArtifactRecord;
      }
      if (!sourceArtifact) throw new NotFoundError('Source artifact could not be resolved', 'SOURCE_ARTIFACT_NOT_FOUND');
      const sourcePdfArtifactId = isPdfSource ? sourceArtifact.artifactId : null;
      const sourceFileName = this.safeFileName(input.pdfFile?.originalname || sourceArtifact.publicId.split('/').pop() || 'source.md');
      if (parsedAnalysis && input.fullTextMappingFile) {
        const mapping = JSON.parse(input.fullTextMappingFile.buffer.toString('utf8')) as { source_kind?: string; source_markdown_sha256?: string };
        if (mapping.source_kind === 'markdown' && (sourceArtifact.kind === 'SOURCE_PDF' || mapping.source_markdown_sha256?.toLowerCase() !== sourceArtifact.checksum?.toLowerCase())) {
          throw new ConflictError('Markdown mapping hash does not match the Work source artifact', 'SOURCE_ARTIFACT_CHECKSUM_MISMATCH');
        }
        if (mapping.source_kind !== 'markdown' && sourceArtifact.kind !== 'SOURCE_PDF') {
          throw new ConflictError('PDF mapping cannot be attached to a Markdown source artifact', 'SOURCE_ARTIFACT_KIND_MISMATCH');
        }
      }

      const result: RepositoryImportResult = {
        workId: work.workId,
        doi: doi || existingWorkDoi || '',
        sourcePdfArtifactId,
        sourceArtifactId: sourceArtifact.artifactId,
        analysisStatus: parsedAnalysis ? 'READY' : 'NOT_AVAILABLE',
        analysisRunId: runId,
        artifactIds: { sourcePdf: sourcePdfArtifactId, source: sourceArtifact.artifactId, analysisJson: null, fullTextMapping: null },
        links: {
          work: `/api/public/v1/repository/works/${encodeURIComponent(work.workId)}`,
          analysis: runId ? `/api/public/v1/repository/works/${encodeURIComponent(work.workId)}/analysis-runs/${encodeURIComponent(runId)}` : null,
        },
      };

      if (parsedAnalysis && input.analysisFile && input.fullTextMappingFile && runId) {
        const now = nowIso();
        const schema = resolveAnalysisSchemaVersion(parsedAnalysis.analysis.argumentation.analysis_payload.schema_version);
        const processingRunId = runId;
        const storageLocation = await researchRepository.getStorageLocation(work.workId);
        const directory = researchWorkProcessingFolder(work.workId, processingRunId, storageLocation);
        runRef = db.collection('researchWorks').doc(work.workId).collection('analysisRuns').doc(runId);
        const run: PaperAnalysisRun = {
          runId, workId: work.workId, status: 'RECEIVING', reviewStatus: 'NEEDS_HUMAN_REVIEW',
          schemaVersion: schema.schemaVersion, schemaSupport: schema.support, source: 'SLR_PAPER_FETCHER',
          sourceRunId: typeof parsedAnalysis.analysis.argumentation.id === 'string' ? parsedAnalysis.analysis.argumentation.id : undefined,
          provenance: {
            provider: parsedAnalysis.analysis.provider || null,
            model: parsedAnalysis.analysis.model || null,
            promptVersions: this.asRecord(parsedAnalysis.analysis.argumentation.prompt_versions),
            receivedAt: now,
            sourceSchemaVersion: parsedAnalysis.analysis.argumentation.analysis_payload.schema_version,
          },
          sourcePdfArtifactId, sourcePdfFileName: sourceFileName, artifacts: {},
          idempotencyKeyHash: keyHash, requestHash, createdAt: now, updatedAt: now,
        };
        await runRef.create(run);

        const definitions = [
          { type: 'analysis-json' as const, kind: 'PAPER_ANALYSIS_JSON' as const, file: input.analysisFile, contentType: 'application/json', fileName: 'analysis.json', objectName: 'analysis' },
          { type: 'fulltext-mapping' as const, kind: 'FETCHER_FULLTEXT_MAPPING' as const, file: input.fullTextMappingFile, contentType: 'application/json', fileName: 'fulltext-mapping.json', objectName: 'fulltext-mapping' },
        ];
        const artifacts = { ...run.artifacts };
        for (const definition of definitions) {
          const artifactId = `artifact_${sha256(`${runId}:${definition.type}`).slice(0, 36)}`;
          const publicId = `${directory}/${definition.objectName}`;
          const uploaded = await uploadToCloudinary(definition.file.buffer, {
            resource_type: 'raw', type: 'authenticated', folder: directory,
            public_id: definition.objectName, overwrite: true, format: 'json',
          });
          await researchRepository.registerArtifact({
            workId: work.workId, artifactId, kind: definition.kind,
            publicId: uploaded.public_id || publicId, contentType: definition.contentType,
            checksum: sha256(definition.file.buffer), sizeBytes: definition.file.buffer.byteLength,
            deliveryType: 'authenticated', resourceType: 'raw', processingRunId: runId,
            sourceArtifactId: sourceArtifact.artifactId,
            provenance: { producer: { type: 'PAPER_FETCHER', name: 'SLR Paper Fetcher', version: null, provider: run.provenance?.provider || null, model: run.provenance?.model || null, promptVersions: run.provenance?.promptVersions || null }, parserVersion: null },
          });
          const savedArtifact = await artifactCollection.doc(artifactId).get();
          artifacts[definition.type] = {
            artifactId, kind: definition.kind, publicId: uploaded.public_id || publicId,
            resourceType: 'raw', deliveryType: 'authenticated', contentType: definition.contentType,
            fileName: definition.fileName, byteSize: definition.file.buffer.byteLength,
            checksum: sha256(definition.file.buffer), version: Number(savedArtifact.data()?.version || 1), status: 'READY',
          };
          await runRef.update({ status: 'VALIDATING', artifacts, updatedAt: nowIso() });
        }
        const completedAt = nowIso();
        await runRef.set({ ...run, artifacts, status: 'READY', updatedAt: completedAt, completedAt });
        result.artifactIds.analysisJson = artifacts['analysis-json']?.artifactId || null;
        result.artifactIds.fullTextMapping = artifacts['fulltext-mapping']?.artifactId || null;
      }

      await idempotencyRef.set({ status: 'READY', workId: work.workId, runId, result, updatedAt: nowIso() }, { merge: true });
      return result;
    } catch (error) {
      if (resolvedWorkId && runId) {
        runRef = runRef || db.collection('researchWorks').doc(resolvedWorkId).collection('analysisRuns').doc(runId);
        await runRef.set({ runId, workId: resolvedWorkId, status: 'FAILED', reviewStatus: 'NEEDS_HUMAN_REVIEW', source: 'SLR_PAPER_FETCHER', requestHash, updatedAt: nowIso(), errorCode: (error as { code?: string })?.code || 'REPOSITORY_IMPORT_FAILED' }, { merge: true }).catch(() => undefined);
      }
      await idempotencyRef.set({ status: 'FAILED', workId: resolvedWorkId || null, runId, updatedAt: nowIso() }, { merge: true }).catch(() => undefined);
      throw error;
    }
  }

  private parseJsonField(value: string, name: string): unknown {
    try { return JSON.parse(value); }
    catch { throw new BadRequestError(`${name} must be valid JSON`, `INVALID_${name.toUpperCase()}_JSON`); }
  }

  private normalizeTitle(title: string): string {
    return title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  private asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  }

  private safeFileName(value: string): string {
    return value.split(/[\\/]/).pop()?.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 180) || 'source.pdf';
  }
}

export const repositoryImportService = new RepositoryImportService();
