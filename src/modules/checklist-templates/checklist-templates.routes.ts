import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { ChecklistTemplatesController } from './checklist-templates.controller.js';
import { ReviewChecklistsController } from './review-checklists.controller.js';
import {
  checklistTemplateIdSchema,
  createChecklistTemplateSchema,
} from './checklist-templates.schemas.js';

const upload = multer({ limits: { fileSize: 50 * 1024 * 1024 } });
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

// Checklist instance routes (mounted under /checklist)
router.get('/:checkListId/completion', reviewController.getChecklistCompletion);
router.post('/:checkListId/generate-report', reviewController.generateReport);
router.post('/:checkListId/auto-fill', upload.single('file'), reviewController.autoFillChecklist);
router.put('/:checkListId/items/:itemId', reviewController.updateChecklistItem);
router.patch('/:checkListId/items/:itemId/status', reviewController.updateItemStatus);
router.get('/:checkListId', reviewController.getChecklistById);

export default router;

