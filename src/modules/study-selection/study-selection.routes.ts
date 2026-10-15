import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { resolveProjectId } from '../../middleware/project-resolver.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import type { ScreeningStage } from '../screening/screening.types.js';
import { StudySelectionController } from './study-selection.controller.js';
import { getProjectIdFromStudySelectionId } from './study-selection.service.js';

const router = Router();
const controller = new StudySelectionController();

// These routes name the project by its process id.
const fromProcess = resolveProjectId((req) => getProjectIdFromStudySelectionId(req.params.processId));

const guard = (role: Parameters<typeof requireProjectRole>[0]): RequestHandler[] =>
  [fromProcess as RequestHandler, requireProjectRole(role) as RequestHandler];

const assignmentPapers = (stage: ScreeningStage): RequestHandler => (req, res, next) =>
  controller.getAssignmentPapers(req as AuthenticatedRequest, res, next, stage);

router.use(requireAuth);

// The leader runs the phase and settles disagreements.
const owner = guard('OWNER');
// Reviewers vote and consult AI on the papers assigned to them (the owner may too).
const reviewer = guard('REVIEWER');
// Any member reads; what a reviewer reads is filtered so they never see another reviewer's vote.
const member = guard('MEMBER');

router.post('/:processId/start', owner, controller.start);
router.post('/:processId/complete', owner, controller.complete);
router.get('/:processId/eligible-papers', member, controller.getEligiblePapers);
router.get('/:processId/included-papers', member, controller.getIncludedPapers);
router.get('/:processId/statistics', member, controller.getStatistics);
router.get('/:processId/conflicts', owner, controller.getConflicts);
router.get('/:processId/conflicts-by-phase', owner, controller.getConflictsByPhase);
router.get('/:processId/exclusion-reasons', member, controller.getExclusionReasons);
router.post('/:processId/exclusion-reasons', owner, controller.addExclusionReasons);
router.post('/:processId/papers/:paperId/decision', reviewer, controller.submitDecision);
router.get('/:processId/papers/:paperId/decisions', member, controller.getPaperDecisions);
router.post('/:processId/papers/:paperId/resolve', owner, controller.resolveConflict);
router.get('/:processId/papers/conflict-status', member, controller.getConflictStatus);
router.get('/:processId/papers/:paperId/reviewer-decisions', member, controller.getReviewerDecisions);
router.get('/:processId/papers/:paperId/ai-result', member, controller.getAiResult);
router.post('/:processId/papers/:paperId/ai-evaluate', reviewer, controller.evaluateAi);
router.post('/:processId/papers/:paperId/full-text/ai-evaluate', reviewer, controller.evaluateFullTextAi);
router.get('/:processId/title-abstract/papers', member, assignmentPapers('TITLE_ABSTRACT'));
router.get('/:processId/full-text/papers', member, assignmentPapers('FULL_TEXT'));
router.get('/:processId/assigned-papers', member, controller.getPapers);
router.get('/:processId/papers', member, controller.getPapers);
router.get('/:processId/papers/:paperId/status', member, controller.getPaperStatus);
router.get('/:processId/papers/:paperId/conflict-detail', owner, controller.getConflictDetail);
router.get('/:processId/papers/:paperId', member, controller.getPaper);
router.get('/:processId', member, controller.getById);

export default router;
