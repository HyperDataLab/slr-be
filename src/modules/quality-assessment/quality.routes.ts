import { Router } from 'express';
import { QualityController } from './quality.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import {
  createQualityTemplateSchema,
  submitQualityAssessmentSchema,
} from './quality.schemas.js';

const router = Router({ mergeParams: true });
const controller = new QualityController();

router.use(requireAuth);

router.get('/templates', requireProjectRole('MEMBER'), controller.listTemplates);
router.post('/templates', requireProjectRole('OWNER'), validate(createQualityTemplateSchema), controller.createTemplate);

router.get('/papers/:paperId', requireProjectRole('MEMBER'), controller.getAssessments);
router.post('/papers/:paperId', requireProjectRole('REVIEWER'), validate(submitQualityAssessmentSchema), controller.submitAssessment);

export default router;
