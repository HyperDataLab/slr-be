import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { upload } from '../../middleware/upload.middleware.js';
import { AppError, BadRequestError, ForbiddenError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { db } from '../../config/firebase.js';
import { createLogger } from '../../config/logger.js';
import { uploadToCloudinary } from '../../config/cloudinary.js';
import { researchRepository, normalizeDoi } from '../research-repository/research-repository.service.js';
import { assertUploadablePdf } from '../grobid/pdf-validation.js';
import { researchWorkFolder } from '../papers/paper-storage-paths.js';
import { paperArtifactDeliveryUrl } from '../papers/paper-assets.js';
import { repositoryApiService } from '../repository-api/repository-api.service.js';
import { buildArtifactManifest } from '../repository-api/repository-api.manifest.js';
import type { RepositoryApiClient } from '../repository-api/repository-api.auth.js';
import { OpenAlexTaxonomyService } from '../picoc-wizard/openalex-taxonomy.service.js';
import { CachedOpenAlexTaxonomyService } from '../picoc-wizard/openalex-taxonomy.cache.js';
import { taxonomyQuerySchema } from '../picoc-wizard/openalex-taxonomy.schemas.js';
import { workSearchQuerySchema } from '../repository-api/repository-api.schemas.js';

const router = Router();
const logger = createLogger('SHARED_REPOSITORY');
const taxonomyService = new CachedOpenAlexTaxonomyService(new OpenAlexTaxonomyService());
const canonicalId = z.string().regex(/^https:\/\/openalex\.org\/(?:domains\/[1-4]|fields\/\d+|subfields\/\d+|T\d+)$/);
const classificationSchema = z.object({
  primaryTopicId: canonicalId.nullable().optional(),
  topicIds: z.array(canonicalId).max(50).default([]),
  subfieldIds: z.array(canonicalId).max(50).default([]),
  fieldIds: z.array(canonicalId).max(50).default([]),
  domainIds: z.array(canonicalId).max(10).default([]),
}).strict().superRefine((value, ctx) => {
  const patterns: Record<string, RegExp> = {
    primaryTopicId: /^https:\/\/openalex\.org\/T\d+$/,
    topicIds: /^https:\/\/openalex\.org\/T\d+$/,
    subfieldIds: /^https:\/\/openalex\.org\/subfields\/\d+$/,
    fieldIds: /^https:\/\/openalex\.org\/fields\/\d+$/,
    domainIds: /^https:\/\/openalex\.org\/domains\/[1-4]$/,
  };
  const record = value as Record<string, string | string[] | null | undefined>;
  for (const key of Object.keys(patterns)) {
    const item = record[key];
    const values = Array.isArray(item) ? item : typeof item === 'string' ? [item] : [];
    if (values.some((id) => !patterns[key].test(id))) ctx.addIssue({ code: 'custom', path: [key], message: `${key} must contain canonical OpenAlex IDs of the matching level` });
  }
});

function clientForUser(): RepositoryApiClient {
  return { clientId: 'authenticated-shared-repository', scopes: ['repository:read', 'repository:write', 'analysis:read', 'artifacts:download'], allowedProjectIds: [] };
}

router.use(requireAuth);

router.get('/taxonomy', async (req, res, next) => {
  const parsed = taxonomyQuerySchema.safeParse(req.query);
  if (!parsed.success) return next(new BadRequestError('Invalid OpenAlex taxonomy query', 'INVALID_TAXONOMY_QUERY'));
  try { return res.json({ isSuccess: true, data: await taxonomyService.browse(parsed.data), errors: null }); }
  catch (error) { return next(error); }
});

router.get('/works', async (req, res, next) => {
  const parsed = workSearchQuerySchema.safeParse(req.query);
  if (!parsed.success) return next(new BadRequestError('Invalid shared repository query', 'INVALID_REPOSITORY_QUERY'));
  try { return res.json({ isSuccess: true, data: await repositoryApiService.searchWorks(parsed.data, clientForUser()), errors: null }); }
  catch (error) { return next(error); }
});

router.post('/works/upload', upload.single('file'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const file = req.file;
    if (!file) throw new BadRequestError('A PDF or Markdown file is required', 'SOURCE_FILE_REQUIRED');
    const extension = file.originalname.toLowerCase().split('.').pop();
    const isPdf = extension === 'pdf' && ['application/pdf', 'application/octet-stream'].includes(file.mimetype);
    const isMarkdown = ['md', 'markdown'].includes(extension || '') && ['text/markdown', 'text/plain', 'application/octet-stream'].includes(file.mimetype);
    if (!isPdf && !isMarkdown) throw new BadRequestError('Only PDF and Markdown files are supported', 'INVALID_SOURCE_FILE_TYPE');
    if (isPdf) assertUploadablePdf(file.buffer);
    const markdown = isMarkdown ? file.buffer.toString('utf8').replace(/^\uFEFF/, '') : '';
    const requestedTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const title = requestedTitle || markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || file.originalname.replace(/\.(md|markdown|pdf)$/i, '');
    if (!title || title.length > 1000) throw new BadRequestError('A title of at most 1000 characters is required', 'INVALID_TITLE');
    const doiInput = typeof req.body?.doi === 'string' ? req.body.doi.trim() : undefined;
    const doi = doiInput ? normalizeDoi(doiInput) : undefined;
    if (doiInput && !doi) throw new BadRequestError('DOI is invalid', 'INVALID_DOI');
    const checksum = createHash('sha256').update(file.buffer).digest('hex');
    const metadata = {
      title,
      normalizedTitle: title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(),
      ...(doi ? { doi, normalizedDoi: doi } : {}),
      authors: [], keywords: [], externalIdentifiers: {},
      ...(typeof req.body?.abstract === 'string' && req.body.abstract.trim() ? { abstract: req.body.abstract.trim().slice(0, 10000) } : {}),
    };
    const work = await researchRepository.resolveOrCreateWork({
      metadata,
      identifier: doi ? { doi } : undefined,
      internalIdentity: `upload:${checksum}`,
      rejectRestrictedWork: {
        message: 'This identifier belongs to a restricted Work and cannot be uploaded into the shared repository',
        code: 'RESTRICTED_WORK_UPLOAD',
      },
      source: { provider: 'SLR_USER_UPLOAD', externalId: checksum, originalMetadata: { fileName: file.originalname, contentType: file.mimetype } },
    });
    const workSnapshot = await db.collection('researchWorks').doc(work.workId).get();
    if (workSnapshot.data()?.accessPolicy?.visibility === 'RESTRICTED') {
      throw new ForbiddenError('This identifier belongs to a restricted Work and cannot be uploaded into the shared repository', 'RESTRICTED_WORK_UPLOAD');
    }
    const artifacts = await researchRepository.listArtifacts(work.workId);
    const kind = isPdf ? 'SOURCE_PDF' : 'FULLTEXT_MARKDOWN';
    const existing = artifacts.find((artifact) => artifact.kind === kind && artifact.checksum === checksum && artifact.status === 'READY');
    let artifactId = existing?.artifactId;
    if (!artifactId) {
      const storageLocation = await researchRepository.getStorageLocation(work.workId);
      const folder = researchWorkFolder(work.workId, isPdf ? 'originals' : 'metadata', storageLocation);
      const uploaded = await uploadToCloudinary(file.buffer, {
        resource_type: 'raw', type: 'authenticated', folder,
        public_id: `${isPdf ? 'source' : 'fulltext'}-${checksum.slice(0, 24)}`, overwrite: true, format: isPdf ? 'pdf' : 'md',
      });
      artifactId = `artifact_${createHash('sha256').update(`${work.workId}:${kind}:${checksum}`).digest('hex').slice(0, 36)}`;
      await researchRepository.registerArtifact({
        workId: work.workId, artifactId, kind, publicId: uploaded.public_id, contentType: isPdf ? 'application/pdf' : 'text/markdown',
        checksum, sizeBytes: file.size, deliveryType: 'authenticated', resourceType: 'raw',
        provenance: { producer: { type: 'USER_UPLOAD', name: 'SLR Shared Repository', version: null, model: null, promptVersions: null }, parserVersion: null },
      });
    }
    try {
      await repositoryApiService.getWorkDetails(work.workId, clientForUser());
    } catch (error) {
      logger.warn({ workId: work.workId, err: error instanceof Error ? error.message : String(error) }, 'OpenAlex metadata enrichment failed after shared repository upload');
    }
    return res.status(201).json({ isSuccess: true, data: { workId: work.workId, title, doi: doi || null, artifactId, kind }, errors: null });
  } catch (error) { return next(error); }
});

router.patch('/works/:workId/classification', requireGlobalAdmin, async (req, res, next) => {
  const parsed = classificationSchema.safeParse(req.body);
  if (!parsed.success) return next(new BadRequestError('Classification must use canonical OpenAlex IDs', 'INVALID_CLASSIFICATION'));
  try {
    const work = await repositoryApiService.getWork(req.params.workId, clientForUser());
    const topicIds = [...new Set(parsed.data.topicIds)];
    const primaryTopicId = parsed.data.primaryTopicId || topicIds[0];
    if (primaryTopicId && !topicIds.includes(primaryTopicId)) topicIds.unshift(primaryTopicId);
    const classification = {
      primaryTopicId: primaryTopicId || undefined, topicIds,
      subfieldIds: [...new Set(parsed.data.subfieldIds)], fieldIds: [...new Set(parsed.data.fieldIds)], domainIds: [...new Set(parsed.data.domainIds)],
      taxonomyVersion: 'openalex-2026-10',
    };
    await researchRepository.updateWorkClassification(req.params.workId, classification);
    return res.json({ isSuccess: true, data: { workId: req.params.workId, classification }, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId', async (req, res, next) => {
  try {
    const work = await repositoryApiService.getWorkDetails(req.params.workId, clientForUser());
    return res.json({ isSuccess: true, data: { workId: req.params.workId, metadata: work.canonicalMetadata, classification: work.classification, availability: work.contentAvailability }, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/details', async (req, res, next) => {
  try {
    const workId = req.params.workId;
    const client = clientForUser();
    const work = await repositoryApiService.getWorkDetails(workId, client);
    const [metadataSources, artifacts] = await Promise.all([
      repositoryApiService.getWorkMetadataSources(workId, client),
      repositoryApiService.getWorkArtifacts(workId, client, undefined, 100),
    ]);
    const artifactById = new Map(artifacts.map((artifact) => [artifact.artifactId, artifact]));
    const pdf = work.currentArtifactIds?.sourcePdf ? artifactById.get(work.currentArtifactIds.sourcePdf) : undefined;
    const markdown = work.currentArtifactIds?.fullTextMarkdown ? artifactById.get(work.currentArtifactIds.fullTextMarkdown) : undefined;
    const readyPdf = pdf?.status === 'READY' ? pdf : undefined;
    const readyMarkdown = markdown?.status === 'READY' ? markdown : undefined;
    const fileName = (artifact: NonNullable<typeof readyPdf>, fallback: string) => {
      const stored = artifact.publicId.split('/').pop()?.split('?')[0];
      return stored && stored.includes('.') ? stored : fallback;
    };
    const pdfFileName = readyPdf ? fileName(readyPdf, 'paper.pdf') : undefined;
    const markdownFileName = readyMarkdown ? fileName(readyMarkdown, 'full-text.md') : undefined;

    return res.json({ isSuccess: true, data: {
      workId,
      metadata: work.canonicalMetadata,
      identifiers: work.identifiers,
      classification: work.classification,
      metadataProvenance: work.metadataProvenance,
      metadataEnrichmentAttemptedAt: work.metadataEnrichmentAttemptedAt || null,
      metadataSources: metadataSources.map(({ provider, externalId, sourceUrl, retrievedAt }) => ({ provider, externalId, sourceUrl, retrievedAt })),
      contentAvailability: work.contentAvailability,
      createdAt: work.createdAt,
      updatedAt: work.updatedAt,
      assets: {
        pdfUrl: readyPdf ? paperArtifactDeliveryUrl({ publicId: readyPdf.publicId, deliveryType: readyPdf.deliveryType, fileName: pdfFileName! }) : undefined,
        pdfFileName,
        pdfSizeBytes: readyPdf?.sizeBytes || undefined,
        markdownUrl: readyMarkdown ? paperArtifactDeliveryUrl({ publicId: readyMarkdown.publicId, deliveryType: readyMarkdown.deliveryType, fileName: markdownFileName! }) : undefined,
        markdownFileName,
        markdownSizeBytes: readyMarkdown?.sizeBytes || undefined,
      },
    }, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/analysis', async (req, res, next) => {
  try {
    const workId = req.params.workId;
    const client = clientForUser();
    const runs = await repositoryApiService.getAnalysisRuns(workId, client, 100);
    const run = runs.find((candidate) => candidate.recommended && candidate.artifacts.analysisJson)
      ?? runs.find((candidate) => candidate.artifacts.analysisJson);
    const artifactId = run?.artifacts.analysisJson?.artifactId;
    if (!run || !artifactId) return res.json({ isSuccess: true, data: null, errors: null });

    const file = await repositoryApiService.downloadWorkArtifact(workId, artifactId, client);
    const maxBytes = 10 * 1024 * 1024;
    if (file.contentLength && file.contentLength > maxBytes) throw new AppError('Analysis JSON exceeds the supported size limit', 413, 'ANALYSIS_TOO_LARGE');
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    for await (const chunk of file.stream as AsyncIterable<Buffer | string>) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.byteLength;
      if (totalBytes > maxBytes) throw new AppError('Analysis JSON exceeds the supported size limit', 413, 'ANALYSIS_TOO_LARGE');
      chunks.push(buffer);
    }
    let analysis: unknown;
    try { analysis = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new AppError('Stored analysis artifact is not valid JSON', 502, 'INVALID_STORED_ANALYSIS'); }
    return res.json({ isSuccess: true, data: {
      run: { runId: run.runId, schemaVersion: run.schemaVersion, reviewStatus: run.reviewStatus, provenance: run.provenance, createdAt: run.createdAt, completedAt: run.completedAt || null },
      analysis,
    }, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/artifacts', async (req, res, next) => {
  try {
    const artifacts = await repositoryApiService.getWorkArtifacts(req.params.workId, clientForUser(), undefined, 100);
    return res.json({ isSuccess: true, data: artifacts.map((artifact) => buildArtifactManifest(req.params.workId, artifact)), errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/artifacts/:artifactId/download', async (req, res, next) => {
  try {
    const file = await repositoryApiService.downloadWorkArtifact(req.params.workId, req.params.artifactId, clientForUser());
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/["\\\r\n]/g, '_')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    if (file.contentLength !== undefined) res.setHeader('Content-Length', String(file.contentLength));
    file.stream.on('error', (error) => {
      if (res.headersSent) res.destroy(error as Error);
      else next(error);
    });
    return file.stream.pipe(res);
  } catch (error) { return next(error); }
});

export default router;
