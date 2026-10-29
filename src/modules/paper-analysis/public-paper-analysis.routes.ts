import { createHash } from 'node:crypto';
import multer from 'multer';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { env } from '../../config/env.js';
import { AppError, BadRequestError, ConflictError, ForbiddenError } from '../../shared/errors/app-error.js';
import { requirePublicApiKey, requirePublicApiScope } from '../../middleware/public-api-key.middleware.js';
import type { RepositoryApiRequest, RepositoryScope } from '../repository-api/repository-api.auth.js';
import { artifactTypeSchema } from './paper-analysis.schemas.js';
import { paperAnalysisService, type AnalysisArtifactType, type PaperAnalysisRun } from './paper-analysis.service.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 4, fields: 8, fieldSize: 256 * 1024 },
}).fields([
  { name: 'analysis', maxCount: 1 },
  { name: 'fullTextMarkdown', maxCount: 1 },
  { name: 'fullTextMapping', maxCount: 1 },
  { name: 'pdf', maxCount: 1 },
]);

const rateWindows = new Map<string, { count: number; expiresAt: number }>();
const analysisRateLimit = (req: Request, _res: Response, next: NextFunction) => {
  const projectId = req.params.projectId || '';
  const keyHash = createHash('sha256').update(req.header('X-API-Key') || '').digest('hex').slice(0, 16);
  const key = `${projectId}:${req.ip}:${keyHash}`;
  const current = rateWindows.get(key);
  const now = Date.now();
  if (!current || current.expiresAt <= now) {
    rateWindows.set(key, { count: 1, expiresAt: now + 60_000 });
    if (rateWindows.size > 10_000) for (const [id, value] of rateWindows) if (value.expiresAt <= now) rateWindows.delete(id);
    return next();
  }
  if (current.count >= 120) return next(new AppError('Analysis API rate limit exceeded; retry after one minute', 429, 'RATE_LIMITED'));
  current.count += 1;
  return next();
};

const requireAnalysisScope = (scope: Extract<RepositoryScope, 'analysis:read' | 'analysis:write'>) => {
  const repositoryScopeCheck = requirePublicApiScope(scope, (req) => req.params.projectId);
  return (req: Request, res: Response, next: NextFunction) => {
    if ((req as RepositoryApiRequest).repositoryApiClient) return repositoryScopeCheck(req, res, next);
    const allowed = env.PUBLIC_ANALYSIS_PROJECT_IDS.split(',').map((id) => id.trim()).filter(Boolean);
    if (!allowed.length || !allowed.includes(req.params.projectId)) {
      return next(new ForbiddenError('The API key is not enabled for this project', 'PROJECT_SCOPE_DENIED'));
    }
    next();
  };
};
const requireAnalysisRead = requireAnalysisScope('analysis:read');
const requireAnalysisWrite = requireAnalysisScope('analysis:write');

router.use(requirePublicApiKey);

const parseAnalysisUpload = (req: Request, res: Response, next: NextFunction) => {
  upload(req, res, (error) => {
    if (error) {
      if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') return next(new BadRequestError('An uploaded file exceeds the 50 MB request limit', 'UPLOAD_TOO_LARGE'));
      return next(error);
    }
    next();
  });
};

const createRun = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const analysis = files?.analysis?.[0];
    const fullTextMarkdown = files?.fullTextMarkdown?.[0];
    const fullTextMapping = files?.fullTextMapping?.[0];
    const pdf = files?.pdf?.[0];
    if (!analysis || (!fullTextMarkdown && !fullTextMapping)) throw new BadRequestError('analysis (.json) and either fullTextMarkdown (.md) or fullTextMapping (.json) are required', 'ANALYSIS_ARTIFACTS_REQUIRED');
    const idempotencyKey = req.header('Idempotency-Key')?.trim();
    if (!idempotencyKey || idempotencyKey.length > 200) throw new BadRequestError('Idempotency-Key header is required and must be at most 200 characters', 'IDEMPOTENCY_KEY_REQUIRED');
    const run = await paperAnalysisService.createRun({
      projectId: req.params.projectId,
      paperId: typeof req.body.paperId === 'string' ? req.body.paperId.trim() || undefined : undefined,
      doi: typeof req.body.doi === 'string' ? req.body.doi.trim() || undefined : undefined,
      metadata: req.body.metadata,
      idempotencyKey,
      analysisFile: analysis,
      ...(fullTextMarkdown ? { markdownFile: fullTextMarkdown } : {}),
      ...(fullTextMapping ? { fullTextMappingFile: fullTextMapping } : {}),
      ...(pdf ? { pdfFile: pdf } : {}),
    });
    return res.status(201).json({ isSuccess: true, data: responseRun(run), errors: null });
  } catch (error) { return next(error); }
};

const bindPaperId = (req: Request, _res: Response, next: NextFunction) => {
  const supplied = typeof req.body?.paperId === 'string' ? req.body.paperId.trim() : '';
  if (supplied && supplied !== req.params.paperId) return next(new ConflictError('paperId in the URL and form body do not match', 'PAPER_ID_CONFLICT'));
  req.body = { ...(req.body || {}), paperId: req.params.paperId };
  next();
};

router.post('/projects/:projectId/analysis-runs', requireAnalysisWrite, analysisRateLimit, parseAnalysisUpload, createRun);
router.post('/projects/:projectId/papers/:paperId/analysis-runs', requireAnalysisWrite, analysisRateLimit, bindPaperId, parseAnalysisUpload, createRun);

router.get('/projects/:projectId/papers/:paperId/analysis-runs', requireAnalysisRead, analysisRateLimit, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const runs = await paperAnalysisService.listRuns(req.params.projectId, req.params.paperId);
    return res.status(200).json({ isSuccess: true, data: runs.map(responseRun), errors: null });
  } catch (error) { return next(error); }
});

router.get('/projects/:projectId/papers/:paperId/analysis-runs/:runId', requireAnalysisRead, analysisRateLimit, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const run = await paperAnalysisService.getRun(req.params.projectId, req.params.paperId, req.params.runId);
    return res.status(200).json({ isSuccess: true, data: responseRun(run), errors: null });
  } catch (error) { return next(error); }
});

router.get('/projects/:projectId/papers/:paperId/analysis-runs/:runId/artifacts/:artifactType', requireAnalysisRead, analysisRateLimit, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = artifactTypeSchema.safeParse(req.params.artifactType);
    if (!parsed.success) throw new BadRequestError('Unsupported artifact type', 'INVALID_ARTIFACT_TYPE');
    const artifact = await paperAnalysisService.readArtifact(req.params.projectId, req.params.paperId, req.params.runId, parsed.data as AnalysisArtifactType);
    res.setHeader('Content-Type', artifact.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${artifact.fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(artifact.buffer);
  } catch (error) { return next(error); }
});

function responseRun(run: PaperAnalysisRun) {
  const base = run.projectId && run.paperId
    ? `/api/public/projects/${encodeURIComponent(run.projectId)}/papers/${encodeURIComponent(run.paperId)}/analysis-runs/${encodeURIComponent(run.runId)}`
    : `/api/public/v1/repository/works/${encodeURIComponent(run.workId)}/analysis-runs/${encodeURIComponent(run.runId)}`;
  return {
    ...run,
    artifactUrls: {
      analysisJson: run.status === 'READY' && run.artifacts['analysis-json']?.status === 'READY' ? `${base}/artifacts/analysis-json` : null,
      fullTextMarkdown: run.status === 'READY' && run.artifacts['fulltext-markdown']?.status === 'READY' ? `${base}/artifacts/fulltext-markdown` : null,
      fullTextMapping: run.status === 'READY' && run.artifacts['fulltext-mapping']?.status === 'READY' ? `${base}/artifacts/fulltext-mapping` : null,
      sourcePdf: run.sourcePdfArtifactId ? `${base}/artifacts/source-pdf` : null,
    },
  };
}

export default router;
