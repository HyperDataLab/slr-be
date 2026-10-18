import multer from 'multer';
import { env } from '../config/env.js';

// Memory storage to get Buffer directly
const storage = multer.memoryStorage();
export const PAPER_IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const PAPER_PDF_BATCH_MAX_FILE_BYTES = env.PDF_PROCESSING_MAX_BYTES;

export const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB
  },
});

// PDF batch imports use the same server-wide limit as downstream PDF processing.
export const paperPdfBatchUpload = multer({
  storage,
  limits: {
    fileSize: PAPER_PDF_BATCH_MAX_FILE_BYTES,
  },
});

export const paperImportUpload = multer({
  storage,
  limits: {
    fileSize: PAPER_IMPORT_MAX_FILE_BYTES,
  },
});
