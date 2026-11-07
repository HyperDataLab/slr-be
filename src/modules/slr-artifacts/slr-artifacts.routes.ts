import { Router, type RequestHandler } from 'express';
import { z, type ZodType } from 'zod';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { A3_SCHEMA } from './slr-artifacts.a3.validation.js';
import {
  artifactTypeSchema,
  generateRunBodySchema,
  reviewArtifactBodySchema,
  runIdSchema,
  storedPayloadKeySchema,
  validateA3BodySchema,
} from './slr-artifacts.schemas.js';
import { SlrArtifactsService } from './slr-artifacts.service.js';

export interface SlrArtifactsRouteOptions {
  service?: Pick<SlrArtifactsService,
    'buildCorpus' | 'generateRun' | 'listRuns' | 'getRun' | 'getArtifact' | 'reviewArtifact' | 'validateA3Graph'>;
  auth?: RequestHandler;
  owner?: RequestHandler;
  member?: RequestHandler;
}

function parse<Schema extends ZodType>(schema: Schema, value: unknown, code: string): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const detail = result.error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; ');
    throw new BadRequestError(`Invalid request: ${detail}`, code);
  }
  return result.data as z.output<Schema>;
}

// `isSuccess` is the flag the frontend envelope checks; `success` is kept for existing callers.
const send = (data: unknown) => ({ success: true, isSuccess: true, data, message: '' });

/** SLR artifacts A1-A10, mounted at `/projects/:projectId/synthesis/artifacts`. */
export function createSlrArtifactsRouter(options: SlrArtifactsRouteOptions = {}) {
  const router = Router({ mergeParams: true });
  const service = options.service ?? new SlrArtifactsService();
  const auth = options.auth ?? requireAuth;
  const owner = options.owner ?? requireProjectRole('OWNER');
  const member = options.member ?? requireProjectRole('MEMBER');
  router.use(auth);

  router.get('/schemas/a3', member, (_req, res) => res.json(send(A3_SCHEMA)));

  router.get('/corpus', member, async (req, res, next) => {
    try {
      return res.json(send(await service.buildCorpus(req.params.projectId)));
    } catch (error) { return next(error); }
  });

  router.post('/a3/validate', member, async (req, res, next) => {
    try {
      const body = parse(validateA3BodySchema, req.body, 'A3_VALIDATE_INVALID_INPUT');
      if (body.runId) parse(runIdSchema, body.runId, 'ARTIFACT_RUN_INVALID_ID');
      return res.json(send(await service.validateA3Graph(req.params.projectId, body.graph, body.runId)));
    } catch (error) { return next(error); }
  });

  router.post('/runs', owner, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = parse(generateRunBodySchema, req.body ?? {}, 'ARTIFACT_RUN_INVALID_INPUT');
      return res.status(201).json(send(await service.generateRun(req.params.projectId, req.user!.uid, body)));
    } catch (error) { return next(error); }
  });

  router.get('/runs', member, async (req, res, next) => {
    try {
      return res.json(send(await service.listRuns(req.params.projectId)));
    } catch (error) { return next(error); }
  });

  router.get('/runs/:runId', member, async (req, res, next) => {
    try {
      const runId = parse(runIdSchema, req.params.runId, 'ARTIFACT_RUN_INVALID_ID');
      return res.json(send(await service.getRun(req.params.projectId, runId)));
    } catch (error) { return next(error); }
  });

  router.get('/runs/:runId/artifacts/:artifactType', member, async (req, res, next) => {
    try {
      const runId = parse(runIdSchema, req.params.runId, 'ARTIFACT_RUN_INVALID_ID');
      const key = parse(storedPayloadKeySchema, req.params.artifactType, 'ARTIFACT_TYPE_INVALID');
      return res.json(send(await service.getArtifact(req.params.projectId, runId, key)));
    } catch (error) { return next(error); }
  });

  router.post('/runs/:runId/artifacts/:artifactType/review', owner, async (req: AuthenticatedRequest, res, next) => {
    try {
      const runId = parse(runIdSchema, req.params.runId, 'ARTIFACT_RUN_INVALID_ID');
      const type = parse(artifactTypeSchema, req.params.artifactType, 'ARTIFACT_TYPE_INVALID');
      const body = parse(reviewArtifactBodySchema, req.body, 'ARTIFACT_REVIEW_INVALID_INPUT');
      return res.json(send(await service.reviewArtifact(req.params.projectId, runId, type, req.user!.uid, body)));
    } catch (error) { return next(error); }
  });

  return router;
}

export default createSlrArtifactsRouter();
