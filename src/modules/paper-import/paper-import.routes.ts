import { NextFunction, Response, Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { paperImportUpload, paperPdfBatchUpload } from '../../middleware/upload.middleware.js';
import multer from 'multer';
import { PaperImportController } from './paper-import.controller.js';
import { MAX_PDF_BATCH_FILES } from './paper-import.service.js';
import { env } from '../../config/env.js';
import { crossrefImportSchema, crossrefSearchSchema, doiImportSchema } from './paper-import.schemas.js';

const router = Router();
export const worksRouter = Router();
const controller = new PaperImportController();

const requireBodyProjectRole = (requiredRole: 'OWNER') => {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const projectId = req.body?.projectId;
    if (typeof projectId !== 'string' || !projectId.trim()) {
      return next(new BadRequestError('projectId is required', 'PROJECT_ID_REQUIRED'));
    }

    req.params.projectId = projectId;
    return requireProjectRole(requiredRole)(req, res, next);
  };
};

// Wraps multer so upload limit violations surface as 400s instead of generic 500s.
const pdfBatchUpload = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  paperPdfBatchUpload.array('files', MAX_PDF_BATCH_FILES)(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      // multer reports exceeding the array maxCount as LIMIT_UNEXPECTED_FILE on the same field.
      if (error.code === 'LIMIT_FILE_COUNT' || (error.code === 'LIMIT_UNEXPECTED_FILE' && error.field === 'files')) {
        return next(new BadRequestError(`You can import at most ${MAX_PDF_BATCH_FILES} PDF files at once`, 'TOO_MANY_FILES'));
      }
      if (error.code === 'LIMIT_FILE_SIZE') {
        return next(new BadRequestError(`Each PDF file must be ${Math.floor(env.PDF_PROCESSING_MAX_BYTES / 1024 / 1024)}MB or smaller`, 'FILE_TOO_LARGE'));
      }
      return next(new BadRequestError(error.message, 'INVALID_UPLOAD'));
    }
    return next(error as Error | undefined);
  });
};

router.use(requireAuth);
router.post('/import/ris', paperImportUpload.single('file'), requireBodyProjectRole('OWNER'), controller.importRisFile);
router.post('/import/bibtex', paperImportUpload.single('file'), requireBodyProjectRole('OWNER'), controller.importBibTexFile);
router.post('/import/pdf/upload-signature', requireBodyProjectRole('OWNER'), controller.createPdfUploadSignature);
router.post('/import/pdf/batch/finalize', requireBodyProjectRole('OWNER'), controller.finalizeDirectPdfBatch);
router.post('/import/pdf', paperImportUpload.single('file'), requireBodyProjectRole('OWNER'), controller.importPdfFile);
router.post('/import/pdf/batch', pdfBatchUpload, requireBodyProjectRole('OWNER'), controller.importPdfFiles);
router.post('/import/doi', validate(doiImportSchema), requireBodyProjectRole('OWNER'), controller.importByDoi);
router.post('/import/cross-ref', validate(crossrefImportSchema), requireBodyProjectRole('OWNER'), controller.importFromCrossref);

worksRouter.use(requireAuth);
worksRouter.get('/', validate(crossrefSearchSchema), controller.searchWorks);
worksRouter.get('/:doi(*)', controller.getWorkDetail);

export default router;
