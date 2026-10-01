import { Router, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ReviewNeedsService } from './review-needs.service.js';

const router = Router();
const service = new ReviewNeedsService();

const createReviewNeedSchema = z.object({
  body: z.object({
    projectId: z.string().trim().min(1),
    description: z.string().trim().min(1).max(5000),
    justification: z.string().trim().min(1).max(5000),
    identifiedBy: z.string().trim().min(1).max(200),
  }),
});

const bindProjectFromBody = (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
  req.params.projectId = String(req.body.projectId);
  next();
};

router.get('/project/:projectId', requireAuth, requireProjectRole('MEMBER'), async (req, res, next) => {
  try {
    const data = await service.list(req.params.projectId);
    res.status(200).json({ isSuccess: true, data, message: '', errors: null });
  } catch (error) {
    next(error);
  }
});

router.post(
  '/',
  requireAuth,
  validate(createReviewNeedSchema),
  bindProjectFromBody,
  requireProjectRole('OWNER'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { projectId, description, justification, identifiedBy } = req.body;
      const data = await service.create(
        { projectId, description, justification, identifiedBy },
        req.user!.uid,
      );
      res.status(201).json({ isSuccess: true, data, message: 'Review need created', errors: null });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
