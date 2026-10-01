import { Router, type Response, type NextFunction } from 'express';
import authRoutes from './modules/auth/auth.routes.js';
import auditRoutes from './modules/audit/audit.routes.js';
import masterSourcesRoutes from './modules/master-sources/master-sources.routes.js';
import { MasterSourcesController } from './modules/master-sources/master-sources.controller.js';
import exclusionReasonsRoutes from './modules/exclusion-reasons/exclusion-reasons.routes.js';
import checklistTemplatesRoutes from './modules/checklist-templates/checklist-templates.routes.js';
import reviewChecklistsRoutes from './modules/checklist-templates/review-checklists.routes.js';
import usersRoutes from './modules/users/users.routes.js';
import projectsRoutes from './modules/projects/projects.routes.js';
import protocolRoutes from './modules/protocol/protocol.routes.js';
import papersRoutes from './modules/papers/papers.routes.js';
import deduplicationRoutes, { duplicatePairsRouter } from './modules/deduplication/deduplication.routes.js';
import screeningRoutes from './modules/screening/screening.routes.js';
import qualityRoutes from './modules/quality-assessment/quality.routes.js';
import extractionRoutes from './modules/data-extraction/extraction.routes.js';
import synthesisRoutes from './modules/synthesis/synthesis.routes.js';
import prismaRoutes from './modules/prisma/prisma.routes.js';
import aiRoutes from './modules/ai/ai.routes.js';
import aiSetupRoutes from './modules/ai-setup/ai-setup.routes.js';
import searchRoutes from './modules/search/search.routes.js';
import notificationsRoutes from './modules/notifications/notifications.routes.js';
import uploadRoutes from './modules/upload/upload.routes.js';
import invitationsRoutes from './modules/invitations/invitations.routes.js';
import paperImportRoutes, { worksRouter as paperWorksRoutes } from './modules/paper-import/paper-import.routes.js';
import paperDiscoveryRoutes from './modules/papers/paper-discovery.routes.js';
import paperPoolRoutes, { paperPoolTopLevelRoutes } from './modules/paper-pool/paper-pool.routes.js';
import phaseCompatibilityRoutes from './modules/compatibility/phase-compatibility.routes.js';
import {
  dataExtractionTemplateRouter,
  dataExtractionProcessesRouter,
} from './modules/data-extraction/data-extraction-conducting.routes.js';
import { PaperFulltextController } from './modules/papers/paper-fulltext.controller.js';
import { ScreeningController } from './modules/screening/screening.controller.js';
import { PapersController } from './modules/papers/papers.controller.js';
import { upload } from './middleware/upload.middleware.js';
import { requireAuth } from './middleware/auth.middleware.js';
import { requireProjectRole } from './middleware/role.middleware.js';
import { requireProcessProjectRole } from './middleware/role.middleware.js';
import { requireReviewerAssignment } from './middleware/reviewer-access.middleware.js';
import { validate } from './middleware/validation.middleware.js';
import { AuthenticatedRequest } from './shared/types/common.types.js';
import { env } from './config/env.js';
import { compatibilityTelemetry } from './middleware/compatibility-telemetry.middleware.js';
import { assignPapersSchema } from './modules/papers/papers.schemas.js';
import { ReviewProcessesController } from './modules/review-processes/review-processes.controller.js';
import reviewAssignmentsRoutes from './modules/review-assignments/review-assignments.routes.js';
import reviewProcessLifecycleRoutes from './modules/review-processes/review-process-lifecycle.routes.js';
import studySelectionRoutes from './modules/study-selection/study-selection.routes.js';
import selectionCriteriaRoutes from './modules/study-selection/selection-criteria.routes.js';
import checklistTemplateRoutes, { activationRouter as checklistTemplateActivationRoutes } from './modules/study-selection/checklist-template.routes.js';
import {
  addPapersFromFilterSettingSchema,
  addSelectedPapersSchema,
} from './modules/review-processes/review-processes.schemas.js';

const paperFulltextController = new PaperFulltextController();
const screeningController = new ScreeningController();
const papersController = new PapersController();
const reviewProcessesController = new ReviewProcessesController();
const masterSourcesController = new MasterSourcesController();

const requireLecturerForFulltext = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) => {
  req.params.projectId = String(req.body?.ProjectId || req.body?.projectId || '');
  return requireProjectRole('LECTURER')(req, res, next);
};

const router = Router();

// Root health check
router.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Auth & User routes
router.use('/auth', authRoutes);
router.use('/auditlog', auditRoutes);
router.use('/audit-logs', auditRoutes);
router.use('/admin/master-sources', masterSourcesRoutes);
router.get('/master-sources/available', masterSourcesController.getAvailable);
router.use('/exclusion-reason-libraries', exclusionReasonsRoutes);
router.use('/checklist', checklistTemplatesRoutes);
router.use('/checklist-templates', checklistTemplatesRoutes);
router.use('/reviews', reviewChecklistsRoutes);
router.use('/users', usersRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/upload', uploadRoutes);
router.use('/invitations', invitationsRoutes);
if (env.ENABLE_COMPATIBILITY_ROUTES) {
  router.use('/data-extraction', compatibilityTelemetry, dataExtractionTemplateRouter);
  router.use('/data-extraction-processes', compatibilityTelemetry, dataExtractionProcessesRouter);
}
if (env.ENABLE_COMPATIBILITY_ROUTES) {
  router.use(compatibilityTelemetry, phaseCompatibilityRoutes);
}
// Legacy paper import/search contract used by the current frontend.
router.post('/papers/assign', requireAuth, validate(assignPapersSchema), papersController.assign);
router.use('/papers', paperImportRoutes);
router.use('/papers', paperDiscoveryRoutes);
router.get('/papers/:paperId', requireAuth, papersController.getByIdGlobal);
router.use('/works', paperWorksRoutes);
router.use('/', paperPoolTopLevelRoutes);

// Fulltext upload endpoint (matches Frontend studySelectionService)
router.post('/paper-fulltext/upload', requireAuth, upload.single('File'), requireLecturerForFulltext, paperFulltextController.uploadPdf);
router.post('/paper-fulltext/upload-pdf', requireAuth, upload.single('file'), requireLecturerForFulltext, paperFulltextController.uploadPdf);

// Core Govern routes
const coreGovernRouter = Router();
coreGovernRouter.get('/review-needs/project/:projectId', (req, res) => {
  const { projectId } = req.params;
  const createdAt = new Date().toISOString();

  res.status(200).json({
    isSuccess: true,
    data: [
      {
        needId: 'need_1',
        projectId,
        description: 'Synthesize recent advancements and open questions in the literature.',
        justification: 'The review is needed to identify the current research gap and guide the project scope.',
        identifiedBy: 'System',
        createdAt,
      },
    ],
    message: '',
    errors: null,
  });
});
coreGovernRouter.get('/commissioning-documents/project/:projectId', (_req, res) => {
  res.status(200).json({ isSuccess: true, data: [], message: '', errors: null });
});
router.use('/core-govern', coreGovernRouter);

// Review Processes routes (Model 1.1: 1 Project = 1 Review Process)
const reviewProcessesRouter = Router();
reviewProcessesRouter.use(requireAuth);
reviewProcessesRouter.post(
  '/:id/papers',
  requireProcessProjectRole('OWNER'),
  validate(addSelectedPapersSchema),
  reviewProcessesController.addSelectedPapers,
);
reviewProcessesRouter.post(
  '/:id/papers/add-from-filter-setting',
  requireProcessProjectRole('OWNER'),
  validate(addPapersFromFilterSettingSchema),
  reviewProcessesController.addPapersFromFilterSetting,
);
reviewProcessesRouter.get('/:id', requireProcessProjectRole('MEMBER'), reviewProcessesController.getOverview);
if (env.ENABLE_COMPATIBILITY_ROUTES) {
  router.use('/review-processes', compatibilityTelemetry, reviewProcessesRouter);
}

// Study Selection compatibility routes used by the current frontend.
if (env.ENABLE_COMPATIBILITY_ROUTES) {
  router.use('/study-selection', compatibilityTelemetry, studySelectionRoutes);
}

// Legacy decision routes continue to use the canonical screening service.
const studySelectionRouter = Router();
const bridgeProjectId = (req: any, _res: any, next: any) => {
  if (req.params.processId) {
    req.params.projectId = req.params.processId.replace(/^(?:rp_|sp_)/, '');
  }
  next();
};
studySelectionRouter.post(
  '/:processId/papers/:paperId/decision',
  requireAuth,
  requireProcessProjectRole('REVIEWER'),
  requireReviewerAssignment('SCREENING'),
  bridgeProjectId,
  screeningController.submitDecision
);
studySelectionRouter.get(
  '/:processId/papers/:paperId/decisions',
  requireAuth,
  requireProcessProjectRole('MEMBER'),
  requireReviewerAssignment('SCREENING'),
  bridgeProjectId,
  screeningController.getDecisions
);
studySelectionRouter.post(
  '/:processId/papers/:paperId/resolve',
  requireAuth,
  requireProcessProjectRole('OWNER'),
  bridgeProjectId,
  screeningController.resolveConflict
);
if (env.ENABLE_COMPATIBILITY_ROUTES) {
  router.use('/study-selection', compatibilityTelemetry, studySelectionRouter);
}

if (env.ENABLE_COMPATIBILITY_ROUTES) {
  router.use('/selection-criteria', selectionCriteriaRoutes);
  router.use('/study-selection-checklist-templates', checklistTemplateActivationRoutes);
}

// Project top-level routes
router.use('/projects/:projectId/review-processes', reviewProcessLifecycleRoutes);
router.use('/projects', projectsRoutes);

// Project nested sub-resource routes
router.use('/projects/:projectId/protocol', protocolRoutes);
router.use('/projects/:projectId', checklistTemplateRoutes);
router.use('/projects/:projectId/papers', papersRoutes);
router.use('/projects/:projectId', paperPoolRoutes);
router.use('/projects/:projectId', duplicatePairsRouter);
router.use('/projects/:projectId/deduplication', deduplicationRoutes);
router.use('/projects/:projectId/screening', screeningRoutes);
router.use('/projects/:projectId/quality', qualityRoutes);
router.use('/projects/:projectId/extraction', extractionRoutes);
router.use('/projects/:projectId/review-assignments', reviewAssignmentsRoutes);
router.use('/projects/:projectId/synthesis', synthesisRoutes);
router.use('/projects/:projectId/prisma', prismaRoutes);
router.use('/projects/:projectId/ai', aiRoutes);
router.use('/projects/:projectId/ai-setup', aiSetupRoutes);
router.use('/projects/:projectId/search', searchRoutes);

export default router;
