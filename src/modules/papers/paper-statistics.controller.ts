import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PaperStatisticsService } from './paper-statistics.service.js';
import { PaperStatisticsFilter } from './paper-statistics.types.js';

export class PaperStatisticsController {
  private service = new PaperStatisticsService();

  private getFilter(req: AuthenticatedRequest): PaperStatisticsFilter {
    return {
      yearFrom: req.query.yearFrom ? Number(req.query.yearFrom) : undefined,
      yearTo: req.query.yearTo ? Number(req.query.yearTo) : undefined,
      source: req.query.source ? String(req.query.source) : undefined,
    };
  }

  getOverview = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const filter = this.getFilter(req);
      const data = await this.service.getOverview(projectId, filter);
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
      const { projectId } = req.params;
      const filter = this.getFilter(req);
      const data = await this.service.getByYear(projectId, filter);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Papers by year retrieved successfully',
        data,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getPublicationTypes = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const filter = this.getFilter(req);
      const data = await this.service.getPublicationTypes(projectId, filter);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Publication types retrieved successfully',
        data,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getTopJournals = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const filter = this.getFilter(req);
      const top = req.query.top ? Number(req.query.top) : 10;
      const data = await this.service.getTopJournals(projectId, filter, top);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Top journals retrieved successfully',
        data,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getTopConferences = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const filter = this.getFilter(req);
      const top = req.query.top ? Number(req.query.top) : 10;
      const data = await this.service.getTopConferences(projectId, filter, top);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Top conferences retrieved successfully',
        data,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getTopPublishers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const filter = this.getFilter(req);
      const top = req.query.top ? Number(req.query.top) : 10;
      const data = await this.service.getTopPublishers(projectId, filter, top);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Top publishers retrieved successfully',
        data,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getLanguages = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const filter = this.getFilter(req);
      const data = await this.service.getLanguages(projectId, filter);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Languages retrieved successfully',
        data,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getFulltextStatus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const filter = this.getFilter(req);
      const data = await this.service.getFulltextStatus(projectId, filter);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Fulltext status retrieved successfully',
        data,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getTopKeywords = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const filter = this.getFilter(req);
      const top = req.query.top ? Number(req.query.top) : 20;
      const data = await this.service.getTopKeywords(projectId, filter, top);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Top keywords retrieved successfully',
        data,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getDataQuality = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const filter = this.getFilter(req);
      const data = await this.service.getDataQuality(projectId, filter);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Data quality metrics retrieved successfully',
        data,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };
}
