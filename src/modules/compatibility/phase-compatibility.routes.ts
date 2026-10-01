import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole, type RequiredProjectRole } from '../../middleware/role.middleware.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { db } from '../../config/firebase.js';
import { ReviewProcessLifecycleService } from '../review-processes/review-process-lifecycle.service.js';
import { QualityService } from '../quality-assessment/quality.service.js';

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

const requireLegacyProjectRole = (role: RequiredProjectRole) => (req: AuthenticatedRequest, res: any, next: any) => {
  req.params.projectId = stripPhaseProcessPrefix(req.params.processId || '');
  return requireProjectRole(role)(req, res, next);
};

const requireLegacyMember = requireLegacyProjectRole('MEMBER');
const requireLegacyOwner = requireLegacyProjectRole('OWNER');
const lifecycleService = new ReviewProcessLifecycleService();
const qualityService = new QualityService();

// The current frontend still uses process-centric endpoints while the backend
// canonical modules are project-scoped. Keep these read & lifecycle contracts available
// until the frontend finishes migrating to the project-scoped API.
router.get('/quality-assessment/:processId', requireLegacyMember, async (req, res, next) => {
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

router.post('/quality-assessment/:processId/start', requireLegacyOwner, async (req, res, next) => {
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

router.post('/quality-assessment/:processId/complete', requireLegacyOwner, async (req, res, next) => {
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



router.post('/identification-processes/:processId/start', requireLegacyOwner, async (req, res, next) => {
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

router.post('/identification-processes/:processId/complete', requireLegacyOwner, async (req, res, next) => {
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

router.post('/identification-processes/:processId/reopen', requireLegacyOwner, async (req, res, next) => {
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

router.post('/synthesis-execution/:processId/start', requireLegacyOwner, async (req, res, next) => {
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

router.post('/synthesis-execution/:processId/complete', requireLegacyOwner, async (req, res, next) => {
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

router.post('/review-processes/:processId/start', requireLegacyOwner, async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const lifecycle = await lifecycleService.transition(projectId, (req as any).user.uid, 'start');
    res.status(200).json(success({
      id: req.params.processId,
      status: lifecycle.status === 'ACTIVE' ? 1 : lifecycle.status,
      statusText: lifecycle.status,
    }));
  } catch (error) {
    next(error);
  }
});

router.post('/review-processes/:processId/complete', requireLegacyOwner, async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const lifecycle = await lifecycleService.transition(projectId, (req as any).user.uid, 'complete');
    res.status(200).json(success({
      id: req.params.processId,
      status: lifecycle.status === 'COMPLETED' ? 2 : lifecycle.status,
      statusText: lifecycle.status,
    }));
  } catch (error) {
    next(error);
  }
});

router.get('/quality-assessment/:processId/leader', requireLegacyMember, async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const items = await qualityService.listAssignedPapers(projectId, (req as any).user.uid, (req as any).projectContext?.role);
    const progress = await qualityService.getProgress(projectId);
    const pageNumber = getPagination(req.query.pageNumber, 1);
    const pageSize = getPagination(req.query.pageSize, 20);
    const start = (pageNumber - 1) * pageSize;
    const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
    const papers = items.slice(start, start + pageSize);
    res.status(200).json(success({
      papers: { items: papers, pageNumber, pageSize, totalCount: items.length, totalPages },
      reviewerProgresses: [],
      completionPercentage: progress.completionPercentage,
      totalPapers: items.length,
      completedPapers: progress.resolvedPapers,
      inProgressPapers: Math.max(items.length - progress.resolvedPapers, 0),
      notStartedPapers: Math.max(items.length - progress.submittedPapers, 0),
    }));
  } catch (error) {
    next(error);
  }
});

router.get('/quality-assessment/:processId/assignments/my', requireLegacyMember, async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const items = await qualityService.listAssignedPapers(projectId, (req as any).user.uid, (req as any).projectContext?.role);
    const progress = await qualityService.getProgress(projectId);
    const pageNumber = getPagination(req.query.pageNumber, 1);
    const pageSize = getPagination(req.query.pageSize, 20);
    const start = (pageNumber - 1) * pageSize;
    const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
    res.status(200).json(success({
      papers: { items: items.slice(start, start + pageSize), pageNumber, pageSize, totalCount: items.length, totalPages },
      completionPercentage: progress.completionPercentage,
      totalPapers: items.length,
      completedPapers: progress.resolvedPapers,
      inProgressPapers: Math.max(items.length - progress.resolvedPapers, 0),
      notStartedPapers: Math.max(items.length - progress.submittedPapers, 0),
    }));
  } catch (error) {
    next(error);
  }
});

router.get('/quality-assessment/:processId/strategies', requireLegacyMember, (_req, res) => {
  res.status(200).json(success([]));
});



router.get('/synthesis/process/:processId/synthesis-strategies', requireLegacyMember, (_req, res) => {
  res.status(200).json(success([]));
});

router.get('/synthesis-execution/:processId/workspace', requireLegacyMember, (req, res) => {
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

router.get('/synthesis-execution/:processId/extracted-data', requireLegacyMember, (_req, res) => {
  res.status(200).json(success([]));
});

export default router;
