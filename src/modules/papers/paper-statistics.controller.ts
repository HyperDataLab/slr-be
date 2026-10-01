import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PaperStatisticsService } from './paper-statistics.service.js';
import { PaperStatisticsFilter } from './paper-statistics.types.js';

export class PaperStatisticsController {
  private service = new PaperStatisticsService();

  private extractFilter(req: AuthenticatedRequest): PaperStatisticsFilter {
    return {
      yearFrom: req.query.yearFrom ? Number(req.query.yearFrom) : undefined,
      yearTo: req.query.yearTo ? Number(req.query.yearTo) : undefined,
      source: req.query.source ? String(req.query.source).trim() : undefined,
    };
  }

  getOverview = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getOverview(req.params.projectId, this.extractFilter(req));
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Overview statistics retrieved successfully',
        data,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getByYear = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getByYear(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Papers by year retrieved successfully', data, errors: null });
    } catch (error) {
      next(error);
    }
  };

  getPublicationTypes = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getPublicationTypes(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Publication types retrieved successfully', data, errors: null });
    } catch (error) {
      next(error);
    }
  };

  getTopJournals = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const top = req.query.top ? Number(req.query.top) : 10;
      const data = await this.service.getTopJournals(req.params.projectId, this.extractFilter(req), top);
      res.status(200).json({ isSuccess: true, success: true, message: 'Top journals retrieved successfully', data, errors: null });
    } catch (error) {
      next(error);
    }
  };

  getTopConferences = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const top = req.query.top ? Number(req.query.top) : 10;
      const data = await this.service.getTopConferences(req.params.projectId, this.extractFilter(req), top);
      res.status(200).json({ isSuccess: true, success: true, message: 'Top conferences retrieved successfully', data, errors: null });
    } catch (error) {
      next(error);
    }
  };

  getTopPublishers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const top = req.query.top ? Number(req.query.top) : 10;
      const data = await this.service.getTopPublishers(req.params.projectId, this.extractFilter(req), top);
      res.status(200).json({ isSuccess: true, success: true, message: 'Top publishers retrieved successfully', data, errors: null });
    } catch (error) {
      next(error);
    }
  };

  getLanguages = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getLanguages(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Languages retrieved successfully', data, errors: null });
    } catch (error) {
      next(error);
    }
  };

  getFulltextStatus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getFulltextStatus(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Fulltext status retrieved successfully', data, errors: null });
    } catch (error) {
      next(error);
    }
  };

  getTopKeywords = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const top = req.query.top ? Number(req.query.top) : 20;
      const data = await this.service.getTopKeywords(req.params.projectId, this.extractFilter(req), top);
      res.status(200).json({ isSuccess: true, success: true, message: 'Top keywords retrieved successfully', data, errors: null });
    } catch (error) {
      next(error);
    }
  };

  getDataQuality = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getDataQuality(req.params.projectId, this.extractFilter(req));
      res.status(200).json({ isSuccess: true, success: true, message: 'Data quality metrics retrieved successfully', data, errors: null });
    } catch (error) {
      next(error);
    }
  };
}
