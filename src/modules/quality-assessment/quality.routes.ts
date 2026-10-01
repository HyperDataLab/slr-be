import { Router } from 'express';
import { QualityController } from './quality.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { requireReviewerAssignment } from '../../middleware/reviewer-access.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { ReviewAssignmentsController } from '../review-assignments/review-assignments.controller.js';
import { assignReviewersSchema } from '../review-assignments/review-assignments.schemas.js';
import {
  createQualityTemplateSchema,
  submitQualityAssessmentSchema,
  resolveQualityConsensusSchema,
} from './quality.schemas.js';

const router = Router({ mergeParams: true });
const controller = new QualityController();
const assignmentController = new ReviewAssignmentsController();

router.use(requireAuth);

router.get('/templates', requireProjectRole('MEMBER'), controller.listTemplates);
router.post('/templates', requireProjectRole('OWNER'), validate(createQualityTemplateSchema), controller.createTemplate);
router.post('/assignments', requireProjectRole('OWNER'), validate(assignReviewersSchema), assignmentController.assign);

router.get('/papers', requireProjectRole('MEMBER'), controller.listPapers);
router.get('/papers/my', requireProjectRole('REVIEWER'), controller.listPapers);
router.get('/papers/:paperId', requireProjectRole('MEMBER'), requireReviewerAssignment('QUALITY_ASSESSMENT'), controller.getAssessments);
router.post('/papers/:paperId', requireProjectRole('REVIEWER'), requireReviewerAssignment('QUALITY_ASSESSMENT'), validate(submitQualityAssessmentSchema), controller.submitAssessment);
router.put('/papers/:paperId/assessment', requireProjectRole('REVIEWER'), requireReviewerAssignment('QUALITY_ASSESSMENT'), validate(submitQualityAssessmentSchema), controller.submitAssessment);
router.get('/papers/:paperId/consensus', requireProjectRole('OWNER'), controller.getConsensus);
router.post('/papers/:paperId/resolve', requireProjectRole('OWNER'), validate(resolveQualityConsensusSchema), controller.resolveConsensus);
router.get('/progress', requireProjectRole('MEMBER'), controller.getProgress);
router.get('/export', requireProjectRole('OWNER'), controller.export);

export default router;
