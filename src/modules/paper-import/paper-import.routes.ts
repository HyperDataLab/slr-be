import { NextFunction, Response, Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { PAPER_PDF_BATCH_MAX_FILE_BYTES, paperImportUpload, paperPdfBatchUpload } from '../../middleware/upload.middleware.js';
import multer from 'multer';
import { PaperImportController } from './paper-import.controller.js';
import { MAX_PDF_BATCH_FILES } from './paper-import.service.js';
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

// Multipart parsers must run only after the project owner has been authorized.
// Browsers send FormData projectId in the query so it is available before parsing.
const requireUploadProjectRole = (requiredRole: 'OWNER') => {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const queryProjectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
    const headerProjectId = req.get('x-project-id')?.trim() || '';
    if (queryProjectId && headerProjectId && queryProjectId !== headerProjectId) {
      return next(new BadRequestError('Conflicting projectId values', 'PROJECT_ID_MISMATCH'));
    }
    const projectId = queryProjectId || headerProjectId;
    if (!projectId) {
      return next(new BadRequestError('projectId is required in the query or x-project-id header', 'PROJECT_ID_REQUIRED'));
    }

    req.params.projectId = projectId;
    return requireProjectRole(requiredRole)(req, res, next);
  };
};

const requireMatchingUploadProjectId = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const bodyProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
  if (!bodyProjectId || bodyProjectId !== req.params.projectId) {
    return next(new BadRequestError('Multipart projectId must match the authorized project', 'PROJECT_ID_MISMATCH'));
  }
  return next();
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
        return next(new BadRequestError(`Each PDF file must be ${Math.floor(PAPER_PDF_BATCH_MAX_FILE_BYTES / 1024 / 1024)}MB or smaller`, 'FILE_TOO_LARGE'));
      }
      return next(new BadRequestError(error.message, 'INVALID_UPLOAD'));
    }
    return next(error as Error | undefined);
  });
};

router.use(requireAuth);
router.post('/import/ris', requireUploadProjectRole('OWNER'), paperImportUpload.single('file'), requireMatchingUploadProjectId, controller.importRisFile);
router.post('/import/bibtex', requireUploadProjectRole('OWNER'), paperImportUpload.single('file'), requireMatchingUploadProjectId, controller.importBibTexFile);
router.post('/import/pdf/upload-signature', requireBodyProjectRole('OWNER'), controller.createPdfUploadSignature);
router.post('/import/pdf/batch/finalize', requireBodyProjectRole('OWNER'), controller.finalizeDirectPdfBatch);
router.post('/import/pdf', requireUploadProjectRole('OWNER'), paperImportUpload.single('file'), requireMatchingUploadProjectId, controller.importPdfFile);
router.post('/import/pdf/batch', requireUploadProjectRole('OWNER'), pdfBatchUpload, requireMatchingUploadProjectId, controller.importPdfFiles);
router.post('/import/doi', validate(doiImportSchema), requireBodyProjectRole('OWNER'), controller.importByDoi);
router.post('/import/cross-ref', validate(crossrefImportSchema), requireBodyProjectRole('OWNER'), controller.importFromCrossref);

worksRouter.use(requireAuth);
worksRouter.get('/', validate(crossrefSearchSchema), controller.searchWorks);
worksRouter.get('/:doi(*)', controller.getWorkDetail);

export default router;
