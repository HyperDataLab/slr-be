import { Router } from 'express';
import { PapersController } from './papers.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import {
  createPaperSchema,
  importPapersBatchSchema,
  listPapersQuerySchema,
} from './papers.schemas.js';

import paperStatisticsRoutes from './paper-statistics.routes.js';
import { upload } from '../../middleware/upload.middleware.js';

const router = Router({ mergeParams: true });
const controller = new PapersController();

router.use(requireAuth);

router.get('/', requireProjectRole('MEMBER'), validate(listPapersQuerySchema), controller.list);
router.post('/', requireProjectRole('LECTURER'), validate(createPaperSchema), controller.create);
router.post('/import', requireProjectRole('LECTURER'), validate(importPapersBatchSchema), controller.importBatch);

// Paper statistics routes (before :paperId wildcard)
router.use('/', paperStatisticsRoutes);

router.get('/:paperId', requireProjectRole('MEMBER'), controller.getById);
router.post('/:paperId/pdf', requireProjectRole('LECTURER'), upload.single('file'), controller.uploadPdf);
router.delete('/:paperId', requireProjectRole('OWNER'), controller.delete);

export default router;
