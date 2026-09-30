import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { ChecklistTemplatesController } from './checklist-templates.controller.js';
import {
  checklistTemplateIdSchema,
  createChecklistTemplateSchema,
} from './checklist-templates.schemas.js';

const router = Router();
const controller = new ChecklistTemplatesController();

router.use(requireAuth);
router.get('/templates', controller.getTemplates);
router.get('/templates/:id', validate(checklistTemplateIdSchema), controller.getTemplateById);
router.post(
  '/templates',
  requireGlobalAdmin,
  validate(createChecklistTemplateSchema),
  controller.createCustomTemplate,
);

export default router;
