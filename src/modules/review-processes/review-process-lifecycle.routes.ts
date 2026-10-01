import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { ReviewProcessLifecycleController } from './review-process-lifecycle.controller.js';
import { validate } from '../../middleware/validation.middleware.js';

const router = Router({ mergeParams: true });
const controller = new ReviewProcessLifecycleController();

const canonicalAddSelectedPapersSchema = z.object({
  params: z.object({ projectId: z.string().min(1) }),
  body: z.object({ paperIds: z.array(z.string().min(1)).min(1).max(500) }),
});

const canonicalAddPapersFromFilterSettingSchema = z.object({
  params: z.object({ projectId: z.string().min(1) }),
  body: z.object({ filterSettingId: z.string().min(1) }),
});

const updateLifecycleSchema = z.object({
  params: z.object({ projectId: z.string().min(1) }),
  body: z.object({
    name: z.string().max(200).nullable().optional(),
    notes: z.string().max(5000).nullable().optional(),
  }).refine((body) => body.name !== undefined || body.notes !== undefined, {
    message: 'At least one lifecycle field must be provided',
  }),
});

router.use(requireAuth);
router.post('/', requireProjectRole('OWNER'), controller.create);
router.get('/', requireProjectRole('MEMBER'), controller.get);
router.patch('/', requireProjectRole('OWNER'), validate(updateLifecycleSchema), controller.update);
router.post(
  '/papers',
  requireProjectRole('OWNER'),
  validate(canonicalAddSelectedPapersSchema),
  controller.addSelectedPapers,
);
router.post(
  '/papers/add-from-filter-setting',
  requireProjectRole('OWNER'),
  validate(canonicalAddPapersFromFilterSettingSchema),
  controller.addPapersFromFilterSetting,
);
router.post('/:action(start|complete|reopen|cancel)', requireProjectRole('OWNER'), controller.transition);

export default router;
