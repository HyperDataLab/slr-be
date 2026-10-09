import { env } from '../../config/env.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { PdfProcessingError } from './grobid.errors.js';

/** PDF files may carry up to 1024 bytes of junk before the header (PDF spec). */
export function assertPdfBuffer(buffer: Buffer, maxBytes = env.PDF_PROCESSING_MAX_BYTES): void {
  if (!buffer || buffer.length === 0) {
    throw new PdfProcessingError('INVALID_PDF', 'The PDF file is empty');
  }
  if (buffer.length > maxBytes) {
    throw new PdfProcessingError('INVALID_PDF', `The PDF file exceeds the ${maxBytes} byte limit`);
  }
  if (buffer.subarray(0, 1024).indexOf('%PDF-') === -1) {
    throw new PdfProcessingError('INVALID_PDF', 'The file is not a valid PDF document');
  }
}

/** Request-time validation for proxy uploads: rejects before anything is sent to Cloudinary. */
export function assertUploadablePdf(buffer: Buffer): void {
  try {
    assertPdfBuffer(buffer);
  } catch (error) {
    if (error instanceof PdfProcessingError) throw new BadRequestError(error.message, 'INVALID_PDF');
    throw error;
  }
}
