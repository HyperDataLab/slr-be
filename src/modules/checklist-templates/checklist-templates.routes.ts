import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { ChecklistTemplatesController } from './checklist-templates.controller.js';
import { projectFromChecklist } from './checklist-access.js';
import { ReviewChecklistsController } from './review-checklists.controller.js';
import {
  checklistTemplateIdSchema,
  createChecklistTemplateSchema,
} from './checklist-templates.schemas.js';

const router = Router();
const controller = new ChecklistTemplatesController();
const reviewController = new ReviewChecklistsController();

router.use(requireAuth);

// Template routes
router.get('/templates', controller.getTemplates);
router.get('/templates/:id', validate(checklistTemplateIdSchema), controller.getTemplateById);
router.post(
  '/templates',
  requireGlobalAdmin,
  validate(createChecklistTemplateSchema),
  controller.createCustomTemplate,
);

// Checklist instance routes (mounted under /checklist). Any member reads; OWNER and LECTURER fill it in.
const member = [projectFromChecklist, requireProjectRole('MEMBER')];
const contributor = [projectFromChecklist, requireProjectRole('LECTURER')];

router.get('/:checkListId/completion', member, reviewController.getChecklistCompletion);
router.post('/:checkListId/generate-report', member, reviewController.generateReport);
router.put('/:checkListId/items/:itemId', contributor, reviewController.updateChecklistItem);
router.patch('/:checkListId/items/:itemId/status', contributor, reviewController.updateItemStatus);
router.get('/:checkListId', member, reviewController.getChecklistById);

export default router;

