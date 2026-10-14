import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { toTemplateDto, type TemplateActor } from './quality-criteria-template.js';
import { QualityCriteriaTemplateService } from './quality-criteria-template.service.js';

const success = <T>(data: T, message = '') => ({
  isSuccess: true,
  success: true,
  data,
  message,
  errors: null,
});

const actorOf = (req: AuthenticatedRequest): TemplateActor => ({
  uid: req.user!.uid,
  isAdmin: Boolean(req.user!.roles?.includes('ADMIN')),
});

export class QualityCriteriaTemplateController {
  private service = new QualityCriteriaTemplateService();

  list = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const actor = actorOf(req);
      const templates = await this.service.list(actor);
      res.status(200).json(success(templates.map((template) => toTemplateDto(template, actor))));
    } catch (error) {
      next(error);
    }
  };

  create = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const actor = actorOf(req);
      const template = await this.service.create(actor, req.body);
      res.status(201).json(success(toTemplateDto(template, actor), 'Criteria template saved successfully'));
    } catch (error) {
      next(error);
    }
  };

  update = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const actor = actorOf(req);
      const template = await this.service.update(req.params.id, actor, req.body);
      res.status(200).json(success(toTemplateDto(template, actor), 'Criteria template updated successfully'));
    } catch (error) {
      next(error);
    }
  };

  remove = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      await this.service.remove(req.params.id, actorOf(req));
      res.status(200).json(success(null, 'Criteria template deleted successfully'));
    } catch (error) {
      next(error);
    }
  };
}
