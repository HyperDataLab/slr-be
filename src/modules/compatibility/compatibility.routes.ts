import { Router, Request, Response } from 'express';

const router = Router();

// 1. Hubs / SignalR Mock Negotiate
router.post('/hubs/notification/negotiate', (_req: Request, res: Response) => {
  res.status(200).json({
    negotiateVersion: 1,
    connectionId: 'mock-signalr-connection-id',
    availableTransports: [],
  });
});

// 2. Notifications unread count
router.get('/api/notifications/unread-count', (_req: Request, res: Response) => {
  res.status(200).json({
    isSuccess: true,
    data: 0,
    message: '',
    errors: null,
  });
});

// 3. Project Membership
router.get('/api/projects/:projectId/my-membership', (_req: Request, res: Response) => {
  res.status(200).json({
    isSuccess: true,
    data: {
      role: 1, // 1: Owner, 2: Admin, 3: Reviewer
      roleText: 'Owner',
    },
    message: '',
    errors: null,
  });
});

// 4. Review Processes by Project
router.get('/api/projects/:projectId/review-processes', (req: Request, res: Response) => {
  const { projectId } = req.params;
  const now = new Date().toISOString();

  res.status(200).json({
    isSuccess: true,
    data: [
      {
        id: `rp_${projectId}`,
        processId: `rp_${projectId}`,
        name: 'Systematic Literature Review 2026',
        processName: 'Systematic Literature Review 2026',
        statusText: 'InProgress',
        status: 1,
        currentPhase: 1, // Screening phase
        currentPhaseText: 'Screening',
        progressPercent: 50,
        totalPapersImported: 4,
        totalIncludedPapers: 1,
        totalExcludedPapers: 1,
        startedAt: now,
        completedAt: null,
        notes: 'Primary review process running on Firebase backend.',
        createdAt: now,
        modifiedAt: now,
      },
    ],
    message: '',
    errors: null,
  });
});

// 5. Core Govern (Review Needs & Commissioning Documents)
router.get('/api/core-govern/review-needs/project/:projectId', (_req: Request, res: Response) => {
  res.status(200).json({
    isSuccess: true,
    data: [
      {
        id: 'need_1',
        title: 'Academic research gap identification',
        description: 'Synthesize recent advancements and open questions in the literature.',
        status: 1,
      },
    ],
    message: '',
    errors: null,
  });
});

router.get('/api/core-govern/commissioning-documents/project/:projectId', (_req: Request, res: Response) => {
  res.status(200).json({
    isSuccess: true,
    data: [],
    message: '',
    errors: null,
  });
});

// 6. AI Setup Details
router.get('/api/projects/:projectId/ai-setup/setup-details', (_req: Request, res: Response) => {
  res.status(200).json({
    isSuccess: true,
    data: {
      isConfigured: true,
      provider: 'Gemini',
      model: 'gemini-1.5-flash',
      activeFeatures: ['ScreeningAssistance', 'DataExtraction', 'SummarySynthesis'],
    },
    message: '',
    errors: null,
  });
});

import { PaperFulltextController } from '../papers/paper-fulltext.controller.js';
import { upload } from '../../middleware/upload.middleware.js';

const paperFulltextController = new PaperFulltextController();

// 7. Direct Paper FullText Upload (with and without /api prefix)
router.post('/paper-fulltext/upload', upload.single('File'), paperFulltextController.uploadPdf);
router.post('/api/paper-fulltext/upload', upload.single('File'), paperFulltextController.uploadPdf);

export default router;
