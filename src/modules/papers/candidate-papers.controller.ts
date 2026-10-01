import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { CandidatePapersService } from './candidate-papers.service.js';

export class CandidatePapersController {
  private service = new CandidatePapersService();

  getPapersWithCandidates = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { projectId } = req.params;
      const { pageNumber, pageSize, searchTerm, year } = req.query;
      const data = await this.service.getPapersWithCandidates(projectId, {
        pageNumber: pageNumber ? Number(pageNumber) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        searchTerm: searchTerm as string | undefined,
        year: year as string | undefined,
      });

      res.status(200).json({
        isSuccess: true,
        success: true,
        data,
        message: 'Papers with candidates retrieved successfully.',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getCandidatesByPaperId = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { paperId } = req.params;
      const { pageNumber, pageSize, searchTerm, status, year } = req.query;
      const data = await this.service.getCandidatesByPaperId(paperId, {
        pageNumber: pageNumber ? Number(pageNumber) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        searchTerm: searchTerm as string | undefined,
        status: status !== undefined ? Number(status) : undefined,
        year: year as string | undefined,
      });

      res.status(200).json({
        isSuccess: true,
        success: true,
        data,
        message: 'Candidate papers retrieved successfully.',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  extractReferences = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const result = await this.service.extractReferences(req.params.paperId);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: result.message,
        data: null,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  selectCandidates = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const userId = req.user?.uid || 'system';
      const result = await this.service.selectCandidates(req.body, userId);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: result.message,
        data: null,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  rejectCandidates = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const userId = req.user?.uid || 'system';
      const result = await this.service.rejectCandidates(req.body, userId);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: result.message,
        data: null,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getCandidatesByReviewProcess = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const processId = String(req.query.processId || req.params.processId || '');
      const { pageNumber, pageSize, searchTerm, status, year } = req.query;
      const data = await this.service.getCandidatesByReviewProcess(processId, {
        pageNumber: pageNumber ? Number(pageNumber) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        searchTerm: searchTerm as string | undefined,
        status: status !== undefined ? Number(status) : undefined,
        year: year as string | undefined,
      });

      res.status(200).json({
        isSuccess: true,
        success: true,
        data,
        message: 'Candidate papers retrieved successfully.',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };
}
