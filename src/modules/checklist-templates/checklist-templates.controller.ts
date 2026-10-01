import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { ChecklistTemplatesService } from './checklist-templates.service.js';

const success = <T>(data: T, message = '') => ({
  success: true,
  isSuccess: true,
  message,
  data,
  errors: [],
});

export class ChecklistTemplatesController {
  private service = new ChecklistTemplatesService();

  getTemplates = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { isSystem } = req.query;
      const data = await this.service.getTemplates(
        isSystem !== undefined ? isSystem === 'true' : undefined,
      );
      res.status(200).json(success(data, 'Checklist templates retrieved successfully'));
    } catch (error) {
      next(error);
    }
  };

  getTemplateById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getTemplateById(req.params.id);
      if (!data) throw new NotFoundError('Checklist template not found');
      res.status(200).json(success(data, 'Checklist template retrieved successfully'));
    } catch (error) {
      next(error);
    }
  };

  createCustomTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.createCustomTemplate(req.body);
      res.status(201).json(success(data, 'Checklist template created successfully'));
    } catch (error) {
      next(error);
    }
  };
}
