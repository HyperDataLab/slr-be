import axios from 'axios';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { SearchResultPaper } from './search.types.js';

const logger = createLogger('SEARCH');

export class SearchService {
  private apiKey = env.SEMANTIC_SCHOLAR_API_KEY;

  async searchSemanticScholar(
    query: string,
    limit = 20,
    offset = 0
  ): Promise<{ total: number; data: SearchResultPaper[] }> {
    const url = env.SEMANTIC_SCHOLAR_BASE_URL;

    try {
      const headers: Record<string, string> = {};
      if (this.apiKey) {
        headers['x-api-key'] = this.apiKey;
      }

      const response = await axios.get(url, {
        params: {
          query,
          limit,
          offset,
          fields: 'title,abstract,authors,year,externalIds,citationCount,url',
        },
        headers,
        timeout: 15000,
      });

      const papers: SearchResultPaper[] = (response.data.data || []).map((item: any) => ({
        paperId: item.paperId,
        title: item.title,
        abstract: item.abstract,
        year: item.year,
        authors: (item.authors || []).map((a: any) => a.name),
        doi: item.externalIds?.DOI,
        url: item.url,
        citationCount: item.citationCount,
      }));

      return {
        total: response.data.total || papers.length,
        data: papers,
      };
    } catch (error) {
      logger.error({ err: error }, 'Semantic Scholar search failed');
      return { total: 0, data: [] };
    }
  }
}
