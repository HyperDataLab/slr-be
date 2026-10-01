import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { AIService } from './ai.service.js';
import { PapersService } from '../papers/papers.service.js';
import { ProtocolService } from '../protocol/protocol.service.js';

export class AIController {
  private aiService = new AIService();
  private papersService = new PapersService();
  private protocolService = new ProtocolService();

  screenAssistance = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const paper = await this.papersService.getPaper(projectId, paperId);
      const protocol = await this.protocolService.getProtocol(projectId);

      const recommendation = await this.aiService.getScreeningRecommendation(
        { title: paper.title, abstract: paper.abstract },
        {
          researchQuestions: protocol.researchQuestions || [],
          inclusionCriteria: protocol.inclusionCriteria || [],
          exclusionCriteria: protocol.exclusionCriteria || [],
        }
      );

      res.status(200).json({ success: true, isSuccess: true, data: recommendation });
    } catch (error) {
      next(error);
    }
  };
}
