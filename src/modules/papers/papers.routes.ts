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

import { upload } from '../../middleware/upload.middleware.js';

import { CandidatePapersController } from './candidate-papers.controller.js';

const router = Router({ mergeParams: true });
const controller = new PapersController();
const candidateController = new CandidatePapersController();

router.use(requireAuth);

router.get('/', requireProjectRole('MEMBER'), validate(listPapersQuerySchema), controller.list);
router.post('/', requireProjectRole('LECTURER'), validate(createPaperSchema), controller.create);
router.post('/import', requireProjectRole('LECTURER'), validate(importPapersBatchSchema), controller.importBatch);
router.get('/papers-with-candidates', requireProjectRole('MEMBER'), candidateController.getPapersWithCandidates);
router.get('/:paperId', requireProjectRole('MEMBER'), controller.getById);
router.post('/:paperId/pdf', requireProjectRole('LECTURER'), upload.single('file'), controller.uploadPdf);
router.delete('/:paperId', requireProjectRole('OWNER'), controller.delete);

export default router;
