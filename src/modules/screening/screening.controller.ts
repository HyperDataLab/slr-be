import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ScreeningService } from './screening.service.js';
import { AppError } from '../../shared/errors/app-error.js';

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
      res.status(201).json({ success: true, isSuccess: true, data: decision });
    } catch (error) {
      next(error);
    }
  };

  getDecisions = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const requestingUserId = req.user?.uid;
      const userRole = req.projectContext?.role;
      const decisions = await this.screeningService.getDecisions(projectId, paperId, requestingUserId, userRole);
      res.status(200).json({ success: true, isSuccess: true, data: decisions });
    } catch (error) {
      next(error);
    }
  };

  resolveConflict = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const resolverUserId = req.user!.uid;
      const result = await this.screeningService.resolveConflict(
        projectId,
        paperId,
        resolverUserId,
        req.body
      );
      res.status(200).json({ success: true, isSuccess: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  unsupportedBatchOperation = (_req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    next(new AppError('Batch screening operations are not enabled in the canonical workflow yet', 501, 'SCREENING_BATCH_UNAVAILABLE'));
  };

  unsupportedLegacyProjection = (_req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    next(new AppError('This screening projection is not enabled in the canonical workflow yet', 501, 'SCREENING_PROJECTION_UNAVAILABLE'));
  };
}

