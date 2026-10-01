import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../shared/types/common.types.js';
import { ForbiddenError } from '../shared/errors/app-error.js';
import {
  assertReviewerAssigned,
  type ReviewerAccessPhase,
} from '../modules/reviewer-access/reviewer-access.service.js';

export const requireReviewerAssignment = (phase: ReviewerAccessPhase) => async (
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
) => {
  try {
    // Owners/admins can inspect and resolve any paper. Viewers are read-only and
    // are handled by the endpoint projection; only reviewers need assignment checks.
    if (req.projectContext?.role !== 'REVIEWER') return next();

    const projectId = req.projectContext.projectId || req.params.projectId;
    const paperId = req.params.paperId;
    if (!projectId || !paperId || !req.user?.uid) {
      return next(new ForbiddenError('Project and paper context are required'));
    }

    await assertReviewerAssigned(projectId, paperId, req.user.uid, phase);
    return next();
  } catch (error) {
    return next(error);
  }
};
