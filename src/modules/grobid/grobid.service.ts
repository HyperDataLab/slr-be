import axios from 'axios';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { PdfProcessingError } from './grobid.errors.js';
import { assertPdfBuffer } from './pdf-validation.js';

const logger = createLogger('GROBID');

export interface ParsedGrobidHeader {
  title?: string;
  abstract?: string;
  authors?: string[];
  doi?: string;
}

const NETWORK_UNAVAILABLE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET', 'EAI_AGAIN', 'EPIPE']);
const NETWORK_TIMEOUT_CODES = new Set(['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED']);

export class GrobidService {
  private baseUrl = env.GROBID_URL;

  /** Runs GROBID full-text extraction and returns the raw TEI XML. */
  async processFulltext(pdfBuffer: Buffer): Promise<string> {
    assertPdfBuffer(pdfBuffer);

    const formData = new FormData();
    formData.append('input', new Blob([pdfBuffer], { type: 'application/pdf' }), 'paper.pdf');
    formData.append('consolidateHeader', env.GROBID_CONSOLIDATE_HEADER);
    formData.append('consolidateCitations', env.GROBID_CONSOLIDATE_CITATIONS);
    formData.append('includeRawCitations', '1');
    formData.append('includeRawAffiliations', '0');
    formData.append('segmentSentences', '0');

    const startedAt = Date.now();
    let response;
    try {
      // No manual Content-Type: axios must set the multipart boundary itself.
      response = await axios.post<string>(`${this.baseUrl}/api/processFulltextDocument`, formData, {
        responseType: 'text',
        timeout: env.GROBID_FULLTEXT_TIMEOUT_MS,
        maxContentLength: 50 * 1024 * 1024,
        maxBodyLength: Infinity,
        validateStatus: () => true,
      });
    } catch (error) {
      const code = (error as { code?: string })?.code;
      const message = (error as Error)?.message || 'GROBID request failed';
      logger.warn({ err: error, durationMs: Date.now() - startedAt, code }, 'GROBID full-text request failed');
      if (code && NETWORK_TIMEOUT_CODES.has(code) || /timeout/i.test(message)) {
        throw new PdfProcessingError('GROBID_TIMEOUT', 'GROBID full-text request timed out', true, { cause: error });
      }
      if (code && NETWORK_UNAVAILABLE_CODES.has(code)) {
        throw new PdfProcessingError('GROBID_UNAVAILABLE', 'GROBID service is unreachable', true, { cause: error });
      }
      throw new PdfProcessingError('GROBID_UNAVAILABLE', `GROBID request failed: ${message}`, true, { cause: error });
    }

    const body = typeof response.data === 'string' ? response.data : String(response.data ?? '');
    logger.info(
      { status: response.status, durationMs: Date.now() - startedAt, pdfBytes: pdfBuffer.length, teiBytes: body.length },
      'GROBID full-text request finished',
    );

    switch (response.status) {
      case 200:
        break;
      case 204:
        throw new PdfProcessingError('GROBID_EMPTY_RESPONSE', 'GROBID returned no content for this PDF', false);
      case 400:
        throw new PdfProcessingError('GROBID_BAD_REQUEST', 'GROBID rejected the request', false);
      case 500:
        throw new PdfProcessingError('GROBID_PROCESSING_FAILED', 'GROBID could not process this PDF', false);
      case 503:
        throw new PdfProcessingError('GROBID_BUSY', 'GROBID is busy, try again later', true);
      default:
        throw new PdfProcessingError('GROBID_UNAVAILABLE', `GROBID responded with HTTP ${response.status}`, true);
    }

    if (!body.trim()) {
      throw new PdfProcessingError('GROBID_EMPTY_RESPONSE', 'GROBID returned an empty document', false);
    }
    return body;
  }

  async isAlive(): Promise<boolean> {
    try {
      const response = await axios.get(`${this.baseUrl}/api/isalive`, { timeout: 5000, validateStatus: () => true });
      return response.status === 200;
    } catch {
      return false;
    }
  }

  /** GROBID server version for provenance, or null when it cannot be read. Never throws. */
  async getVersion(): Promise<string | null> {
    try {
      const response = await axios.get<{ version?: unknown }>(`${this.baseUrl}/api/version`, { timeout: 5000, validateStatus: () => true });
      const version = response.status === 200 ? response.data?.version : undefined;
      return typeof version === 'string' && version.trim() ? version.trim() : null;
    } catch {
      return null;
    }
  }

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
