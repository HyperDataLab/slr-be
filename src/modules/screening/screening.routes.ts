import { Router } from 'express';
import { ScreeningController } from './screening.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { requireReviewerAssignment } from '../../middleware/reviewer-access.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { submitDecisionSchema, resolveConflictSchema } from './screening.schemas.js';
import { StudySelectionController } from '../study-selection/study-selection.controller.js';

const router = Router({ mergeParams: true });
const controller = new ScreeningController();
const studySelectionController = new StudySelectionController();

const bridgeProcessId = (req: any, _res: any, next: any) => {
  req.params.processId = `rp_${req.params.projectId}`;
  next();
};

router.use(requireAuth);

// Canonical screening queue/read APIs reuse the role-aware selection projection.
router.get('/papers', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getPapers);
router.get('/statistics', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getStatistics);
router.get('/conflicts', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getConflicts);
router.get(
  '/papers/:paperId',
  requireProjectRole('MEMBER'),
  requireReviewerAssignment('SCREENING'),
  bridgeProcessId,
  studySelectionController.getPaper,
);

router.post(
  '/papers/:paperId/decisions',
  requireProjectRole('REVIEWER'),
  requireReviewerAssignment('SCREENING'),
  validate(submitDecisionSchema),
  controller.submitDecision,
);
router.get(
  '/papers/:paperId/decisions',
  requireProjectRole('MEMBER'),
  requireReviewerAssignment('SCREENING'),
  controller.getDecisions,
);
router.post(
  '/papers/:paperId/resolve',
  requireProjectRole('OWNER'),
  validate(resolveConflictSchema),
  controller.resolveConflict,
);

router.post(
  '/:paperId/decisions',
  requireProjectRole('REVIEWER'),
  requireReviewerAssignment('SCREENING'),
  validate(submitDecisionSchema),
  controller.submitDecision
);

router.get(
  '/:paperId/decisions',
  requireProjectRole('MEMBER'),
  requireReviewerAssignment('SCREENING'),
  controller.getDecisions
);

router.post(
  '/:paperId/resolve',
  requireProjectRole('OWNER'),
  validate(resolveConflictSchema),
  controller.resolveConflict
);

export default router;

