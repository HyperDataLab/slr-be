import { Router } from 'express';
import { ExtractionController } from './extraction.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import {
  createExtractionTemplateSchema,
  submitExtractionRecordSchema,
} from './extraction.schemas.js';

const router = Router({ mergeParams: true });
const controller = new ExtractionController();

router.use(requireAuth);

router.get('/templates', requireProjectRole('MEMBER'), controller.listTemplates);
router.post('/templates', requireProjectRole('OWNER'), validate(createExtractionTemplateSchema), controller.createTemplate);

router.get('/papers/:paperId', requireProjectRole('MEMBER'), controller.getRecords);
router.post('/papers/:paperId', requireProjectRole('REVIEWER'), validate(submitExtractionRecordSchema), controller.submitRecord);

export default router;
