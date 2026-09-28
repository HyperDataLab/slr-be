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
import searchRoutes from './modules/search/search.routes.js';
import notificationsRoutes from './modules/notifications/notifications.routes.js';
import uploadRoutes from './modules/upload/upload.routes.js';
import { PaperFulltextController } from './modules/papers/paper-fulltext.controller.js';
import { upload } from './middleware/upload.middleware.js';

const paperFulltextController = new PaperFulltextController();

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

// Fulltext upload endpoint (matches Frontend studySelectionService)
router.post('/paper-fulltext/upload', upload.single('File'), paperFulltextController.uploadPdf);
router.post('/paper-fulltext/upload-pdf', upload.single('file'), paperFulltextController.uploadPdf);

// Project top-level routes
router.use('/projects', projectsRoutes);

// Project nested sub-resource routes
router.use('/projects/:projectId/protocol', protocolRoutes);
router.use('/projects/:projectId/papers', papersRoutes);
router.use('/projects/:projectId/deduplication', deduplicationRoutes);
router.use('/projects/:projectId/screening', screeningRoutes);
router.use('/projects/:projectId/quality', qualityRoutes);
router.use('/projects/:projectId/extraction', extractionRoutes);
router.use('/projects/:projectId/synthesis', synthesisRoutes);
router.use('/projects/:projectId/prisma', prismaRoutes);
router.use('/projects/:projectId/ai', aiRoutes);
router.use('/projects/:projectId/search', searchRoutes);

export default router;
