import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { DeduplicationService } from './deduplication.service.js';

export class DeduplicationController {
  private deduplicationService = new DeduplicationService();

  listPairs = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const query = req.query;
      const result = await this.deduplicationService.listDuplicatePairs(projectId, {
        search: typeof query.search === 'string' ? query.search : undefined,
        status: query.status !== undefined ? Number(query.status) : undefined,
        minConfidence: query.minConfidence !== undefined ? Number(query.minConfidence) : undefined,
        method: query.method !== undefined ? Number(query.method) : undefined,
        sortBy: typeof query.sortBy === 'string' ? query.sortBy as 'confidenceDesc' | 'confidenceAsc' | 'detectedAtDesc' : undefined,
        pageNumber: query.pageNumber !== undefined ? Number(query.pageNumber) : undefined,
        pageSize: query.pageSize !== undefined ? Number(query.pageSize) : undefined,
      });

      res.status(200).json({ isSuccess: true, success: true, data: result, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  resolvePair = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.deduplicationService.resolveDuplicatePair(
        req.params.projectId,
        req.params.pairId,
        Number(req.body.decision),
        req.body.notes,
        req.user!.uid,
      );

      res.status(200).json({ isSuccess: true, success: true, data: result, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  run = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const result = await this.deduplicationService.runProjectDeduplication(projectId);
      res.status(200).json({
        isSuccess: true,
        success: true,
        data: result,
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };
}
