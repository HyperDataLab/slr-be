import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ReviewProcessesService } from './review-processes.service.js';
import { ReviewProcessLifecycleService } from './review-process-lifecycle.service.js';

export class ReviewProcessLifecycleController {
  private service = new ReviewProcessLifecycleService();
  private reviewProcessesService = new ReviewProcessesService();

  create = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(201).json({
        success: true,
        isSuccess: true,
        data: await this.service.ensure(req.params.projectId, req.user!.uid),
        message: 'Review process created successfully',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  get = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: await this.service.get(req.params.projectId),
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: await this.service.update(req.params.projectId, req.user!.uid, req.body),
        message: 'Review process updated successfully',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  transition = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: await this.service.transition(req.params.projectId, req.user!.uid, req.params.action as any),
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  addSelectedPapers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.reviewProcessesService.addSelectedPapers(
        `rp_${req.params.projectId}`,
        req.body.paperIds,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: result,
        message: 'Papers added to review process',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  addPapersFromFilterSetting = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.reviewProcessesService.addPapersFromFilterSetting(
        `rp_${req.params.projectId}`,
        req.body.filterSettingId,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: result,
        message: 'Papers from filter added to review process',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };
}
