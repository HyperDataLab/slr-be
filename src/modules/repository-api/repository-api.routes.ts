import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { requireRepositoryApiKey, requireRepositoryScope, repositoryRateLimit, type RepositoryApiRequest } from './repository-api.auth.js';
import { analysisArtifactTypeSchema, analysisSchemaVersionSchema, analysisSummaryQuerySchema, artifactKindSchema, artifactListQuerySchema, batchWorksRequestSchema, journalSearchQuerySchema, metadataFormatSchema, taxonomyLevelSchema, taxonomyQuerySchema, workChangesQuerySchema, workFacetsQuerySchema, workSearchQuerySchema } from './repository-api.schemas.js';
import { getAnalysisSchema, listAnalysisSchemas } from '../paper-analysis/analysis-schema-registry.js';
import { repositoryApiService } from './repository-api.service.js';
import { buildArtifactManifest } from './repository-api.manifest.js';
import { getArtifactSchema, listArtifactSchemas, structuredSectionsExample } from '../structured-sections/structured-sections.registry.js';
import { repositoryImportService } from './repository-import.service.js';
import { researchRepository } from '../research-repository/research-repository.service.js';
import { getResearchTaxonomySyncState, startResearchTaxonomySync } from '../research-repository/research-taxonomy-sync.js';
import { repositoryJournalsService } from './repository-journals.service.js';

const router = Router();
router.use(requireRepositoryApiKey, repositoryRateLimit);

router.get('/capabilities', (req, res) => {
  const client = (req as RepositoryApiRequest).repositoryApiClient!;
  return res.status(200).json({
    isSuccess: true,
    data: {
      scopes: [...client.scopes],
      allowedProjectIds: [...client.allowedProjectIds],
    },
    errors: null,
  });
});
const workClassificationSchema = z.object({
  primaryTopicId: z.string().regex(/^https:\/\/openalex\.org\/T\d+$/).optional(),
  topicIds: z.array(z.string().regex(/^https:\/\/openalex\.org\/T\d+$/)).max(50).default([]),
  subfieldIds: z.array(z.string().regex(/^https:\/\/openalex\.org\/subfields\/\d+$/)).max(50).default([]),
  fieldIds: z.array(z.string().regex(/^https:\/\/openalex\.org\/fields\/\d+$/)).max(50).default([]),
  domainIds: z.array(z.string().regex(/^https:\/\/openalex\.org\/domains\/[1-4]$/)).max(10).default([]),
}).strict().superRefine((value, context) => {
  if (!value.primaryTopicId && value.topicIds.length === 0) {
    context.addIssue({ code: 'custom', path: ['topicIds'], message: 'At least one OpenAlex Topic is required' });
  }
});

const repositoryImportUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 3, fields: 5, fieldSize: 256 * 1024 },
}).fields([
  { name: 'pdf', maxCount: 1 },
  { name: 'analysis', maxCount: 1 },
  { name: 'fullTextMapping', maxCount: 1 },
]);

const parseRepositoryImport = (req: Request, res: Response, next: NextFunction) => {
  repositoryImportUpload(req, res, (error) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') return next(new BadRequestError('An uploaded file exceeds the 50 MB request limit', 'UPLOAD_TOO_LARGE'));
    next(error);
  });
};

router.get('/artifact-schemas', requireRepositoryScope('repository:read'), (_req, res, next) => {
  try {
    const items = listArtifactSchemas().map((entry) => ({
      schemaVersion: entry.schemaVersion,
      artifactKind: entry.artifactKind,
      description: entry.description,
      exampleKind: entry.exampleKind,
      ...artifactSchemaLinks(entry.schemaVersion),
    }));
    return res.status(200).json({ isSuccess: true, data: { items }, errors: null });
  } catch (error) { return next(error); }
});

router.get('/artifact-schemas/:schemaVersion', requireRepositoryScope('repository:read'), (req, res, next) => {
  try {
    return res.status(200).json({ isSuccess: true, data: lookupArtifactSchema(req.params.schemaVersion).schema, errors: null });
  } catch (error) { return next(error); }
});

router.get('/artifact-schemas/:schemaVersion/example', requireRepositoryScope('repository:read'), (req, res, next) => {
  try {
    const entry = lookupArtifactSchema(req.params.schemaVersion);
    const { markdown, sections } = structuredSectionsExample();
    // The Markdown is included so a reader can check the offsets: markdown.slice(start, end) === text.
    return res.status(200).json({
      isSuccess: true, data: sections, errors: null,
      meta: { schemaVersion: entry.schemaVersion, exampleKind: entry.exampleKind, offsetsBase: { artifactKind: 'FULLTEXT_MARKDOWN', content: markdown } },
    });
  } catch (error) { return next(error); }
});

router.get('/taxonomy', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const parsed = taxonomyQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('Invalid taxonomy query', 'INVALID_TAXONOMY_QUERY');
    const data = await repositoryApiService.listTaxonomy(parsed.data);
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.post('/taxonomy/sync', requireRepositoryScope('repository:write'), (_req, res) => {
  const current = getResearchTaxonomySyncState();
  const state = current.status === 'running' ? current : startResearchTaxonomySync();
  return res.status(current.status === 'running' ? 200 : 202).json({ isSuccess: true, data: { state }, errors: null });
});

router.get('/taxonomy/sync', requireRepositoryScope('repository:write'), (_req, res) => {
  return res.status(200).json({ isSuccess: true, data: { state: getResearchTaxonomySyncState() }, errors: null });
});

router.get('/taxonomy/:level/:taxonId', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const level = taxonomyLevelSchema.safeParse(req.params.level);
    if (!level.success) throw new BadRequestError('Unsupported taxonomy level', 'INVALID_TAXONOMY_LEVEL');
    const data = await repositoryApiService.getTaxonomyNode(level.data, req.params.taxonId);
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.get('/taxonomy/:level/:taxonId/children', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const level = taxonomyLevelSchema.safeParse(req.params.level);
    if (!level.success) throw new BadRequestError('Unsupported taxonomy level', 'INVALID_TAXONOMY_LEVEL');
    const childLevel = ({ domain: 'field', field: 'subfield', subfield: 'topic', topic: null } as const)[level.data];
    if (!childLevel) return res.status(200).json({ isSuccess: true, data: { items: [], nextCursor: null, taxonomyVersion: null, synchronizedAt: null, isSynchronized: false, nodeCount: 0 }, errors: null });
    const parsed = taxonomyQuerySchema.safeParse({ ...req.query, level: childLevel, parentId: req.params.taxonId });
    if (!parsed.success) throw new BadRequestError('Invalid taxonomy query', 'INVALID_TAXONOMY_QUERY');
    const data = await repositoryApiService.listTaxonomy(parsed.data);
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const parsed = workSearchQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('Invalid Work search query', 'INVALID_REPOSITORY_QUERY');
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const data = await repositoryApiService.searchWorks(parsed.data, client);
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.get('/journals', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const parsed = journalSearchQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('Invalid journal search query', 'INVALID_JOURNAL_QUERY');
    const data = await repositoryJournalsService.search(parsed.data);
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.post('/works/batch', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const parsed = batchWorksRequestSchema.safeParse(req.body);
    if (!parsed.success) throw new BadRequestError('Provide 1 to 100 workIds and a boolean includeArtifacts flag', 'INVALID_BATCH_QUERY');
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const data = await repositoryApiService.getWorksBatch(parsed.data.workIds, client, parsed.data.includeArtifacts, parsed.data.enrichMetadata);
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/facets', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const parsed = workFacetsQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('Invalid Work facet query', 'INVALID_REPOSITORY_QUERY');
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const data = await repositoryApiService.getWorkFacets(parsed.data, client);
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.get('/changes', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const parsed = workChangesQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('since must be an ISO 8601 timestamp; limit must be between 1 and 100', 'INVALID_CHANGES_QUERY');
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const data = await repositoryApiService.listWorkChanges(parsed.data.since, parsed.data.limit, parsed.data.cursor, client);
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.patch('/works/:workId/classification', requireRepositoryScope('repository:write'), async (req, res, next) => {
  try {
    const parsed = workClassificationSchema.safeParse(req.body);
    if (!parsed.success) throw new BadRequestError('Classification must use canonical OpenAlex IDs', 'INVALID_CLASSIFICATION');
    const topicIds = [...new Set(parsed.data.topicIds)];
    const primaryTopicId = parsed.data.primaryTopicId || topicIds[0];
    if (primaryTopicId && !topicIds.includes(primaryTopicId)) topicIds.unshift(primaryTopicId);
    const classification = {
      primaryTopicId,
      topicIds,
      subfieldIds: [...new Set(parsed.data.subfieldIds)],
      fieldIds: [...new Set(parsed.data.fieldIds)],
      domainIds: [...new Set(parsed.data.domainIds)],
      taxonomyVersion: 'openalex-2026-10',
    };
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    await repositoryApiService.getWork(req.params.workId, client);
    await researchRepository.updateWorkClassification(req.params.workId, classification);
    return res.status(200).json({ isSuccess: true, data: { workId: req.params.workId, classification }, errors: null });
  } catch (error) { return next(error); }
});

router.post('/works/import', requireRepositoryScope('repository:write'), parseRepositoryImport, async (req, res, next) => {
  try {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const pdf = files?.pdf?.[0];
    const idempotencyKey = req.header('Idempotency-Key')?.trim();
    if (!idempotencyKey || idempotencyKey.length > 200) throw new BadRequestError('Idempotency-Key header is required and must be at most 200 characters', 'IDEMPOTENCY_KEY_REQUIRED');
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const result = await repositoryImportService.importPaper({
      clientId: client.clientId,
      idempotencyKey,
      workId: typeof req.body.workId === 'string' ? req.body.workId.trim() : undefined,
      doi: typeof req.body.doi === 'string' ? req.body.doi.trim() : undefined,
      sourceArtifactId: typeof req.body.sourceArtifactId === 'string' ? req.body.sourceArtifactId.trim() : undefined,
      metadata: req.body.metadata,
      ...(pdf ? { pdfFile: pdf } : {}),
      ...(files?.analysis?.[0] ? { analysisFile: files.analysis[0] } : {}),
      ...(files?.fullTextMapping?.[0] ? { fullTextMappingFile: files.fullTextMapping[0] } : {}),
    });
    return res.status(201).json({ isSuccess: true, data: result, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const work = await repositoryApiService.getWorkDetails(req.params.workId, client);
    const metadataSources = await repositoryApiService.getWorkMetadataSources(req.params.workId, client);
    const data = {
      workId: req.params.workId,
      metadata: work.canonicalMetadata,
      identifiers: work.identifiers,
      classification: work.classification,
      availability: work.contentAvailability,
      rights: work.canonicalMetadata.rights || {
        license: null, licenseUrl: null, licenseSource: null,
        isOpenAccess: typeof work.canonicalMetadata.isOpenAccess === 'boolean' ? work.canonicalMetadata.isOpenAccess : null,
        oaStatus: null, fullTextVersion: null, textMiningAllowed: null, displayAllowed: null,
      },
      metadataProvenance: work.metadataProvenance,
      metadataSources,
      createdAt: work.createdAt,
      updatedAt: work.updatedAt,
      links: {
        metadata: `/api/public/v1/repository/works/${encodeURIComponent(req.params.workId)}/metadata`,
        artifacts: `/api/public/v1/repository/works/${encodeURIComponent(req.params.workId)}/artifacts`,
        analyses: `/api/public/v1/repository/works/${encodeURIComponent(req.params.workId)}/analysis-runs`,
      },
    };
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/metadata', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const format = metadataFormatSchema.safeParse(req.query.format || 'json');
    if (!format.success) throw new BadRequestError('Metadata format must be json, ris, or bibtex', 'INVALID_METADATA_FORMAT');
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const work = await repositoryApiService.getWork(req.params.workId, client);
    const data = {
      workId: req.params.workId,
      schemaVersion: work.schemaVersion,
      metadata: work.canonicalMetadata,
      identifiers: work.identifiers,
      classification: work.classification,
      provenance: work.metadataProvenance,
    };
    if (format.data === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeHeaderFileName(req.params.workId)}.json"`);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).send(JSON.stringify(data, null, 2));
    }
    const output = format.data === 'ris' ? toRis(data) : toBibtex(data);
    const extension = format.data === 'ris' ? 'ris' : 'bib';
    res.setHeader('Content-Type', format.data === 'ris' ? 'application/x-research-info-systems; charset=utf-8' : 'application/x-bibtex; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeHeaderFileName(req.params.workId)}.${extension}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(output);
  } catch (error) { return next(error); }
});

router.get('/works/:workId/artifacts', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const parsed = artifactListQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('Invalid artifact query', 'INVALID_ARTIFACT_QUERY');
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const artifacts = await repositoryApiService.getWorkArtifacts(req.params.workId, client, parsed.data.kind, parsed.data.limit);
    return res.status(200).json({
      isSuccess: true,
      data: artifacts.map((artifact) => buildArtifactManifest(req.params.workId, artifact)),
      errors: null,
    });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/artifacts/:artifactId', requireRepositoryScope('repository:read'), async (req, res, next) => {
  try {
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const { artifact } = await repositoryApiService.getWorkArtifact(req.params.workId, req.params.artifactId, client);
    return res.status(200).json({ isSuccess: true, data: buildArtifactManifest(req.params.workId, artifact), errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/artifacts/:artifactId/download', requireRepositoryScope('repository:read'), requireRepositoryScope('artifacts:download'), async (req, res, next) => {
  try {
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const file = await repositoryApiService.downloadWorkArtifact(req.params.workId, req.params.artifactId, client);
    return pipeArtifact(file, res, next);
  } catch (error) { return next(error); }
});

router.get('/analysis-schemas', requireRepositoryScope('analysis:read'), (_req, res, next) => {
  try {
    const items = listAnalysisSchemas().map((entry) => ({
      schemaVersion: entry.schemaVersion,
      source: 'SLR_PAPER_FETCHER',
      payloadSchemaVersions: entry.payloadSchemaVersions,
      description: entry.description,
      sampleKind: entry.sampleKind,
      ...analysisSchemaLinks(entry.schemaVersion),
    }));
    return res.status(200).json({ isSuccess: true, data: { items, defaultSchemaVersion: items[0]?.schemaVersion ?? null }, errors: null });
  } catch (error) { return next(error); }
});

router.get('/analysis-schemas/:schemaVersion', requireRepositoryScope('analysis:read'), (req, res, next) => {
  try {
    const entry = lookupAnalysisSchema(req.params.schemaVersion);
    return res.status(200).json({ isSuccess: true, data: entry.schema, errors: null });
  } catch (error) { return next(error); }
});

router.get('/analysis-schemas/:schemaVersion/example', requireRepositoryScope('analysis:read'), (req, res, next) => {
  try {
    const entry = lookupAnalysisSchema(req.params.schemaVersion);
    return res.status(200).json({ isSuccess: true, data: entry.sample, meta: { schemaVersion: entry.schemaVersion, sampleKind: entry.sampleKind }, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/analysis-runs', requireRepositoryScope('analysis:read'), async (req, res, next) => {
  try {
    const limitResult = req.query.limit === undefined ? 50 : Number(req.query.limit);
    if (!Number.isInteger(limitResult) || limitResult < 1 || limitResult > 100) throw new BadRequestError('limit must be between 1 and 100', 'INVALID_LIMIT');
    const schemaVersion = req.query.schemaVersion === undefined ? undefined : analysisSchemaVersionSchema.safeParse(req.query.schemaVersion);
    if (schemaVersion && !schemaVersion.success) throw new BadRequestError('schemaVersion is invalid', 'INVALID_SCHEMA_VERSION');
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const data = await repositoryApiService.getAnalysisRuns(req.params.workId, client, limitResult, { schemaVersion: schemaVersion?.data });
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/analysis', requireRepositoryScope('analysis:read'), requireRepositoryScope('artifacts:download'), async (req, res, next) => {
  try {
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const file = await repositoryApiService.downloadLatestAnalysisJson(req.params.workId, client);
    res.status(200).setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    if (file.contentLength !== undefined) res.setHeader('Content-Length', String(file.contentLength));
    file.stream.on('error', (error) => {
      if (res.headersSent) res.destroy(error as Error);
      else next(error);
    });
    return file.stream.pipe(res);
  } catch (error) { return next(error); }
});

router.get('/works/:workId/analysis-summary', requireRepositoryScope('analysis:read'), requireRepositoryScope('artifacts:download'), async (req, res, next) => {
  try {
    const rawQuery = req.originalUrl.split('?', 2)[1] ?? '';
    if (new URLSearchParams(rawQuery).has('')) {
      throw new BadRequestError('Use a named query parameter, such as include=terms', 'INVALID_ANALYSIS_SUMMARY_QUERY');
    }
    const parsed = analysisSummaryQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('Invalid analysis summary query', 'INVALID_ANALYSIS_SUMMARY_QUERY');
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const data = await repositoryApiService.getAnalysisSummary(req.params.workId, client, parsed.data);
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/analysis-runs/:runId', requireRepositoryScope('analysis:read'), async (req, res, next) => {
  try {
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const data = await repositoryApiService.getAnalysisRun(req.params.workId, req.params.runId, client);
    return res.status(200).json({ isSuccess: true, data, errors: null });
  } catch (error) { return next(error); }
});

router.get('/works/:workId/analysis-runs/:runId/artifacts/:artifactType', requireRepositoryScope('analysis:read'), requireRepositoryScope('artifacts:download'), async (req, res, next) => {
  try {
    const artifactType = analysisArtifactTypeSchema.safeParse(req.params.artifactType);
    if (!artifactType.success) throw new BadRequestError('Unsupported analysis artifact type', 'INVALID_ARTIFACT_TYPE');
    const client = (req as RepositoryApiRequest).repositoryApiClient!;
    const artifact = await repositoryApiService.getAnalysisRunArtifact(req.params.workId, req.params.runId, artifactType.data, client);
    const file = await repositoryApiService.downloadWorkArtifact(req.params.workId, artifact.artifactId, client);
    return pipeArtifact(file, res, next);
  } catch (error) { return next(error); }
});

function analysisSchemaLinks(schemaVersion: string) {
  const base = `/api/public/v1/repository/analysis-schemas/${encodeURIComponent(schemaVersion)}`;
  return { schemaUrl: base, exampleUrl: `${base}/example` };
}

function artifactSchemaLinks(schemaVersion: string) {
  const base = `/api/public/v1/repository/artifact-schemas/${encodeURIComponent(schemaVersion)}`;
  return { schemaUrl: base, exampleUrl: `${base}/example` };
}

function lookupArtifactSchema(schemaVersion: string) {
  const parsed = analysisSchemaVersionSchema.safeParse(schemaVersion);
  if (!parsed.success) throw new BadRequestError('schemaVersion is invalid', 'INVALID_SCHEMA_VERSION');
  const entry = getArtifactSchema(parsed.data);
  if (!entry) throw new NotFoundError('Artifact schema version not found', 'ARTIFACT_SCHEMA_NOT_FOUND');
  return entry;
}

function lookupAnalysisSchema(schemaVersion: string) {
  const parsed = analysisSchemaVersionSchema.safeParse(schemaVersion);
  if (!parsed.success) throw new BadRequestError('schemaVersion is invalid', 'INVALID_SCHEMA_VERSION');
  const entry = getAnalysisSchema(parsed.data);
  if (!entry) throw new NotFoundError('Analysis schema version not found', 'ANALYSIS_SCHEMA_NOT_FOUND');
  return entry;
}

function pipeArtifact(file: Awaited<ReturnType<typeof repositoryApiService.downloadWorkArtifact>>, res: Response, next: NextFunction) {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${safeHeaderFileName(file.fileName)}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  if (file.contentLength !== undefined) res.setHeader('Content-Length', String(file.contentLength));
  file.stream.on('error', (error) => {
    if (res.headersSent) res.destroy(error as Error);
    else next(error);
  });
  file.stream.pipe(res);
  return undefined;
}

function safeHeaderFileName(value: string): string {
  return value.replace(/[\r\n"\\/]/g, '_').slice(0, 180) || 'artifact.bin';
}

function risEscape(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function toRis(input: { workId: string; metadata: Record<string, unknown> }): string {
  const metadata = input.metadata;
  const authors = Array.isArray(metadata.authors) ? metadata.authors : [];
  const lines = [`TY  - ${metadata.publicationType === 'journal-article' ? 'JOUR' : 'GEN'}`, `TI  - ${risEscape(String(metadata.title || ''))}`];
  for (const author of authors) {
    const name = typeof author === 'string' ? author : author && typeof author === 'object' ? String((author as { name?: unknown }).name || '') : '';
    if (name) lines.push(`AU  - ${risEscape(name)}`);
  }
  if (metadata.abstract) lines.push(`AB  - ${risEscape(String(metadata.abstract))}`);
  if (metadata.publicationYear) lines.push(`PY  - ${metadata.publicationYear}`);
  if (metadata.journal || metadata.venue) lines.push(`JO  - ${risEscape(String(metadata.journal || metadata.venue))}`);
  if (metadata.doi || metadata.normalizedDoi) lines.push(`DO  - ${risEscape(String(metadata.doi || metadata.normalizedDoi))}`);
  if (Array.isArray(metadata.keywords)) for (const keyword of metadata.keywords) lines.push(`KW  - ${risEscape(String(keyword))}`);
  lines.push(`ID  - ${risEscape(input.workId)}`, 'ER  -');
  return `${lines.join('\r\n')}\r\n`;
}

function bibtexEscape(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/([\\{}])/g, '\\$1').trim();
}

function toBibtex(input: { workId: string; metadata: Record<string, unknown> }): string {
  const metadata = input.metadata;
  const authors = Array.isArray(metadata.authors) ? metadata.authors.map((author) => typeof author === 'string' ? author : String((author as { name?: unknown }).name || '')).filter(Boolean) : [];
  const doi = String(metadata.doi || metadata.normalizedDoi || '');
  const keySource = doi || input.workId;
  const key = keySource.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(-40) || 'work';
  const fields: Array<[string, unknown]> = [
    ['title', metadata.title], ['author', authors.join(' and ')], ['abstract', metadata.abstract],
    ['year', metadata.publicationYear], ['journal', metadata.journal || metadata.venue],
    ['volume', metadata.volume], ['number', metadata.issue], ['pages', metadata.pages],
    ['publisher', metadata.publisher], ['doi', doi],
  ];
  const output = fields.filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([name, value]) => `  ${name} = {${bibtexEscape(String(value))}}`).join(',\n');
  return `@article{${key},\n${output}\n}\n`;
}

export default router;
