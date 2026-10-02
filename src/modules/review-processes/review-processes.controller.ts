import { NextFunction, Response } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ReviewProcessesService } from './review-processes.service.js';

const success = <T>(data: T, message = '') => ({
  success: true,
  isSuccess: true,
  data,
  message,
  errors: null,
});

export class ReviewProcessesController {
  private service = new ReviewProcessesService();

  getOverview = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const overview = await this.service.getOverview(
        req.params.id,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json(success(overview));
    } catch (error) {
      next(error);
    }
  };

  addSelectedPapers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.service.addSelectedPapers(
        req.params.id,
        req.body.paperIds,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json(success(result, 'Papers added to review process'));
    } catch (error) {
      next(error);
    }
  };

  addPapersFromFilterSetting = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.service.addPapersFromFilterSetting(
        req.params.id,
        req.body.filterSettingId,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json(success(result, 'Papers from filter added to review process'));
    } catch (error) {
      next(error);
    }
  };

  reopenPhase = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.service.reopenPhase(
        req.params.id,
        req.params.phase,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json(success(result, 'Phase reopened successfully'));
    } catch (error) {
      next(error);
    }
  };

  start = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.service.startReviewProcess(
        req.params.id,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json(success(result, 'Review process started successfully'));
    } catch (error) {
      next(error);
    }
  };

  complete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.service.completeReviewProcess(
        req.params.id,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json(success(result, 'Review process completed successfully'));
    } catch (error) {
      next(error);
    }
  };
}
