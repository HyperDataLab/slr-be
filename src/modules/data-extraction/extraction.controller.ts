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
      const records = await this.extractionService.getRecords(
        projectId,
        paperId,
        req.user!.uid,
        req.projectContext?.role,
      );
      res.status(200).json({ success: true, data: records });
    } catch (error) {
      next(error);
    }
  };

  getConsensus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const consensus = await this.extractionService.getConsensus(req.params.projectId, req.params.paperId);
      res.status(200).json({ success: true, data: consensus });
    } catch (error) {
      next(error);
    }
  };

  resolveConsensus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const consensus = await this.extractionService.resolveConsensus(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        req.body,
      );
      res.status(200).json({ success: true, data: consensus });
    } catch (error) {
      next(error);
    }
  };

  getProgress = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ success: true, data: await this.extractionService.getProgress(req.params.projectId) });
    } catch (error) {
      next(error);
    }
  };

  export = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ success: true, data: await this.extractionService.exportSnapshot(req.params.projectId) });
    } catch (error) {
      next(error);
    }
  };

  listPapers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.extractionService.listAssignedPapers(
        req.params.projectId,
        req.user!.uid,
        req.projectContext?.role,
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  saveDraft = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.extractionService.saveDraft(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        req.body,
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  getWorkspace = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const records = await this.extractionService.getRecords(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        req.projectContext?.role,
      );
      const consensus = await this.extractionService.getConsensus(req.params.projectId, req.params.paperId);
      res.status(200).json({ success: true, data: { records, consensus } });
    } catch (error) {
      next(error);
    }
  };

  addComment = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.extractionService.addComment(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        req.body.text,
      );
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };
}
