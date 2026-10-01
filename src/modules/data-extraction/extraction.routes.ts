import { Router } from 'express';
import { ExtractionController } from './extraction.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { requireReviewerAssignment } from '../../middleware/reviewer-access.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { ReviewAssignmentsController } from '../review-assignments/review-assignments.controller.js';
import { assignReviewersSchema } from '../review-assignments/review-assignments.schemas.js';
import {
  createExtractionTemplateSchema,
  submitExtractionRecordSchema,
  resolveExtractionSchema,
} from './extraction.schemas.js';

const router = Router({ mergeParams: true });
const controller = new ExtractionController();
const assignmentController = new ReviewAssignmentsController();

router.use(requireAuth);

router.get('/templates', requireProjectRole('MEMBER'), controller.listTemplates);
router.post('/templates', requireProjectRole('OWNER'), validate(createExtractionTemplateSchema), controller.createTemplate);
router.post('/assignments', requireProjectRole('OWNER'), validate(assignReviewersSchema), assignmentController.assign);

router.get('/papers', requireProjectRole('MEMBER'), controller.listPapers);
router.get('/papers/my', requireProjectRole('REVIEWER'), controller.listPapers);
router.get('/papers/:paperId/workspace', requireProjectRole('REVIEWER'), requireReviewerAssignment('DATA_EXTRACTION'), controller.getWorkspace);
router.put('/papers/:paperId/draft', requireProjectRole('REVIEWER'), requireReviewerAssignment('DATA_EXTRACTION'), validate(submitExtractionRecordSchema), controller.saveDraft);
router.get('/papers/:paperId', requireProjectRole('MEMBER'), requireReviewerAssignment('DATA_EXTRACTION'), controller.getRecords);
router.post('/papers/:paperId', requireProjectRole('REVIEWER'), requireReviewerAssignment('DATA_EXTRACTION'), validate(submitExtractionRecordSchema), controller.submitRecord);
router.post('/papers/:paperId/submit', requireProjectRole('REVIEWER'), requireReviewerAssignment('DATA_EXTRACTION'), validate(submitExtractionRecordSchema), controller.submitRecord);
router.get('/papers/:paperId/consensus', requireProjectRole('OWNER'), controller.getConsensus);
router.post('/papers/:paperId/resolve', requireProjectRole('OWNER'), validate(resolveExtractionSchema), controller.resolveConsensus);
router.post('/papers/:paperId/consensus', requireProjectRole('OWNER'), validate(resolveExtractionSchema), controller.resolveConsensus);
router.post('/papers/:paperId/comments', requireProjectRole('REVIEWER'), requireReviewerAssignment('DATA_EXTRACTION'), controller.addComment);
router.get('/progress', requireProjectRole('MEMBER'), controller.getProgress);
router.get('/export', requireProjectRole('OWNER'), controller.export);

export default router;
