import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { ChecklistTemplatesController } from './checklist-templates.controller.js';
import { checklistTemplateIdSchema, createChecklistTemplateSchema } from './checklist-templates.schemas.js';

const router = Router();
const controller = new ChecklistTemplatesController();

router.use(requireAuth);
router.get('/', controller.list);
router.get('/:id', validate(checklistTemplateIdSchema), controller.getById);
router.post('/', requireGlobalAdmin, validate(createChecklistTemplateSchema), controller.create);

export default router;
