import { Router } from 'express';
import authRoutes from './modules/auth/auth.routes.js';
import usersRoutes from './modules/users/users.routes.js';
import projectsRoutes from './modules/projects/projects.routes.js';
import protocolRoutes from './modules/protocol/protocol.routes.js';
import papersRoutes from './modules/papers/papers.routes.js';
import deduplicationRoutes from './modules/deduplication/deduplication.routes.js';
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
import paperImportRoutes, { worksRouter as paperWorksRoutes } from './modules/paper-import/paper-import.routes.js';
import paperPoolRoutes, { paperPoolTopLevelRoutes } from './modules/paper-pool/paper-pool.routes.js';
import { PaperFulltextController } from './modules/papers/paper-fulltext.controller.js';
import { ScreeningController } from './modules/screening/screening.controller.js';
import { upload } from './middleware/upload.middleware.js';
import { requireAuth } from './middleware/auth.middleware.js';

const paperFulltextController = new PaperFulltextController();
const screeningController = new ScreeningController();

const router = Router();

// Root health check
router.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Auth & User routes
router.use('/auth', authRoutes);
router.use('/users', usersRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/upload', uploadRoutes);
// Legacy paper import/search contract used by the current frontend.
router.use('/papers', paperImportRoutes);
router.use('/works', paperWorksRoutes);
router.use('/', paperPoolTopLevelRoutes);

// Fulltext upload endpoint (matches Frontend studySelectionService)
router.post('/paper-fulltext/upload', upload.single('File'), paperFulltextController.uploadPdf);
router.post('/paper-fulltext/upload-pdf', upload.single('file'), paperFulltextController.uploadPdf);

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
reviewProcessesRouter.get('/:id', (req, res) => {
  const projectId = req.params.id.replace(/^rp_/, '');
  const now = new Date().toISOString();
  res.status(200).json({
    isSuccess: true,
    data: {
      id: req.params.id,
      processId: req.params.id,
      projectId,
      name: 'Systematic Literature Review',
      processName: 'Systematic Literature Review',
      statusText: 'InProgress',
      status: 1,
      currentPhase: 1,
      currentPhaseText: 'Screening',
      progressPercent: 50,
      totalPapersImported: 0,
      totalIncludedPapers: 0,
      totalExcludedPapers: 0,
      startedAt: now,
      completedAt: null,
      notes: 'Primary review process running on Firebase backend.',
      createdAt: now,
      modifiedAt: now,
    },
    message: '',
    errors: null,
  });
});
router.use('/review-processes', reviewProcessesRouter);

// Study Selection bridge routes
const studySelectionRouter = Router();
const bridgeProjectId = (req: any, _res: any, next: any) => {
  if (req.params.processId) {
    req.params.projectId = req.params.processId.replace(/^rp_/, '');
  }
  next();
};
studySelectionRouter.post(
  '/:processId/papers/:paperId/decision',
  requireAuth,
  bridgeProjectId,
  screeningController.submitDecision
);
studySelectionRouter.get(
  '/:processId/papers/:paperId/decisions',
  requireAuth,
  bridgeProjectId,
  screeningController.getDecisions
);
studySelectionRouter.post(
  '/:processId/papers/:paperId/resolve',
  requireAuth,
  bridgeProjectId,
  screeningController.resolveConflict
);
router.use('/study-selection', studySelectionRouter);

// Project top-level routes
router.use('/projects', projectsRoutes);

// Project nested sub-resource routes
router.use('/projects/:projectId/protocol', protocolRoutes);
router.use('/projects/:projectId/papers', papersRoutes);
router.use('/projects/:projectId', paperPoolRoutes);
router.use('/projects/:projectId/deduplication', deduplicationRoutes);
router.use('/projects/:projectId/screening', screeningRoutes);
router.use('/projects/:projectId/quality', qualityRoutes);
router.use('/projects/:projectId/extraction', extractionRoutes);
router.use('/projects/:projectId/synthesis', synthesisRoutes);
router.use('/projects/:projectId/prisma', prismaRoutes);
router.use('/projects/:projectId/ai', aiRoutes);
router.use('/projects/:projectId/ai-setup', aiSetupRoutes);
router.use('/projects/:projectId/search', searchRoutes);

export default router;
