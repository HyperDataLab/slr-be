import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { SearchService } from './search.service.js';

export class SearchController {
  private searchService = new SearchService();

  search = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { query, limit, offset } = req.query;
      if (!query || typeof query !== 'string') {
        res.status(400).json({ success: false, error: { message: 'Query parameter is required' } });
        return;
      }

      const result = await this.searchService.searchSemanticScholar(
        query,
        limit ? Number(limit) : 20,
        offset ? Number(offset) : 0
      );

      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}
