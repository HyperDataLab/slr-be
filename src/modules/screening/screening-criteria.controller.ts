import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ScreeningCriteriaService } from './screening-criteria.service.js';

export class ScreeningCriteriaController {
  private service = new ScreeningCriteriaService();

  list = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.list(req.params.projectId);
      res.status(200).json({ success: true, isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  save = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.save(req.params.projectId, req.body);
      res.status(200).json({ success: true, isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  generateAi = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.generateAi(req.params.projectId);
      res.status(200).json({ success: true, isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };
}
