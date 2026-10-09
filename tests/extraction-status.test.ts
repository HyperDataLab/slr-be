import { describe, expect, it } from 'vitest';
import { toExtractionStatus } from '../src/modules/pdf-processing/extraction-status.js';

const info = (status: 'COMPLETED' | 'PARTIAL') => ({
  status,
  provider: 'GROBID' as const,
  endpoint: 'processFulltextDocument' as const,
  extractedAt: '2026-10-09T00:00:00.000Z',
  sectionCount: 1,
  referenceCount: 0,
  figureCount: 0,
});

describe('toExtractionStatus', () => {
  it('returns null without a PDF', () => {
    expect(toExtractionStatus(undefined)).toBeNull();
    expect(toExtractionStatus(null)).toBeNull();
  });

  it('maps pending and processing to pending', () => {
    for (const processingStatus of ['PENDING', 'PROCESSING'] as const) {
      expect(toExtractionStatus({ processingStatus })).toMatchObject({
        requested: true, provider: 'GROBID', status: 'pending', message: 'Full-text extraction in progress', retryToken: null,
      });
    }
  });

  it('maps completed results to succeeded or partial', () => {
    expect(toExtractionStatus({ processingStatus: 'COMPLETED', fullText: info('COMPLETED') })?.status).toBe('succeeded');
    expect(toExtractionStatus({ processingStatus: 'COMPLETED', fullText: info('PARTIAL') })?.status).toBe('partial');
  });

  it('keeps legacy completed PDFs without full text unreported', () => {
    expect(toExtractionStatus({ processingStatus: 'COMPLETED' })).toBeNull();
  });

  it('maps failures with their message', () => {
    expect(toExtractionStatus({
      processingStatus: 'FAILED',
      processingError: { code: 'GROBID_BUSY', message: 'GROBID is busy' },
    })).toMatchObject({ status: 'failed', message: 'GROBID is busy' });
  });
});
