import multer from 'multer';
import { env } from '../config/env.js';
import { AppError } from '../shared/errors/app-error.js';

// Memory storage to get Buffer directly
const storage = multer.memoryStorage();
export const PAPER_IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const PAPER_PDF_BATCH_MAX_FILE_BYTES = env.PDF_PROCESSING_MAX_BYTES;
export const FULLTEXT_PDF_MAX_FILE_BYTES = 1 * 1024 * 1024;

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

const fullTextPdfUpload = multer({
  storage,
  limits: {
    fileSize: FULLTEXT_PDF_MAX_FILE_BYTES,
    files: 1,
  },
});

export const paperFullTextPdfUpload: ReturnType<typeof fullTextPdfUpload.single> = (req, res, next) => {
  fullTextPdfUpload.single('file')(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        return next(new AppError('Full-text PDF must be 1 MB or smaller', 413, 'PDF_TOO_LARGE'));
      }
      if (error.code === 'LIMIT_UNEXPECTED_FILE') {
        return next(new AppError('Upload one PDF file at a time', 400, 'TOO_MANY_FILES'));
      }
    }
    return next(error);
  });
};
