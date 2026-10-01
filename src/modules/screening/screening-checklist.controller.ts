import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ScreeningChecklistService } from './screening-checklist.service.js';

export class ScreeningChecklistController {
  private service = new ScreeningChecklistService();

  getContext = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getContext({
        projectId: req.params.projectId,
        paperId: String(req.query.paperId),
        reviewerId: req.user!.uid,
        phase: Number(req.query.phase) || 0,
      });
      res.status(200).json({ success: true, isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  submit = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.submit({
        ...req.body,
        projectId: req.params.projectId,
        paperId: req.body.paperId,
        reviewerId: req.user!.uid,
        phase: Number(req.body.phase) || 0,
      });
      res.status(201).json({ success: true, isSuccess: true, data, message: 'Screening checklist submitted', errors: null });
    } catch (error) {
      next(error);
    }
  };

  getReviewerSubmission = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    return this.getContext(req, res, next);
  };
}
