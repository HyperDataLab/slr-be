import { Router, type NextFunction, type Response } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { QualityCriteriaTemplateController } from './quality-criteria-template.controller.js';
import { QualityProcessController } from './quality-process.controller.js';
import { parseDecisionId } from './quality-decision.js';
import { parseResolutionId } from './quality-resolution.js';
import { projectIdFromProcessId, resolveSingleProjectId } from './quality-strategy.js';
import {
  assignQualityPapersSchema,
  autoResolveQualitySchema,
  bulkQualityChecklistsSchema,
  bulkQualityCriteriaSchema,
  createCriteriaTemplateSchema,
  createQualityDecisionSchema,
  createQualityResolutionSchema,
  updateCriteriaTemplateSchema,
  updateQualityResolutionSchema,
  updateQualityDecisionSchema,
  upsertQualityStrategySchema,
} from './quality.schemas.js';

const router = Router();
const controller = new QualityProcessController();
const templates = new QualityCriteriaTemplateController();

/**
 * `requireProjectRole` reads `req.params.projectId`. These endpoints identify the project in other
 * ways (process id, or a project-scoped strategy/checklist id), so resolve it first.
 */
const resolveProject = (resolve: (req: AuthenticatedRequest) => string) =>
  (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      req.params.projectId = resolve(req);
      next();
    } catch (error) {
      next(error);
    }
  };

const fromProcessParam = resolveProject((req) => projectIdFromProcessId(req.params.processId));
const fromProcessBody = resolveProject((req) => projectIdFromProcessId(req.body.qualityAssessmentProcessId));
const fromDecisionId = resolveProject((req) => parseDecisionId(req.params.id).projectId);
const fromResolutionId = resolveProject((req) => parseResolutionId(req.params.id).projectId);
const fromStrategyIds = resolveProject((req) =>
  resolveSingleProjectId((req.body as { qaStrategyId: string }[]).map((item) => item.qaStrategyId)));
const fromChecklistIds = resolveProject((req) =>
  resolveSingleProjectId((req.body as { checklistId: string }[]).map((item) => item.checklistId)));

router.use(requireAuth);

// Library of criteria templates a leader can start from. Not tied to a project, so any signed-in user may
// read it and manage their own templates; system templates need a global admin (checked in the service).
router.get('/criteria-templates', templates.list);
router.post('/criteria-templates', validate(createCriteriaTemplateSchema), templates.create);
router.put('/criteria-templates/:id', validate(updateCriteriaTemplateSchema), templates.update);
router.delete('/criteria-templates/:id', templates.remove);

// Criteria setup (OWNER). Registered before `/:processId/*` so these literal paths are never read as a process id.
router.post('/strategies/upsert', validate(upsertQualityStrategySchema), fromProcessBody, requireProjectRole('OWNER'), controller.upsertStrategy);
router.post('/checklists/bulk', validate(bulkQualityChecklistsSchema), fromStrategyIds, requireProjectRole('OWNER'), controller.bulkChecklists);
router.post('/criteria/bulk', validate(bulkQualityCriteriaSchema), fromChecklistIds, requireProjectRole('OWNER'), controller.bulkCriteria);

// Assignment of included papers to reviewers (OWNER).
router.post('/assignments', validate(assignQualityPapersSchema), fromProcessBody, requireProjectRole('OWNER'), controller.assignPapers);

// Reviewer scoring. Any project member may call these; the service requires the caller to be assigned to the paper.
router.post('/decisions', validate(createQualityDecisionSchema), fromProcessBody, requireProjectRole('MEMBER'), controller.createDecision);
router.put('/decisions/:id', validate(updateQualityDecisionSchema), fromDecisionId, requireProjectRole('MEMBER'), controller.updateDecision);

// Final verdicts (OWNER): one resolution per paper, or every fully assessed paper at once.
router.post('/resolutions', validate(createQualityResolutionSchema), fromProcessBody, requireProjectRole('OWNER'), controller.createResolution);
router.put('/resolutions/:id', validate(updateQualityResolutionSchema), fromResolutionId, requireProjectRole('OWNER'), controller.updateResolution);
router.post('/auto-resolve', validate(autoResolveQualitySchema), fromProcessBody, requireProjectRole('OWNER'), controller.autoResolve);
router.post('/:processId/papers/:paperId/reopen', fromProcessParam, requireProjectRole('OWNER'), controller.reopenPaper);

// Phase lifecycle.
router.get('/:processId', fromProcessParam, requireProjectRole('MEMBER'), controller.getProcess);
router.post('/:processId/start', fromProcessParam, requireProjectRole('OWNER'), controller.start);
router.post('/:processId/complete', fromProcessParam, requireProjectRole('OWNER'), controller.complete);

// Reads.
router.get('/:processId/strategies', fromProcessParam, requireProjectRole('MEMBER'), controller.getStrategies);
router.get('/:processId/leader', fromProcessParam, requireProjectRole('OWNER'), controller.getLeaderDashboard);
router.get('/:processId/assignments/my', fromProcessParam, requireProjectRole('MEMBER'), controller.getMyAssignments);
router.get('/:processId/export/csv', fromProcessParam, requireProjectRole('OWNER'), controller.exportResults);

export default router;
