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
import reviewNeedsRoutes from './modules/projects/review-needs.routes.js';
import protocolRoutes from './modules/protocol/protocol.routes.js';
import papersRoutes from './modules/papers/papers.routes.js';
import deduplicationRoutes, { duplicatePairsRouter } from './modules/deduplication/deduplication.routes.js';
import screeningRoutes from './modules/screening/screening.routes.js';
import qualityRoutes from './modules/quality-assessment/quality.routes.js';
import qualityAgentRoutes from './modules/quality-assessment/quality-agent.routes.js';
import qualityProcessRoutes from './modules/quality-assessment/quality-process.routes.js';
import extractionRoutes from './modules/data-extraction/extraction.routes.js';
import synthesisRoutes from './modules/synthesis/synthesis.routes.js';
import slrArtifactsRoutes from './modules/slr-artifacts/slr-artifacts.routes.js';
import paperAiAnalysisRoutes from './modules/paper-ai-analysis/paper-ai-analysis.routes.js';
import { synthesisExecutionRoutes, synthesisStrategyRoutes } from './modules/synthesis/synthesis-process.routes.js';
import prismaRoutes from './modules/prisma/prisma.routes.js';
import aiRoutes from './modules/ai/ai.routes.js';
import aiSetupRoutes from './modules/ai-setup/ai-setup.routes.js';
import picocWizardRoutes from './modules/picoc-wizard/picoc-wizard.routes.js';
import searchRoutes from './modules/search/search.routes.js';
import notificationsRoutes from './modules/notifications/notifications.routes.js';
import uploadRoutes from './modules/upload/upload.routes.js';
import invitationsRoutes from './modules/invitations/invitations.routes.js';
import coreGovernanceRoutes from './modules/core-governance/core-governance.routes.js';
import paperImportRoutes, { worksRouter as paperWorksRoutes } from './modules/paper-import/paper-import.routes.js';
import publicPaperImportRoutes from './modules/paper-import/public-paper-import.routes.js';
import publicPaperAnalysisRoutes from './modules/paper-analysis/public-paper-analysis.routes.js';
import publicRepositoryRoutes from './modules/repository-api/repository-api.routes.js';
import sharedRepositoryRoutes from './modules/shared-repository/shared-repository.routes.js';
import repositoryApiAdminRoutes from './modules/repository-api/repository-api.admin.routes.js';
import repositoryApiMeRoutes from './modules/repository-api/repository-api.me.routes.js';
import adminPaperAssetsRoutes from './modules/admin-paper-assets/admin-paper-assets.routes.js';
import { issueReportAdminRouter, issueReportUserRouter } from './modules/issue-reports/issue-reports.routes.js';
import paperDiscoveryRoutes from './modules/papers/paper-discovery.routes.js';
import candidatePapersRoutes, { paperCandidateRouter } from './modules/papers/candidate-papers.routes.js';
import paperPoolRoutes, { paperPoolTopLevelRoutes } from './modules/paper-pool/paper-pool.routes.js';
import phaseCompatibilityRoutes from './modules/compatibility/phase-compatibility.routes.js';
import picocWizardStateRoutes from './modules/picoc-wizard/picoc-wizard-state.routes.js';
import picocSuggestionRoutes from './modules/picoc-wizard/picoc-suggestion.routes.js';
import picocAnalyticsRoutes from './modules/picoc-wizard/picoc-analytics.js';
import { PaperFulltextController } from './modules/papers/paper-fulltext.controller.js';
import { PapersController } from './modules/papers/papers.controller.js';
import { upload } from './middleware/upload.middleware.js';
import { requireAuth } from './middleware/auth.middleware.js';
import { requireProjectRole } from './middleware/role.middleware.js';
import { validate } from './middleware/validation.middleware.js';
import { AuthenticatedRequest } from './shared/types/common.types.js';
import { assignPapersSchema } from './modules/papers/papers.schemas.js';
import { ReviewProcessesController } from './modules/review-processes/review-processes.controller.js';
import studySelectionRoutes from './modules/study-selection/study-selection.routes.js';
import selectionCriteriaRoutes from './modules/study-selection/selection-criteria.routes.js';
import checklistTemplateRoutes, { activationRouter as checklistTemplateActivationRoutes } from './modules/study-selection/checklist-template.routes.js';
import {
  addPapersFromFilterSettingSchema,
  addSelectedPapersSchema,
} from './modules/review-processes/review-processes.schemas.js';

import { adminAgentRoutes, externalAgentRoutes, projectAgentRoutes, reviewerAgentRoutes } from './modules/agent-access/agent-access.routes.js';
import agentExtractionRoutes from './modules/data-extraction/agent-extraction.routes.js';

const paperFulltextController = new PaperFulltextController();
const papersController = new PapersController();
const reviewProcessesController = new ReviewProcessesController();
const masterSourcesController = new MasterSourcesController();

const requireLeaderForFulltext = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) => {
  req.params.projectId = String(req.body?.ProjectId || req.body?.projectId || req.query?.projectId || '');
  return requireProjectRole('OWNER')(req, res, next);
};

const router = Router();
router.use('/public/papers', publicPaperImportRoutes);
router.use('/public/v1/repository', publicRepositoryRoutes);
router.use('/repository', sharedRepositoryRoutes);
router.use('/public', publicPaperAnalysisRoutes);
router.use('/admin/agents', adminAgentRoutes);
router.use('/admin/repository-api-clients', repositoryApiAdminRoutes);
router.use('/me/repository-api-keys', repositoryApiMeRoutes);
router.use('/admin/paper-assets', adminPaperAssetsRoutes);
router.use('/admin/issue-reports', issueReportAdminRouter);
router.use('/agent/v1', externalAgentRoutes);
router.use('/agent/v1/extraction', agentExtractionRoutes);
router.use('/agent/v1/quality', qualityAgentRoutes);
router.use('/projects/:projectId/agents', projectAgentRoutes);
router.use('/projects/:projectId/ai-review', reviewerAgentRoutes);

// Root health check
router.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Auth & User routes
router.use('/auth', authRoutes);
router.use('/auditlog', auditRoutes);
router.use('/audit-logs', auditRoutes);
router.use('/admin/master-sources', masterSourcesRoutes);
router.get('/master-sources/available', requireAuth, masterSourcesController.getAvailable);
router.use('/exclusion-reason-libraries', exclusionReasonsRoutes);
router.use('/checklist', checklistTemplatesRoutes);
router.use('/checklist-templates', checklistTemplatesRoutes);
router.use('/reviews', reviewChecklistsRoutes);
router.use('/users', usersRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/issue-reports', issueReportUserRouter);
router.use('/upload', uploadRoutes);
router.use('/invitations', invitationsRoutes);
router.use('/quality-assessment', qualityProcessRoutes);
router.use('/synthesis-execution', synthesisExecutionRoutes);
router.use('/synthesis', synthesisStrategyRoutes);
router.use(phaseCompatibilityRoutes);
// Legacy paper import/search contract used by the current frontend.
router.post('/papers/assign', requireAuth, validate(assignPapersSchema), papersController.assign);
router.use('/papers', paperCandidateRouter);
router.use('/candidate-papers', candidatePapersRoutes);
router.use('/papers', paperImportRoutes);
router.use('/papers', paperDiscoveryRoutes);
router.get('/papers/:paperId', requireAuth, papersController.getByIdGlobal);
router.delete('/papers/:paperId', requireAuth, papersController.deleteGlobal);
router.use('/works', paperWorksRoutes);
router.use('/', paperPoolTopLevelRoutes);

// Fulltext upload endpoint (matches Frontend studySelectionService)
router.post('/paper-fulltext/upload', requireAuth, upload.single('File'), requireLeaderForFulltext, paperFulltextController.uploadPdf);
router.post('/paper-fulltext/upload-pdf', requireAuth, upload.single('file'), requireLeaderForFulltext, paperFulltextController.uploadPdf);
router.post('/paper-fulltext/upload-signature', requireAuth, requireLeaderForFulltext, paperFulltextController.getUploadSignature);
router.post('/paper-fulltext/finalize-upload', requireAuth, requireLeaderForFulltext, paperFulltextController.finalizeUpload);
router.post('/paper-fulltext/:paperId/extract-metadata', requireAuth, requireLeaderForFulltext, paperFulltextController.extractMetadata);

// Core Govern routes
router.use('/core-govern', coreGovernanceRoutes);
router.use('/research-questions', coreGovernanceRoutes);

// Review Processes routes (Model 1.1: 1 Project = 1 Review Process)
const reviewProcessesRouter = Router();
reviewProcessesRouter.use(requireAuth);
reviewProcessesRouter.post(
  '/:id/papers',
  validate(addSelectedPapersSchema),
  reviewProcessesController.addSelectedPapers,
);
reviewProcessesRouter.post(
  '/:id/papers/add-from-filter-setting',
  validate(addPapersFromFilterSettingSchema),
  reviewProcessesController.addPapersFromFilterSetting,
);
reviewProcessesRouter.post('/:id/reopen-phase/:phase', reviewProcessesController.reopenPhase);
reviewProcessesRouter.post('/:id/start', reviewProcessesController.start);
reviewProcessesRouter.post('/:id/complete', reviewProcessesController.complete);
reviewProcessesRouter.get('/:id', reviewProcessesController.getOverview);
router.use('/review-processes', reviewProcessesRouter);

// Study Selection compatibility routes used by the current frontend.
router.use('/study-selection', studySelectionRoutes);


router.use('/selection-criteria', selectionCriteriaRoutes);
router.use('/study-selection-checklist-templates', checklistTemplateActivationRoutes);

// Project top-level routes
router.use('/projects', projectsRoutes);

// Project nested sub-resource routes
router.use('/projects/:projectId/protocol', protocolRoutes);
router.use('/projects/:projectId', checklistTemplateRoutes);
router.use('/projects/:projectId/papers', papersRoutes);
router.use('/project/:projectId/papers', papersRoutes);
router.use('/projects/:projectId', paperPoolRoutes);
router.use('/projects/:projectId', duplicatePairsRouter);
router.use('/projects/:projectId/deduplication', deduplicationRoutes);
router.use('/projects/:projectId/screening', screeningRoutes);
router.use('/projects/:projectId/quality', qualityRoutes);
router.use('/projects/:projectId/extraction', extractionRoutes);
router.use('/projects/:projectId/synthesis/artifacts', slrArtifactsRoutes);
router.use('/projects/:projectId/paper-ai-analysis', paperAiAnalysisRoutes);
router.use('/projects/:projectId/synthesis', synthesisRoutes);
router.use('/projects/:projectId/prisma', prismaRoutes);
router.use('/projects/:projectId/ai', aiRoutes);
router.use('/projects/:projectId/ai-setup', aiSetupRoutes);
router.use('/projects/:projectId/picoc-wizard', picocWizardRoutes);
router.use('/projects/:projectId/search', searchRoutes);

// PICOC Wizard draft state (T-01/T-12/T-13).
router.use('/projects/:projectId/picoc-wizard', picocWizardStateRoutes);
router.use('/projects/:projectId/picoc-wizard', picocSuggestionRoutes);
router.use('/projects/:projectId/picoc-wizard', picocAnalyticsRoutes);

export default router;
