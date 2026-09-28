import { Router } from 'express';
import { ScreeningController } from './screening.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { submitDecisionSchema } from './screening.schemas.js';

const router = Router({ mergeParams: true });
const controller = new ScreeningController();

router.use(requireAuth);

router.post(
  '/:paperId/decisions',
  requireProjectRole('REVIEWER'),
  validate(submitDecisionSchema),
  controller.submitDecision
);

router.get(
  '/:paperId/decisions',
  requireProjectRole('VIEWER'),
  controller.getDecisions
);

export default router;
