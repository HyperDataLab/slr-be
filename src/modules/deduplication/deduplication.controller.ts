import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { DeduplicationService } from './deduplication.service.js';

export class DeduplicationController {
  private deduplicationService = new DeduplicationService();

  run = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const result = await this.deduplicationService.runProjectDeduplication(projectId);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}
