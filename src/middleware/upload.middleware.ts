import multer from 'multer';

// Memory storage to get Buffer directly
const storage = multer.memoryStorage();
export const PAPER_IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024;

export const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB
  },
});

// Multi-PDF import shares the 10 MB per-file limit used by the other paper-import routes.
export const paperPdfBatchUpload = multer({
  storage,
  limits: {
    fileSize: PAPER_IMPORT_MAX_FILE_BYTES,
  },
});

export const paperImportUpload = multer({
  storage,
  limits: {
    fileSize: PAPER_IMPORT_MAX_FILE_BYTES,
  },
});
