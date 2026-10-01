import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { MasterSourcesService } from './master-sources.service.js';

const success = <T>(data: T, message = '') => ({
  success: true,
  isSuccess: true,
  message,
  data,
  errors: [],
});

export class MasterSourcesController {
  private service = new MasterSourcesService();

  getAll = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { isActive, sourceName } = req.query;
      const data = await this.service.getAll({
        isActive: isActive !== undefined ? isActive === 'true' : undefined,
        sourceName: typeof sourceName === 'string' ? sourceName : undefined,
      });
      res.status(200).json(success(data, 'Master search sources retrieved successfully'));
    } catch (error) {
      next(error);
    }
  };

  getAvailable = async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getAvailable();
      res.status(200).json(success(data, 'Available sources retrieved successfully'));
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getById(req.params.id);
      if (!data) throw new NotFoundError('Search source not found');
      res.status(200).json(success(data, 'Master search source retrieved successfully'));
    } catch (error) {
      next(error);
    }
  };

  create = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.create(req.body);
      res.status(201).json(success(data, 'Master search source created successfully'));
    } catch (error) {
      next(error);
    }
  };

  update = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.update(req.params.id, req.body);
      if (!data) throw new NotFoundError('Search source not found');
      res.status(200).json(success(data, 'Master search source updated successfully'));
    } catch (error) {
      next(error);
    }
  };

  toggleStatus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.toggleStatus(req.params.id);
      if (!data) throw new NotFoundError('Search source not found');
      res.status(200).json(success(data, 'Search source status toggled successfully'));
    } catch (error) {
      next(error);
    }
  };

  getUsageCount = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const source = await this.service.getById(req.params.id);
      if (!source) throw new NotFoundError('Search source not found');
      const usageCount = await this.service.getUsageCount(req.params.id);
      res.status(200).json(success({ usageCount }, 'Usage count retrieved successfully'));
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const source = await this.service.getById(req.params.id);
      if (!source) throw new NotFoundError('Search source not found');
      const usageCount = await this.service.getUsageCount(req.params.id);
      if (usageCount > 0) {
        throw new ConflictError('Search source is in use and cannot be deleted');
      }
      await this.service.delete(req.params.id);
      res.status(200).json(success(null, 'Master search source deleted successfully'));
    } catch (error) {
      next(error);
    }
  };
}
