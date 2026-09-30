import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { ReviewChecklistsController } from './review-checklists.controller.js';

const router = Router();
const controller = new ReviewChecklistsController();

router.use(requireAuth);

// Routes for review-specific checklists
router.post('/:reviewId/checklist', controller.cloneTemplateToReview);
router.get('/:reviewId/checklist', controller.getReviewChecklists);

export default router;
