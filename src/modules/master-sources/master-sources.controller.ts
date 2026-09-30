import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { MasterSourcesService } from './master-sources.service.js';
import { NotFoundError } from '../../shared/errors/app-error.js';

export class MasterSourcesController {
  private service = new MasterSourcesService();

  getAll = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { isActive, sourceName } = req.query;
      const data = await this.service.getAll({
        isActive: isActive !== undefined ? isActive === 'true' : undefined,
        sourceName: sourceName as string,
      });

      res.status(200).json({
        isSuccess: true,
        message: 'Master search sources retrieved successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  getAvailable = async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getAvailable();
      res.status(200).json({
        isSuccess: true,
        message: 'Available sources retrieved successfully',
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
      if (!data) throw new NotFoundError('Search source not found');

      res.status(200).json({
        isSuccess: true,
        message: 'Master search source retrieved successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.create(req.body);
      res.status(201).json({
        isSuccess: true,
        message: 'Master search source created successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      const data = await this.service.update(id, req.body);
      if (!data) throw new NotFoundError('Search source not found');

      res.status(200).json({
        isSuccess: true,
        message: 'Master search source updated successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  toggleStatus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      const data = await this.service.toggleStatus(id);
      if (!data) throw new NotFoundError('Search source not found');

      res.status(200).json({
        isSuccess: true,
        message: 'Search source status toggled successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  getUsageCount = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      const usageCount = await this.service.getUsageCount(id);

      res.status(200).json({
        isSuccess: true,
        message: 'Usage count retrieved successfully',
        data: { usageCount },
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
      if (!success) throw new NotFoundError('Search source not found');

      res.status(200).json({
        isSuccess: true,
        message: 'Master search source deleted successfully',
        data: null,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };
}
