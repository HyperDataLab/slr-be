import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('axios', () => ({ default: { post: mocks.post, get: mocks.get } }));

import { GrobidService } from '../src/modules/grobid/grobid.service.js';
import { PdfProcessingError } from '../src/modules/grobid/grobid.errors.js';

const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const tei = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader/></TEI>';

async function failure(promise: Promise<unknown>): Promise<PdfProcessingError> {
  try {
    await promise;
  } catch (error) {
    return error as PdfProcessingError;
  }
  throw new Error('expected rejection');
}

describe('GrobidService.processFulltext', () => {
  const service = new GrobidService();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('posts to processFulltextDocument with the expected form fields and returns the TEI', async () => {
    mocks.post.mockResolvedValue({ status: 200, data: tei });

    await expect(service.processFulltext(pdf)).resolves.toBe(tei);

    const [url, form, options] = mocks.post.mock.calls[0];
    expect(url).toMatch(/\/api\/processFulltextDocument$/);
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('input')).toBeInstanceOf(Blob);
    expect(form.get('consolidateHeader')).toBe('1');
    expect(form.get('consolidateCitations')).toBe('0');
    expect(form.get('includeRawCitations')).toBe('1');
    expect(form.get('includeRawAffiliations')).toBe('0');
    expect(form.get('segmentSentences')).toBe('0');
    expect(options.responseType).toBe('text');
    expect(options.timeout).toBe(180000);
    // axios must set the multipart boundary itself
    expect(options.headers?.['Content-Type']).toBeUndefined();
  });

  it.each([
    [204, 'GROBID_EMPTY_RESPONSE', false],
    [400, 'GROBID_BAD_REQUEST', false],
    [500, 'GROBID_PROCESSING_FAILED', false],
    [503, 'GROBID_BUSY', true],
    [502, 'GROBID_UNAVAILABLE', true],
  ])('maps HTTP %i to %s', async (status, code, retryable) => {
    mocks.post.mockResolvedValue({ status, data: '' });
    const error = await failure(service.processFulltext(pdf));
    expect(error).toBeInstanceOf(PdfProcessingError);
    expect(error.code).toBe(code);
    expect(error.retryable).toBe(retryable);
  });

  it('treats a whitespace-only 200 body as empty', async () => {
    mocks.post.mockResolvedValue({ status: 200, data: '  \n ' });
    const error = await failure(service.processFulltext(pdf));
    expect(error.code).toBe('GROBID_EMPTY_RESPONSE');
    expect(error.retryable).toBe(false);
  });

  it.each(['ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET', 'EAI_AGAIN'])('maps %s to GROBID_UNAVAILABLE', async (code) => {
    mocks.post.mockRejectedValue(Object.assign(new Error(code), { code }));
    const error = await failure(service.processFulltext(pdf));
    expect(error.code).toBe('GROBID_UNAVAILABLE');
    expect(error.retryable).toBe(true);
  });

  it.each(['ECONNABORTED', 'ETIMEDOUT'])('maps %s to GROBID_TIMEOUT', async (code) => {
    mocks.post.mockRejectedValue(Object.assign(new Error('boom'), { code }));
    const error = await failure(service.processFulltext(pdf));
    expect(error.code).toBe('GROBID_TIMEOUT');
    expect(error.retryable).toBe(true);
  });

  it('rejects non-PDF, empty and oversized buffers without calling GROBID', async () => {
    for (const buffer of [Buffer.from('hello world'), Buffer.alloc(0)]) {
      const error = await failure(service.processFulltext(buffer));
      expect(error.code).toBe('INVALID_PDF');
      expect(error.retryable).toBe(false);
    }
    const huge = Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(51 * 1024 * 1024)]);
    expect((await failure(service.processFulltext(huge))).code).toBe('INVALID_PDF');
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('accepts a PDF header preceded by junk bytes', async () => {
    mocks.post.mockResolvedValue({ status: 200, data: tei });
    await expect(service.processFulltext(Buffer.concat([Buffer.from('junk\n'), pdf]))).resolves.toBe(tei);
  });

  it('isAlive reflects the health endpoint', async () => {
    mocks.get.mockResolvedValueOnce({ status: 200 });
    await expect(service.isAlive()).resolves.toBe(true);
    mocks.get.mockRejectedValueOnce(new Error('down'));
    await expect(service.isAlive()).resolves.toBe(false);
  });
});
