import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ChecklistTemplatesService } from './checklist-templates.service.js';
import { NotFoundError } from '../../shared/errors/app-error.js';

export class ChecklistTemplatesController {
  private service = new ChecklistTemplatesService();

  getTemplates = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { isSystem } = req.query;
      const data = await this.service.getTemplates(
        isSystem !== undefined ? isSystem === 'true' : undefined
      );

      res.status(200).json({
        isSuccess: true,
        message: 'Checklist templates retrieved successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  getTemplateById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      const data = await this.service.getTemplateById(id);
      if (!data) throw new NotFoundError('Checklist template not found');

      res.status(200).json({
        isSuccess: true,
        message: 'Checklist template retrieved successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };

  createCustomTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.createCustomTemplate(req.body);
      res.status(201).json({
        isSuccess: true,
        message: 'Checklist template created successfully',
        data,
        errors: [],
      });
    } catch (error) {
      next(error);
    }
  };
}
