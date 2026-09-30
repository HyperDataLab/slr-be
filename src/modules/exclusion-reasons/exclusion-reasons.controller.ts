import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ExclusionReasonsService } from './exclusion-reasons.service.js';
import { NotFoundError } from '../../shared/errors/app-error.js';

export class ExclusionReasonsController {
  private service = new ExclusionReasonsService();

  getAll = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { search, onlyActive, pageNumber, pageSize } = req.query;
      const data = await this.service.getExclusionReasonLibraries({
        search: search as string,
        onlyActive: onlyActive !== undefined ? onlyActive === 'true' : undefined,
        pageNumber: pageNumber ? Number(pageNumber) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      });

      res.status(200).json({
        isSuccess: true,
        message: 'Exclusion reason libraries retrieved successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      const data = await this.service.getById(id);
      if (!data) throw new NotFoundError('Exclusion reason not found');

      res.status(200).json({
        isSuccess: true,
        message: 'Exclusion reason retrieved successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  createBulk = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const payload = Array.isArray(req.body) ? req.body : [req.body];
      const data = await this.service.createBulk(payload);

      res.status(201).json({
        isSuccess: true,
        message: 'Exclusion reasons created successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  toggleActive = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      const data = await this.service.toggleActive(id);
      if (!data) throw new NotFoundError('Exclusion reason not found');

      res.status(200).json({
        isSuccess: true,
        message: 'Exclusion reason active status toggled successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      const success = await this.service.delete(id);
      if (!success) throw new NotFoundError('Exclusion reason not found');

      res.status(200).json({
        isSuccess: true,
        message: 'Exclusion reason deleted successfully',
        data: null,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };
}
