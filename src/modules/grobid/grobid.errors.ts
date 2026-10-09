export type GrobidErrorCode =
  | 'INVALID_PDF'
  | 'GROBID_BAD_REQUEST'
  | 'GROBID_PROCESSING_FAILED'
  | 'GROBID_BUSY'
  | 'GROBID_UNAVAILABLE'
  | 'GROBID_TIMEOUT'
  | 'GROBID_EMPTY_RESPONSE'
  | 'MALFORMED_TEI'
  | 'PDF_DOWNLOAD_FAILED'
  | 'PDF_NOT_FOUND'
  | 'INTERNAL';

export const RETRYABLE_GROBID_ERRORS: ReadonlySet<GrobidErrorCode> = new Set<GrobidErrorCode>([
  'GROBID_BUSY',
  'GROBID_UNAVAILABLE',
  'GROBID_TIMEOUT',
  'PDF_DOWNLOAD_FAILED',
]);

export class PdfProcessingError extends Error {
  constructor(
    public readonly code: GrobidErrorCode,
    message: string,
    public readonly retryable: boolean = RETRYABLE_GROBID_ERRORS.has(code),
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'PdfProcessingError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
