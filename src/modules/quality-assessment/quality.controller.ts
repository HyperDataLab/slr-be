import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { QualityService } from './quality.service.js';
import { recordQaAudit } from './quality-audit.js';
import { toProcessId } from './quality-strategy.js';
import { QualityStrategyService } from './quality-strategy.service.js';

export class QualityController {
  private qualityService = new QualityService();
  private strategyService = new QualityStrategyService();

  createTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const strategy = await this.strategyService.saveDefaultTemplate(projectId, req.body, req.user!.uid);
      await recordQaAudit(projectId, req.user!.uid, 'Updated quality assessment criteria', toProcessId(projectId), {
        criteriaCount: req.body.criteria.length,
      });
      res.status(201).json({ success: true, data: strategy });
    } catch (error) {
      next(error);
    }
  };

  listTemplates = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const strategies = await this.strategyService.listStrategyDtos(projectId);
      res.status(200).json({ success: true, data: strategies });
    } catch (error) {
      next(error);
    }
  };

  submitAssessment = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const decision = await this.qualityService.saveDecision(projectId, paperId, req.user!.uid, req.body);
      await recordQaAudit(projectId, req.user!.uid, 'Submitted quality assessment review', decision.id, {
        paperId,
        totalScore: decision.score,
      });
      res.status(201).json({ success: true, data: decision });
    } catch (error) {
      next(error);
    }
  };

  getAssessments = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const decisions = await this.qualityService.listDecisions(projectId, paperId, {
        userId: req.user!.uid,
        isOwner: req.projectContext?.role === 'OWNER',
      });
      res.status(200).json({ success: true, data: decisions });
    } catch (error) {
      next(error);
    }
  };
}
