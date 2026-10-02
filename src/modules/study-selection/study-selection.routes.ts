import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { StudySelectionController } from './study-selection.controller.js';

const router = Router();
const controller = new StudySelectionController();

router.use(requireAuth);

router.post('/:processId/start', controller.start);
router.post('/:processId/complete', controller.complete);
router.get('/:processId/phase-status', controller.getPhaseStatus);
router.get('/:processId/eligible-papers', controller.getEligiblePapers);
router.get('/:processId/included-papers', controller.getIncludedPapers);
router.get('/:processId/statistics', controller.getStatistics);
router.get('/:processId/conflicts', controller.getConflicts);
router.get('/:processId/conflicts-by-phase', controller.getConflictsByPhase);
router.get('/:processId/exclusion-reasons', controller.getExclusionReasons);
router.post('/:processId/exclusion-reasons', controller.addExclusionReasons);
router.post('/:processId/papers/:paperId/decision', controller.submitDecision);
router.get('/:processId/papers/:paperId/decisions', controller.getPaperDecisions);
router.post('/:processId/papers/:paperId/resolve', controller.resolveConflict);
router.get('/:processId/papers/conflict-status', controller.getConflictStatus);
router.get('/:processId/papers/:paperId/reviewer-decisions', controller.getReviewerDecisions);
router.get('/:processId/papers/:paperId/ai-result', controller.getAiResult);
router.post('/:processId/papers/:paperId/ai-evaluate', controller.evaluateAi);
router.post('/:processId/papers/:paperId/full-text/ai-evaluate', controller.evaluateFullTextAi);
router.get('/:processId/title-abstract/papers', (req, res, next) =>
  controller.getAssignmentPapers(req, res, next, 'TITLE_ABSTRACT'));
router.get('/:processId/full-text/papers', (req, res, next) =>
  controller.getAssignmentPapers(req, res, next, 'FULL_TEXT'));
router.get('/:processId/assigned-papers', controller.getPapers);
router.get('/:processId/papers', controller.getPapers);
router.get('/:processId/papers/:paperId/status', controller.getPaperStatus);
router.get('/:processId/papers/:paperId/conflict-detail', controller.getConflictDetail);
router.get('/:processId/papers/:paperId', controller.getPaper);
router.get('/:processId', controller.getById);

export default router;
