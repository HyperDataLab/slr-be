import { Router, type RequestHandler } from 'express';
import { z, type ZodType } from 'zod';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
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
import {
  enqueueSlrArtifactGeneration,
  getSlrArtifactGenerationJob,
  toSlrArtifactGenerationJobStatus,
  watchSlrArtifactGenerationJob,
  type SlrArtifactGenerationJobStatus,
} from './slr-artifact-generation.jobs.js';

const generationJobIdSchema = z.string().uuid();

export interface SlrArtifactsRouteOptions {
  service?: Pick<SlrArtifactsService,
    'buildCorpus' | 'generateRun' | 'listRuns' | 'getRun' | 'getArtifact' | 'reviewArtifact' | 'validateA3Graph'>;
  jobs?: {
    enqueue: typeof enqueueSlrArtifactGeneration;
    get: typeof getSlrArtifactGenerationJob;
    watch: typeof watchSlrArtifactGenerationJob;
  };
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
  const jobs = options.jobs ?? {
    enqueue: enqueueSlrArtifactGeneration,
    get: getSlrArtifactGenerationJob,
    watch: watchSlrArtifactGenerationJob,
  };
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
      const job = await jobs.enqueue(req.params.projectId, req.user!.uid, body);
      const eventsUrl = `${req.baseUrl}/runs/jobs/${encodeURIComponent(job.jobId)}/events`;
      return res.status(202).json({
        ...send({ job: toSlrArtifactGenerationJobStatus(job), eventsUrl }),
        message: 'Artifact generation queued',
      });
    } catch (error) { return next(error); }
  });

  router.get('/runs', member, async (req, res, next) => {
    try {
      return res.json(send(await service.listRuns(req.params.projectId)));
    } catch (error) { return next(error); }
  });

  router.get('/runs/jobs/:jobId/events', member, async (req, res, next) => {
    try {
      const projectId = req.params.projectId;
      const jobId = parse(generationJobIdSchema, req.params.jobId, 'ARTIFACT_GENERATION_JOB_INVALID_ID');
      const initialJob = await jobs.get(projectId, jobId);
      if (!initialJob) throw new NotFoundError('Artifact generation job not found', 'ARTIFACT_GENERATION_JOB_NOT_FOUND');
      res.status(200);
      res.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
      res.write('retry: 3000\n\n');

      let closed = false;
      let lastPayload = '';
      let heartbeatTimer: NodeJS.Timeout | undefined;
      let unsubscribe: (() => void) | undefined;
      const stop = () => {
        closed = true;
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        unsubscribe?.();
      };
      const emit = (status: SlrArtifactGenerationJobStatus) => {
        const payload = JSON.stringify(status);
        if (payload !== lastPayload && !closed) {
          lastPayload = payload;
          res.write(`event: status\ndata: ${payload}\n\n`);
        }
        return status.status === 'COMPLETED' || status.status === 'FAILED';
      };
      const finish = () => {
        stop();
        if (!res.writableEnded) res.end();
      };
      const streamError = (error: Error) => {
        req.log?.warn({ err: error, projectId, jobId }, 'SLR artifact generation status stream ended');
        if (!closed) {
          res.write(`event: stream-error\ndata: ${JSON.stringify({ message: 'Could not read generation status. Reconnect and retry.' })}\n\n`);
          finish();
        }
      };

      res.once('close', stop);
      if (emit(toSlrArtifactGenerationJobStatus(initialJob))) {
        finish();
        return;
      }
      heartbeatTimer = setInterval(() => {
        if (!closed) res.write(': keep-alive\n\n');
      }, 10_000);
      heartbeatTimer.unref();
      try {
        unsubscribe = jobs.watch(jobId, projectId, (job) => {
          if (emit(job)) finish();
        }, streamError);
        if (closed) unsubscribe();
      } catch (error) {
        streamError(error instanceof Error ? error : new Error('Status subscription failed'));
      }
    } catch (error) { return next(error); }
  });

  router.get('/runs/jobs/:jobId', member, async (req, res, next) => {
    try {
      const jobId = parse(generationJobIdSchema, req.params.jobId, 'ARTIFACT_GENERATION_JOB_INVALID_ID');
      const job = await jobs.get(req.params.projectId, jobId);
      if (!job) throw new NotFoundError('Artifact generation job not found', 'ARTIFACT_GENERATION_JOB_NOT_FOUND');
      return res.json(send(toSlrArtifactGenerationJobStatus(job)));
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
