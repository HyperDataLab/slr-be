import { NextFunction, Response, Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { paperImportUpload } from '../../middleware/upload.middleware.js';
import { PaperImportController } from './paper-import.controller.js';
import { crossrefImportSchema, crossrefSearchSchema, doiImportSchema } from './paper-import.schemas.js';

const router = Router();
export const worksRouter = Router();
const controller = new PaperImportController();

const requireBodyProjectRole = (requiredRole: 'LECTURER') => {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const projectId = req.body?.projectId;
    if (typeof projectId !== 'string' || !projectId.trim()) {
      return next(new BadRequestError('projectId is required', 'PROJECT_ID_REQUIRED'));
    }

    req.params.projectId = projectId;
    return requireProjectRole(requiredRole)(req, res, next);
  };
};

router.use(requireAuth);
router.post('/import/ris', paperImportUpload.single('file'), requireBodyProjectRole('LECTURER'), controller.importRisFile);
router.post('/import/bibtex', paperImportUpload.single('file'), requireBodyProjectRole('LECTURER'), controller.importBibTexFile);
router.post('/import/pdf', paperImportUpload.single('file'), requireBodyProjectRole('LECTURER'), controller.importPdfFile);
router.post('/import/doi', validate(doiImportSchema), requireBodyProjectRole('LECTURER'), controller.importByDoi);
router.post('/import/cross-ref', validate(crossrefImportSchema), requireBodyProjectRole('LECTURER'), controller.importFromCrossref);

worksRouter.use(requireAuth);
worksRouter.get('/', validate(crossrefSearchSchema), controller.searchWorks);
worksRouter.get('/:doi(*)', controller.getWorkDetail);

export default router;
