import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { StudySelectionChecklistTemplateController } from './checklist-template.controller.js';
import { createStudySelectionChecklistTemplateSchema } from './checklist-template.schemas.js';

const controller = new StudySelectionChecklistTemplateController();

const projectRouter = Router({ mergeParams: true });
projectRouter.use(requireAuth);
projectRouter.get(
  '/study-selection-checklist-template',
  requireProjectRole('MEMBER'),
  controller.list,
);
projectRouter.post(
  '/study-selection-checklist-template',
  requireProjectRole('OWNER'),
  validate(createStudySelectionChecklistTemplateSchema),
  controller.create,
);
projectRouter.get(
  '/study-selection-checklist-templates/:templateId',
  requireProjectRole('MEMBER'),
  controller.getDetail,
);
projectRouter.post(
  '/study-selection-checklist-templates/:templateId/activate',
  requireProjectRole('OWNER'),
  controller.activate,
);

export const activationRouter = Router();
activationRouter.use(requireAuth);
activationRouter.post('/:templateId/activate', controller.activate);

export default projectRouter;
