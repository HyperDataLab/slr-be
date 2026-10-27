import axios from 'axios';
import { env } from '../../config/env.js';
import { PdfProcessingError } from '../grobid/grobid.errors.js';
import { paperPdfDeliveryUrl } from '../papers/paper-assets.js';

export const PDF_DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_REDIRECTS = 3;

/** Downloads a stored paper PDF. Failures are `PdfProcessingError`s the caller can retry or report. */
export async function downloadPaperPdf(publicId: string, deliveryType = 'upload'): Promise<Buffer> {
  try {
    const response = await axios.get<ArrayBuffer>(paperPdfDeliveryUrl(publicId, deliveryType), {
      responseType: 'arraybuffer',
      timeout: PDF_DOWNLOAD_TIMEOUT_MS,
      maxContentLength: env.PDF_PROCESSING_MAX_BYTES,
      maxRedirects: MAX_REDIRECTS,
    });
    return Buffer.from(response.data);
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    const code = (error as { code?: string })?.code;
    if (status === 404) {
      throw new PdfProcessingError('PDF_NOT_FOUND', 'The uploaded PDF could not be found in storage', false, { cause: error });
    }
    if (code === 'ERR_FR_MAX_BODY_LENGTH_EXCEEDED' || /maxContentLength/i.test((error as Error)?.message || '')) {
      throw new PdfProcessingError('INVALID_PDF', 'The PDF file exceeds the size limit', false, { cause: error });
    }
    throw new PdfProcessingError('PDF_DOWNLOAD_FAILED', 'Could not download the PDF from storage', true, { cause: error });
  }
}
