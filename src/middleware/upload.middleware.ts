import multer from 'multer';

// Memory storage to get Buffer directly
const storage = multer.memoryStorage();

export const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB
  },
});

export const paperImportUpload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024,
  },
});
