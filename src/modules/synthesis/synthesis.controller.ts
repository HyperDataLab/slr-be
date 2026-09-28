import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { SynthesisService } from './synthesis.service.js';

export class SynthesisController {
  private synthesisService = new SynthesisService();

  createTheme = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const theme = await this.synthesisService.createTheme(projectId, req.body);
      res.status(201).json({ success: true, data: theme });
    } catch (error) {
      next(error);
    }
  };

  listThemes = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const themes = await this.synthesisService.listThemes(projectId);
      res.status(200).json({ success: true, data: themes });
    } catch (error) {
      next(error);
    }
  };

  addEvidence = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, themeId } = req.params;
      const updated = await this.synthesisService.addEvidence(projectId, themeId, req.body);
      res.status(201).json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  };
}
