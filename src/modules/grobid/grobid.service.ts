import axios from 'axios';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export interface ParsedGrobidHeader {
  title?: string;
  abstract?: string;
  authors?: string[];
  doi?: string;
}

export class GrobidService {
  private baseUrl = env.GROBID_URL;

  async processHeader(pdfBuffer: Buffer): Promise<ParsedGrobidHeader | null> {
    try {
      const formData = new FormData();
      const blob = new Blob([pdfBuffer], { type: 'application/pdf' });
      formData.append('input', blob, 'paper.pdf');
      formData.append('consolidateHeader', '0');

      const response = await axios.post(`${this.baseUrl}/api/processHeaderDocument`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
        timeout: env.GROBID_TIMEOUT_MS || 8000,
      });

      const teiXml = response.data as string;
      return this.parseTeiHeader(teiXml);
    } catch (error) {
      logger.error({ err: error }, 'GROBID header extraction failed');
      return null;
    }
  }

  private parseTeiHeader(teiXml: string): ParsedGrobidHeader {
    // Basic regex-based extraction from TEI XML or return raw string
    const titleMatch = teiXml.match(/<title[^>]*>(.*?)<\/title>/);
    const abstractMatch = teiXml.match(/<abstract[^>]*>(.*?)<\/abstract>/s);
    const doiMatch = teiXml.match(/<idno type="DOI">(.*?)<\/idno>/);

    return {
      title: titleMatch ? titleMatch[1].trim() : undefined,
      abstract: abstractMatch ? abstractMatch[1].replace(/<[^>]+>/g, '').trim() : undefined,
      doi: doiMatch ? doiMatch[1].trim() : undefined,
    };
  }
}
