import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';

export const stripPhaseProcessPrefix = (processId: string): string =>
  processId.replace(/^(?:qa_|de_|sy_|rp_|sp_)/, '');

const success = <T>(data: T) => ({
  isSuccess: true,
  success: true,
  data,
  message: '',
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

// The current frontend still uses process-centric endpoints while the backend
// canonical modules are project-scoped. Keep these read contracts available
// until the frontend finishes migrating to the project-scoped API.
router.get('/quality-assessment/:processId', (req, res) => {
  const projectId = stripPhaseProcessPrefix(req.params.processId);

  res.status(200).json(success({
    id: req.params.processId,
    reviewProcessId: `rp_${projectId}`,
    status: 0,
    statusText: 'NotStarted',
    isHaveCriteria: false,
  }));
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
