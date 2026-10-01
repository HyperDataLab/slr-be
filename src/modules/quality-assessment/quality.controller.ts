import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { QualityService } from './quality.service.js';
import { AppError } from '../../shared/errors/app-error.js';

export class QualityController {
  private qualityService = new QualityService();

  createTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const template = await this.qualityService.createTemplate(projectId, req.body);
      res.status(201).json({ success: true, isSuccess: true, data: template });
    } catch (error) {
      next(error);
    }
  };

  listTemplates = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const templates = await this.qualityService.listTemplates(projectId);
      res.status(200).json({ success: true, isSuccess: true, data: templates });
    } catch (error) {
      next(error);
    }
  };

  submitAssessment = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const reviewerId = req.user!.uid;
      const assessment = await this.qualityService.submitAssessment(
        projectId,
        paperId,
        reviewerId,
        req.body
      );
      res.status(201).json({ success: true, isSuccess: true, data: assessment });
    } catch (error) {
      next(error);
    }
  };

  getAssessments = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const assessments = await this.qualityService.getAssessments(
        projectId,
        paperId,
        req.user!.uid,
        req.projectContext?.role,
      );
      res.status(200).json({ success: true, isSuccess: true, data: assessments });
    } catch (error) {
      next(error);
    }
  };

  saveChecklists = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ success: true, isSuccess: true, data: await this.qualityService.saveChecklists(
        req.params.projectId,
        req.params.templateId,
        req.body.checklists,
      ) });
    } catch (error) {
      next(error);
    }
  };

  saveCriteria = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ success: true, isSuccess: true, data: await this.qualityService.saveCriteria(
        req.params.projectId,
        req.params.templateId,
        req.body.criteria,
      ) });
    } catch (error) {
      next(error);
    }
  };

  getConsensus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const consensus = await this.qualityService.getConsensus(req.params.projectId, req.params.paperId);
      res.status(200).json({ success: true, isSuccess: true, data: consensus });
    } catch (error) {
      next(error);
    }
  };

  resolveConsensus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const consensus = await this.qualityService.resolveConsensus(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        req.body,
      );
      res.status(200).json({ success: true, isSuccess: true, data: consensus });
    } catch (error) {
      next(error);
    }
  };

  listPapers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.qualityService.listAssignedPapers(
        req.params.projectId,
        req.user!.uid,
        req.projectContext?.role,
      );
      res.status(200).json({ success: true, isSuccess: true, data });
    } catch (error) {
      next(error);
    }
  };

  getProgress = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ success: true, isSuccess: true, data: await this.qualityService.getProgress(req.params.projectId) });
    } catch (error) {
      next(error);
    }
  };

  export = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const snapshot = await this.qualityService.exportSnapshot(req.params.projectId);
      if (req.query.format === 'csv') {
        const rows = snapshot.rows as Array<Record<string, unknown>>;
        const keys = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
        const escape = (value: unknown) => `"${String(typeof value === 'string' ? value : JSON.stringify(value ?? '')).replace(/"/g, '""')}"`;
        const csv = [keys.map(escape).join(','), ...rows.map((row) => keys.map((key) => escape(row[key])).join(','))].join('\r\n');
        res.status(200).type('text/csv').attachment(`quality-${req.params.projectId}.csv`).send(csv);
        return;
      }
      res.status(200).json({ success: true, isSuccess: true, data: snapshot });
    } catch (error) {
      next(error);
    }
  };

  autoResolve = async (_req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    next(new AppError('Automatic QA resolution is not configured for this environment', 501, 'QA_AUTO_RESOLVE_UNAVAILABLE'));
  };

  aiDecision = async (_req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    next(new AppError('AI QA decision provider is not configured for this environment', 501, 'QA_AI_UNAVAILABLE'));
  };
}
