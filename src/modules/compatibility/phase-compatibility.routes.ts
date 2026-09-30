import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';

export const stripPhaseProcessPrefix = (processId: string): string =>
  processId.replace(/^(?:qa_|de_|sy_|rp_|sp_)/, '');

const success = <T>(data: T, message = '') => ({
  isSuccess: true,
  success: true,
  data,
  message,
  errors: null,
});

const emptyPagination = (pageNumber: number, pageSize: number) => ({
  items: [],
  pageNumber,
  pageSize,
  totalCount: 0,
  totalPages: 1,
});

const getPagination = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const router = Router();
router.use(requireAuth);

import { db } from '../../config/firebase.js';

// The current frontend still uses process-centric endpoints while the backend
// canonical modules are project-scoped. Keep these read & lifecycle contracts available
// until the frontend finishes migrating to the project-scoped API.
router.get('/quality-assessment/:processId', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const projectDoc = await db.collection('projects').doc(projectId).get();
    const qaMeta = ((projectDoc.data() as any)?.qualityAssessment || {}) as {
      status?: number;
      statusText?: string;
    };
    const status = typeof qaMeta.status === 'number' ? qaMeta.status : 0;
    const statusText = qaMeta.statusText || (status === 2 ? 'Completed' : status === 1 ? 'InProgress' : 'NotStarted');

    res.status(200).json(success({
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status,
      statusText,
      isHaveCriteria: true,
    }));
  } catch (error) {
    next(error);
  }
});

router.post('/quality-assessment/:processId/start', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      qualityAssessment: {
        status: 1,
        statusText: 'InProgress',
        startedAt: now,
        updatedAt: now,
      },
    }, { merge: true });

    res.status(200).json(success({
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status: 1,
      statusText: 'InProgress',
      isHaveCriteria: true,
    }, 'Quality assessment started successfully'));
  } catch (error) {
    next(error);
  }
});

router.post('/quality-assessment/:processId/complete', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      qualityAssessment: {
        status: 2,
        statusText: 'Completed',
        completedAt: now,
        updatedAt: now,
      },
    }, { merge: true });

    res.status(200).json(success({
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status: 2,
      statusText: 'Completed',
      isHaveCriteria: true,
    }, 'Quality assessment completed successfully'));
  } catch (error) {
    next(error);
  }
});

router.get('/data-extraction-processes/:processId', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const projectDoc = await db.collection('projects').doc(projectId).get();
    const deMeta = ((projectDoc.data() as any)?.dataExtraction || {}) as {
      status?: number;
      statusText?: string;
    };
    const status = typeof deMeta.status === 'number' ? deMeta.status : 0;
    const statusText = deMeta.statusText || (status === 2 ? 'Completed' : status === 1 ? 'InProgress' : 'NotStarted');

    res.status(200).json(success({
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status,
      statusText,
    }));
  } catch (error) {
    next(error);
  }
});

router.post('/data-extraction-processes/:processId/start', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      dataExtraction: {
        status: 1,
        statusText: 'InProgress',
        startedAt: now,
        updatedAt: now,
      },
    }, { merge: true });

    res.status(200).json(success({
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status: 1,
      statusText: 'InProgress',
    }, 'Data extraction started successfully'));
  } catch (error) {
    next(error);
  }
});

router.post('/data-extraction-processes/:processId/complete', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      dataExtraction: {
        status: 2,
        statusText: 'Completed',
        completedAt: now,
        updatedAt: now,
      },
    }, { merge: true });

    res.status(200).json(success({
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status: 2,
      statusText: 'Completed',
    }, 'Data extraction completed successfully'));
  } catch (error) {
    next(error);
  }
});

router.post('/identification-processes/:processId/start', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    await db.collection('projects').doc(projectId).set({
      identification: { status: 1, statusText: 'InProgress' },
    }, { merge: true });
    res.status(200).json(success({ id: req.params.processId, status: 1, statusText: 'InProgress' }));
  } catch (error) {
    next(error);
  }
});

router.post('/identification-processes/:processId/complete', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    await db.collection('projects').doc(projectId).set({
      identification: { status: 2, statusText: 'Completed' },
    }, { merge: true });
    res.status(200).json(success({ id: req.params.processId, status: 2, statusText: 'Completed' }));
  } catch (error) {
    next(error);
  }
});

router.post('/identification-processes/:processId/reopen', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    await db.collection('projects').doc(projectId).set({
      identification: { status: 1, statusText: 'InProgress' },
    }, { merge: true });
    res.status(200).json(success({ id: req.params.processId, status: 1, statusText: 'InProgress' }));
  } catch (error) {
    next(error);
  }
});

router.post('/synthesis-execution/:processId/start', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      synthesis: { status: 1, statusText: 'InProgress', startedAt: now, updatedAt: now },
    }, { merge: true });
    res.status(200).json(success({ id: req.params.processId, status: 'InProgress' }));
  } catch (error) {
    next(error);
  }
});

router.post('/synthesis-execution/:processId/complete', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      synthesis: { status: 2, statusText: 'Completed', completedAt: now, updatedAt: now },
    }, { merge: true });
    res.status(200).json(success(null, 'Synthesis completed successfully'));
  } catch (error) {
    next(error);
  }
});

router.post('/review-processes/:processId/start', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    res.status(200).json(success({ id: req.params.processId, status: 1, statusText: 'InProgress' }));
  } catch (error) {
    next(error);
  }
});

router.post('/review-processes/:processId/complete', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    res.status(200).json(success({ id: req.params.processId, status: 2, statusText: 'Completed' }));
  } catch (error) {
    next(error);
  }
});

router.get('/quality-assessment/:processId/leader', (req, res) => {
  const pageNumber = getPagination(req.query.pageNumber, 1);
  const pageSize = getPagination(req.query.pageSize, 20);

  res.status(200).json(success({
    papers: emptyPagination(pageNumber, pageSize),
    reviewerProgresses: [],
    completionPercentage: 0,
    totalPapers: 0,
    completedPapers: 0,
    inProgressPapers: 0,
    notStartedPapers: 0,
  }));
});

router.get('/quality-assessment/:processId/assignments/my', (req, res) => {
  const pageNumber = getPagination(req.query.pageNumber, 1);
  const pageSize = getPagination(req.query.pageSize, 20);

  res.status(200).json(success({
    papers: emptyPagination(pageNumber, pageSize),
    completionPercentage: 0,
    totalPapers: 0,
    completedPapers: 0,
    inProgressPapers: 0,
    notStartedPapers: 0,
  }));
});

router.get('/quality-assessment/:processId/strategies', (_req, res) => {
  res.status(200).json(success([]));
});

router.get('/data-extraction-processes/:processId/dashboard', (req, res) => {
  const pageNumber = getPagination(req.query.pageNumber, 1);
  const pageSize = getPagination(req.query.pageSize, 10);

  res.status(200).json(success({
    summary: {
      totalIncluded: 0,
      inProgress: 0,
      awaitingConsensus: 0,
      completed: 0,
    },
    tasks: emptyPagination(pageNumber, pageSize),
  }));
});

router.get('/data-extraction-processes/:processId/workload-summary', (_req, res) => {
  res.status(200).json(success({
    overallProgressPercentage: 0,
    reviewerWorkloads: [],
  }));
});

router.get('/synthesis/process/:processId/synthesis-strategies', (_req, res) => {
  res.status(200).json(success([]));
});

router.get('/synthesis-execution/:processId/workspace', (req, res) => {
  const projectId = stripPhaseProcessPrefix(req.params.processId);

  res.status(200).json(success({
    process: {
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status: 'NotStarted',
      startedAt: null,
      completedAt: null,
    },
    totalExtractedPapers: 0,
    themes: [],
    findings: [],
  }));
});

router.get('/synthesis-execution/:processId/extracted-data', (_req, res) => {
  res.status(200).json(success([]));
});

export default router;
