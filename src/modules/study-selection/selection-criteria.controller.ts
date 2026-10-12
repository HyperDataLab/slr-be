import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { SelectionCriteriaService } from './selection-criteria.service.js';

const success = <T>(data: T, message = '') => ({
  success: true,
  isSuccess: true,
  data,
  message,
  errors: null,
});

const isGlobalAdmin = (req: AuthenticatedRequest) => req.user?.roles?.includes('ADMIN') ?? false;

export class SelectionCriteriaController {
  private service = new SelectionCriteriaService();

  getByProcessId = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getByProcessId(req.params.processId, req.user!.uid, isGlobalAdmin(req));
      res.status(200).json(success(data));
    } catch (error) {
      next(error);
    }
  };

  generateAi = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.generateSuggestions(req.params.processId, req.user!.uid, isGlobalAdmin(req));
      res.status(200).json(success(data));
    } catch (error) {
      next(error);
    }
  };

  save = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.save(req.body, req.user!.uid, isGlobalAdmin(req));
      res.status(200).json(success(data, 'Study selection criteria saved successfully'));
    } catch (error) {
      next(error);
    }
  };
}
