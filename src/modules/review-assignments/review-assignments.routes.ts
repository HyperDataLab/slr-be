import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { ReviewAssignmentsController } from './review-assignments.controller.js';
import { assignReviewersSchema } from './review-assignments.schemas.js';

const router = Router({ mergeParams: true });
const controller = new ReviewAssignmentsController();

router.use(requireAuth);
router.post('/', requireProjectRole('OWNER'), validate(assignReviewersSchema), controller.assign);

export default router;
