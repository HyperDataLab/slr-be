import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ReviewAssignmentsService } from './review-assignments.service.js';

export class ReviewAssignmentsController {
  private service = new ReviewAssignmentsService();

  assign = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.service.assign(
        req.params.projectId,
        req.user!.uid,
        req.user?.roles?.includes('ADMIN') ?? false,
        req.body,
      );
      res.status(200).json({ success: true, isSuccess: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}
