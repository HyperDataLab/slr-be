import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ExtractionService } from './extraction.service.js';
import { listExtractionTemplatePresets } from './extraction.presets.js';
import type { ExtractionTemplateInput } from './extraction.types.js';

export class ExtractionController {
  private readonly extractionService = new ExtractionService();

  listTemplatePresets = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const presets = listExtractionTemplatePresets(req.params.projectId);
      res.status(200).json({ success: true, data: { presets } });
    } catch (error) {
      next(error);
    }
  };

  createTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.extractionService.createTemplate(
        req.params.projectId,
        req.body as ExtractionTemplateInput,
      );
      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  listTemplates = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const templates = await this.extractionService.listTemplates(req.params.projectId);
      res.status(200).json({ success: true, data: { templates } });
    } catch (error) {
      next(error);
    }
  };

  updateTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { expectedVersion, ...input } = req.body as ExtractionTemplateInput & { expectedVersion: number };
      const result = await this.extractionService.updateTemplate(
        req.params.projectId,
        req.params.templateId,
        expectedVersion,
        input,
      );
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  deleteTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.extractionService.deleteTemplate(req.params.projectId, req.params.templateId);
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  cloneTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.extractionService.cloneTemplate(
        req.params.projectId,
        req.params.templateId,
        req.body.name,
      );
      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  listPapers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const pageNumber = Number(req.query.pageNumber ?? 1);
      const pageSize = Number(req.query.pageSize ?? 20);
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const result = await this.extractionService.listEligiblePapers(
        req.params.projectId,
        req.user!.uid,
        req.projectContext!.role,
        { pageNumber, pageSize, search },
      );
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  assignPaper = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { reviewerIds, templateId } = req.body as { reviewerIds: [string, string]; templateId: string };
      const assignment = await this.extractionService.assignPaper(
        req.params.projectId,
        req.params.paperId,
        reviewerIds,
        templateId,
        req.user!.uid,
      );
      res.status(200).json({ success: true, data: { assignment, version: assignment.version } });
    } catch (error) {
      next(error);
    }
  };

}
