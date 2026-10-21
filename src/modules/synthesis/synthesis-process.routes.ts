import { Router, type NextFunction, type Response } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { SynthesisController } from './synthesis.controller.js';
import { parseEvidenceId, parseFindingId, parseThemeId, projectIdFromProcessId } from './synthesis-ids.js';
import {
  addEvidenceSchema,
  createThemeSchema,
  saveFindingSchema,
  updateThemeSchema,
  upsertStrategySchema,
} from './synthesis.schemas.js';
import { createArgumentWebLinkSchema, upsertArgumentGraphSchema } from './synthesis-argument.schemas.js';

/**
 * Process-centric Synthesis endpoints the current frontend calls (`/synthesis-execution/*`, `/synthesis/*`).
 * They share the controller and the project-scoped routes' role checks. `requireProjectRole` reads
 * `req.params.projectId`, so each route first resolves it, and the theme/evidence/finding it names, from
 * the process or entity id in the URL.
 */
const controller = new SynthesisController();

const resolveParams = (resolve: (req: AuthenticatedRequest) => Record<string, string>) =>
  (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      Object.assign(req.params, resolve(req));
      next();
    } catch (error) {
      next(error);
    }
  };

const fromProcess = resolveParams((req) => ({ projectId: projectIdFromProcessId(req.params.processId) }));
const fromThemeId = resolveParams((req) => parseThemeId(req.params.themeId));
const fromEvidenceId = resolveParams((req) => parseEvidenceId(req.params.evidenceId));
const fromFindingId = resolveParams((req) => parseFindingId(req.params.findingId));
const fromStrategyBody = resolveParams((req) => ({ projectId: projectIdFromProcessId(String(req.body.synthesisProcessId ?? '')) }));

export const synthesisExecutionRoutes = Router();
synthesisExecutionRoutes.use(requireAuth);

// Entity ids carry their project. Registered before `/:processId/*` so they are never read as a process id.
synthesisExecutionRoutes.put('/themes/:themeId', fromThemeId, requireProjectRole('LECTURER'), validate(updateThemeSchema), controller.updateTheme);
synthesisExecutionRoutes.delete('/themes/:themeId', fromThemeId, requireProjectRole('LECTURER'), controller.deleteTheme);
synthesisExecutionRoutes.post('/themes/:themeId/evidence', fromThemeId, requireProjectRole('LECTURER'), validate(addEvidenceSchema), controller.addEvidence);
synthesisExecutionRoutes.delete('/evidence/:evidenceId', fromEvidenceId, requireProjectRole('LECTURER'), controller.removeEvidence);
synthesisExecutionRoutes.put('/findings/:findingId', fromFindingId, requireProjectRole('LECTURER'), validate(saveFindingSchema), controller.saveFinding);

synthesisExecutionRoutes.post('/:processId/start', fromProcess, requireProjectRole('OWNER'), controller.start);
synthesisExecutionRoutes.post('/:processId/complete', fromProcess, requireProjectRole('OWNER'), controller.complete);
synthesisExecutionRoutes.get('/:processId/workspace', fromProcess, requireProjectRole('MEMBER'), controller.getWorkspace);
synthesisExecutionRoutes.get('/:processId/extracted-data', fromProcess, requireProjectRole('MEMBER'), controller.listSourceData);
synthesisExecutionRoutes.post('/:processId/themes', fromProcess, requireProjectRole('LECTURER'), validate(createThemeSchema), controller.createTheme);
synthesisExecutionRoutes.get('/:processId/argument-graphs', fromProcess, requireProjectRole('MEMBER'), controller.listArgumentGraphs);
synthesisExecutionRoutes.get('/:processId/argument-graphs/:paperId', fromProcess, requireProjectRole('MEMBER'), controller.getArgumentGraph);
synthesisExecutionRoutes.put('/:processId/argument-graphs/:paperId', fromProcess, requireProjectRole('LECTURER'), validate(upsertArgumentGraphSchema), controller.upsertArgumentGraph);
synthesisExecutionRoutes.post('/:processId/argument-graphs/:paperId/submit', fromProcess, requireProjectRole('LECTURER'), controller.submitArgumentGraph);
synthesisExecutionRoutes.post('/:processId/argument-graphs/:paperId/approve', fromProcess, requireProjectRole('LECTURER'), controller.approveArgumentGraph);
synthesisExecutionRoutes.get('/:processId/argument-web', fromProcess, requireProjectRole('MEMBER'), controller.getArgumentWeb);
synthesisExecutionRoutes.post('/:processId/argument-web/links', fromProcess, requireProjectRole('LECTURER'), validate(createArgumentWebLinkSchema), controller.createArgumentWebLink);
synthesisExecutionRoutes.delete('/:processId/argument-web/links/:linkId', fromProcess, requireProjectRole('LECTURER'), controller.deleteArgumentWebLink);

export const synthesisStrategyRoutes = Router();
synthesisStrategyRoutes.use(requireAuth);

synthesisStrategyRoutes.post('/strategies/upsert', validate(upsertStrategySchema), fromStrategyBody, requireProjectRole('LECTURER'), controller.upsertStrategy);
synthesisStrategyRoutes.get('/process/:processId/synthesis-strategies', fromProcess, requireProjectRole('MEMBER'), controller.listStrategies);
