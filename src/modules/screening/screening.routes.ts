import { Router } from 'express';
import { ScreeningController } from './screening.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { requireReviewerAssignment } from '../../middleware/reviewer-access.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { submitDecisionSchema, resolveConflictSchema } from './screening.schemas.js';
import { StudySelectionController } from '../study-selection/study-selection.controller.js';
import { ScreeningChecklistController } from './screening-checklist.controller.js';
import { ScreeningCriteriaController } from './screening-criteria.controller.js';

const router = Router({ mergeParams: true });
const controller = new ScreeningController();
const studySelectionController = new StudySelectionController();
const checklistController = new ScreeningChecklistController();
const criteriaController = new ScreeningCriteriaController();

const bridgeProcessId = (req: any, _res: any, next: any) => {
  req.params.processId = `rp_${req.params.projectId}`;
  next();
};

router.use(requireAuth);

router.get('/checklist-submissions/context', requireProjectRole('REVIEWER'), checklistController.getContext);
router.post('/checklist-submissions', requireProjectRole('REVIEWER'), checklistController.submit);
router.get('/checklist-submissions/reviewer-submission', requireProjectRole('REVIEWER'), checklistController.getReviewerSubmission);
router.get('/criteria', requireProjectRole('MEMBER'), criteriaController.list);
router.post('/criteria', requireProjectRole('OWNER'), criteriaController.save);
router.post('/criteria/ai-suggest', requireProjectRole('OWNER'), criteriaController.generateAi);

// Canonical screening queue/read APIs reuse the role-aware selection projection.
router.get('/papers', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getPapers);
router.get('/statistics', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getStatistics);
router.get('/conflicts', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getConflicts);
router.get('/process', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getById);
router.get('/phase-status', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getPhaseStatus);
router.get('/conflicts-by-phase', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getConflictsByPhase);
router.get('/included-full-text-papers', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getPapers);
router.get('/included-papers', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getPapers);
router.get('/papers/conflict-status', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getConflictStatus);
router.get('/final-resolution-progress', requireProjectRole('MEMBER'), bridgeProcessId, studySelectionController.getPapers);
router.get('/reviewers/:reviewerId/assignment-table', requireProjectRole('MEMBER'), controller.unsupportedLegacyProjection);
router.get('/live-review-import', requireProjectRole('MEMBER'), controller.unsupportedLegacyProjection);
router.post('/bulk-resolve', requireProjectRole('OWNER'), controller.unsupportedBatchOperation);
router.post('/bulk-dataset', requireProjectRole('OWNER'), controller.unsupportedBatchOperation);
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
router.get('/papers/:paperId/status', requireProjectRole('MEMBER'), requireReviewerAssignment('SCREENING'), bridgeProcessId, studySelectionController.getPaperStatus);
router.get('/papers/:paperId/conflict-detail', requireProjectRole('MEMBER'), requireReviewerAssignment('SCREENING'), bridgeProcessId, studySelectionController.getConflictDetail);
router.get('/papers/:paperId/reviewer-decisions', requireProjectRole('MEMBER'), requireReviewerAssignment('SCREENING'), bridgeProcessId, studySelectionController.getReviewerDecisions);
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

