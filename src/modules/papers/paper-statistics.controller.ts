import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PaperStatisticsService, PaperStatisticsFilter } from './paper-statistics.service.js';

export class PaperStatisticsController {
  private service = new PaperStatisticsService();

  private extractFilter(req: AuthenticatedRequest): PaperStatisticsFilter {
    const yearFrom = req.query.yearFrom ? Number(req.query.yearFrom) : undefined;
    const yearTo = req.query.yearTo ? Number(req.query.yearTo) : undefined;
    const source = req.query.source ? String(req.query.source).trim() : undefined;
    return { yearFrom, yearTo, source };
  }

  getOverview = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getOverview(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Success', errors: [], data });
    } catch (error) {
      next(error);
    }
  };

  getByYear = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getByYear(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Success', errors: [], data });
    } catch (error) {
      next(error);
    }
  };

  getPublicationTypes = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getPublicationTypes(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Success', errors: [], data });
    } catch (error) {
      next(error);
    }
  };

  getTopJournals = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const top = req.query.top ? Number(req.query.top) : 10;
      const data = await this.service.getTopJournals(req.params.projectId, this.extractFilter(req), top);
      res.status(200).json({ isSuccess: true, success: true, message: 'Success', errors: [], data });
    } catch (error) {
      next(error);
    }
  };

  getTopConferences = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const top = req.query.top ? Number(req.query.top) : 10;
      const data = await this.service.getTopConferences(req.params.projectId, this.extractFilter(req), top);
      res.status(200).json({ isSuccess: true, success: true, message: 'Success', errors: [], data });
    } catch (error) {
      next(error);
    }
  };

  getTopPublishers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const top = req.query.top ? Number(req.query.top) : 10;
      const data = await this.service.getTopPublishers(req.params.projectId, this.extractFilter(req), top);
      res.status(200).json({ isSuccess: true, success: true, message: 'Success', errors: [], data });
    } catch (error) {
      next(error);
    }
  };

  getLanguages = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getLanguages(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Success', errors: [], data });
    } catch (error) {
      next(error);
    }
  };

  getFulltextStatus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getFulltextStatus(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Success', errors: [], data });
    } catch (error) {
      next(error);
    }
  };

  getTopKeywords = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const top = req.query.top ? Number(req.query.top) : 20;
      const data = await this.service.getTopKeywords(req.params.projectId, this.extractFilter(req), top);
      res.status(200).json({ isSuccess: true, success: true, message: 'Success', errors: [], data });
    } catch (error) {
      next(error);
    }
  };

  getDataQuality = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getDataQuality(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Success', errors: [], data });
    } catch (error) {
      next(error);
    }
  };
}
