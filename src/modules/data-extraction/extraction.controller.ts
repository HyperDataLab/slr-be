import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ExtractionService } from './extraction.service.js';

export class ExtractionController {
  private extractionService = new ExtractionService();

  createTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const template = await this.extractionService.createTemplate(projectId, req.body);
      res.status(201).json({ success: true, data: template });
    } catch (error) {
      next(error);
    }
  };

  listTemplates = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const templates = await this.extractionService.listTemplates(projectId);
      res.status(200).json({ success: true, data: templates });
    } catch (error) {
      next(error);
    }
  };

  submitRecord = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const reviewerId = req.user!.uid;
      const record = await this.extractionService.submitRecord(
        projectId,
        paperId,
        reviewerId,
        req.body
      );
      res.status(201).json({ success: true, data: record });
    } catch (error) {
      next(error);
    }
  };

  getRecords = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const records = await this.extractionService.getRecords(projectId, paperId);
      res.status(200).json({ success: true, data: records });
    } catch (error) {
      next(error);
    }
  };
}
