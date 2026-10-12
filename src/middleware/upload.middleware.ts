import multer from 'multer';
import { env } from '../config/env.js';

// Memory storage to get Buffer directly
const storage = multer.memoryStorage();

export const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB
  },
});

// Multi-PDF import has no per-file cap of its own; it only honors the server-wide PDF limit
// (PDF_PROCESSING_MAX_BYTES) because uploads are buffered in memory.
export const paperPdfBatchUpload = multer({
  storage,
  limits: {
    fileSize: env.PDF_PROCESSING_MAX_BYTES,
  },
});

export const paperImportUpload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024,
  },
});
