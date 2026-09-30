import { Router } from 'express';
import { ChecklistTemplatesController } from './checklist-templates.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';

const router = Router();
const controller = new ChecklistTemplatesController();

router.use(requireAuth);

router.get('/templates', controller.getTemplates);
router.get('/templates/:id', controller.getTemplateById);
router.post('/templates', controller.createCustomTemplate);

export default router;
