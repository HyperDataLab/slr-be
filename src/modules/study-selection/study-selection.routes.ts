import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProcessProjectRole } from '../../middleware/role.middleware.js';
import { requireReviewerAssignment } from '../../middleware/reviewer-access.middleware.js';
import { StudySelectionController } from './study-selection.controller.js';

const router = Router();
const controller = new StudySelectionController();

router.use(requireAuth);

router.post('/:processId/start', requireProcessProjectRole('OWNER'), controller.start);
router.post('/:processId/complete', requireProcessProjectRole('OWNER'), controller.complete);
router.get('/:processId/phase-status', controller.getPhaseStatus);
router.get('/:processId/eligible-papers', controller.getEligiblePapers);
router.get('/:processId/statistics', controller.getStatistics);
router.get('/:processId/conflicts', controller.getConflicts);
router.get('/:processId/conflicts-by-phase', controller.getConflictsByPhase);
router.get('/:processId/exclusion-reasons', controller.getExclusionReasons);
router.post('/:processId/papers/:paperId/decision', requireProcessProjectRole('REVIEWER'), requireReviewerAssignment('SCREENING'), controller.submitDecision);
router.get('/:processId/papers/:paperId/decisions', requireProcessProjectRole('MEMBER'), requireReviewerAssignment('SCREENING'), controller.getPaperDecisions);
router.post('/:processId/papers/:paperId/resolve', requireProcessProjectRole('OWNER'), controller.resolveConflict);
router.get('/:processId/papers/conflict-status', controller.getConflictStatus);
router.get('/:processId/papers/:paperId/reviewer-decisions', requireProcessProjectRole('MEMBER'), requireReviewerAssignment('SCREENING'), controller.getReviewerDecisions);
router.get('/:processId/papers/:paperId/ai-result', controller.getAiResult);
router.get('/:processId/title-abstract/papers', controller.getAssignmentPapers);
router.get('/:processId/full-text/papers', controller.getAssignmentPapers);
router.get('/:processId/assigned-papers', controller.getPapers);
router.get('/:processId/papers', controller.getPapers);
router.get('/:processId/papers/:paperId/status', controller.getPaperStatus);
router.get('/:processId/papers/:paperId/conflict-detail', controller.getConflictDetail);
router.get('/:processId/papers/:paperId', controller.getPaper);
router.get('/:processId', controller.getById);

export default router;
