import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { AISetupService } from './ai-setup.service.js';

export class AISetupController {
  private aiSetupService = new AISetupService();

  getSetupDetails = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const details = await this.aiSetupService.getSetupDetails(projectId);
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: details,
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  updateSetup = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      await this.aiSetupService.updateSetup(projectId, req.body);
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: null,
        message: 'Setup details updated successfully',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  analyzeTopic = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.aiSetupService.analyzeTopic(req.body);
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: result,
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  generatePicoc = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.aiSetupService.generatePicoc(req.body);
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: result,
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  generateRqs = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.aiSetupService.generateRqs(req.body);
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: result,
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  suggestExtractionFields = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.aiSetupService.suggestExtractionFields(req.body);
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: result,
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };
}
