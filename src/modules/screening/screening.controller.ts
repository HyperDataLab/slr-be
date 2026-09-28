import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ScreeningService } from './screening.service.js';

export class ScreeningController {
  private screeningService = new ScreeningService();

  submitDecision = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const reviewerId = req.user!.uid;
      const decision = await this.screeningService.submitDecision(
        projectId,
        paperId,
        reviewerId,
        req.body
      );
      res.status(201).json({ success: true, data: decision });
    } catch (error) {
      next(error);
    }
  };

  getDecisions = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const decisions = await this.screeningService.getDecisions(projectId, paperId);
      res.status(200).json({ success: true, data: decisions });
    } catch (error) {
      next(error);
    }
  };
}
