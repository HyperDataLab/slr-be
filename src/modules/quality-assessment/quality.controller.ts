import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { QualityService } from './quality.service.js';

export class QualityController {
  private qualityService = new QualityService();

  createTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const template = await this.qualityService.createTemplate(projectId, req.body);
      res.status(201).json({ success: true, data: template });
    } catch (error) {
      next(error);
    }
  };

  listTemplates = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const templates = await this.qualityService.listTemplates(projectId);
      res.status(200).json({ success: true, data: templates });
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
      res.status(201).json({ success: true, data: assessment });
    } catch (error) {
      next(error);
    }
  };

  getAssessments = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const assessments = await this.qualityService.getAssessments(projectId, paperId);
      res.status(200).json({ success: true, data: assessments });
    } catch (error) {
      next(error);
    }
  };
}
