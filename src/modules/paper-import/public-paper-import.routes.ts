import { Router, type NextFunction, type Request, type Response } from 'express';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { paperImportUpload } from '../../middleware/upload.middleware.js';
import { requirePublicApiKey } from '../../middleware/public-api-key.middleware.js';
import { PaperImportService } from './paper-import.service.js';
import { db } from '../../config/firebase.js';

const router = Router();
const paperImportService = new PaperImportService();


router.get(
  '/projects',
  requirePublicApiKey,
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const snapshot = await db.collection('projects').get();
      const projects = snapshot.docs
        .map((doc) => {
          const data = doc.data() as Record<string, any>;
          return {
            id: doc.id,
            name: data.name || data.title || doc.id,
            description: data.description || '',
            status: data.status || 'ACTIVE',
            createdAt: data.createdAt || null,
          };
        })
        .filter((p) => p.status !== 'ARCHIVED');

      return res.status(200).json({
        isSuccess: true,
        data: projects,
        message: 'Active projects retrieved successfully',
      });
    } catch (error) {
      return next(error);
    }
  },
);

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
