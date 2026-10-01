import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { StudySelectionChecklistTemplateService } from './checklist-template.service.js';

const isGlobalAdmin = (req: AuthenticatedRequest) => req.user?.roles?.includes('ADMIN') ?? false;

const success = <T>(data: T, message = '') => ({
  success: true,
  isSuccess: true,
  data,
  message,
  errors: null,
});

export class StudySelectionChecklistTemplateController {
  private service = new StudySelectionChecklistTemplateService();

  list = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const templates = await this.service.listTemplates(req.params.projectId);
      res.status(200).json(success(templates));
    } catch (error) {
      next(error);
    }
  };

  create = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const template = await this.service.createTemplate(req.params.projectId, req.body);
      res.status(201).json(success(template, 'Study selection checklist template created successfully'));
    } catch (error) {
      next(error);
    }
  };

  getDetail = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const template = await this.service.getTemplate(req.params.projectId, req.params.templateId);
      res.status(200).json(success(template));
    } catch (error) {
      next(error);
    }
  };

  activate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const activated = await this.service.activateTemplate(
        req.params.templateId,
        req.user!.uid,
        isGlobalAdmin(req),
      );
      res.status(200).json(success(activated, 'Study selection checklist template activated successfully'));
    } catch (error) {
      next(error);
    }
  };
}
