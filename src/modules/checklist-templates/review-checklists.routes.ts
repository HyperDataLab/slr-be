import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { projectFromReview } from './checklist-access.js';
import { ReviewChecklistsController } from './review-checklists.controller.js';

const router = Router();
const controller = new ReviewChecklistsController();

router.use(requireAuth);

// Routes for review-specific checklists
router.post('/:reviewId/checklist', projectFromReview, requireProjectRole('LECTURER'), controller.cloneTemplateToReview);
router.get('/:reviewId/checklist', projectFromReview, requireProjectRole('MEMBER'), controller.getReviewChecklists);

export default router;
