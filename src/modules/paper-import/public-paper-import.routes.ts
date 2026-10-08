import { Router, type NextFunction, type Request, type Response } from 'express';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { paperImportUpload } from '../../middleware/upload.middleware.js';
import { requirePublicApiKey } from '../../middleware/public-api-key.middleware.js';
import { PaperImportService } from './paper-import.service.js';

const router = Router();
const paperImportService = new PaperImportService();

router.post(
  '/upload-pdf',
  requirePublicApiKey,
  paperImportUpload.single('file'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      const projectId = typeof req.body.projectId === 'string' ? req.body.projectId.trim() : '';

      if (!projectId) {
        throw new BadRequestError('projectId is required', 'PROJECT_ID_REQUIRED');
      }
      if (!file) {
        throw new BadRequestError('A PDF file is required', 'FILE_REQUIRED');
      }
      if (file.mimetype !== 'application/pdf' && !file.originalname.toLowerCase().endsWith('.pdf')) {
        throw new BadRequestError('Only .pdf files are supported', 'INVALID_FILE_TYPE');
      }

      const result = await paperImportService.importPdf(projectId, file);
      return res.status(201).json({
        isSuccess: true,
        data: result,
        message: 'PDF uploaded and imported successfully',
        errors: null,
      });
    } catch (error) {
      return next(error);
    }
  },
);

export default router;
