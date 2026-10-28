import { Router } from 'express';
import { PapersController } from './papers.controller.js';
import { PaperStatisticsController } from './paper-statistics.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import {
  createPaperSchema,
  importPapersBatchSchema,
  listPapersQuerySchema,
} from './papers.schemas.js';

import { paperFullTextPdfUpload } from '../../middleware/upload.middleware.js';

import { CandidatePapersController } from './candidate-papers.controller.js';

const router = Router({ mergeParams: true });
const controller = new PapersController();
const candidateController = new CandidatePapersController();
const statsController = new PaperStatisticsController();

router.use(requireAuth);

router.get('/', requireProjectRole('MEMBER'), validate(listPapersQuerySchema), controller.list);
router.post('/', requireProjectRole('OWNER'), validate(createPaperSchema), controller.create);
router.post('/import', requireProjectRole('OWNER'), validate(importPapersBatchSchema), controller.importBatch);
router.get('/papers-with-candidates', requireProjectRole('MEMBER'), candidateController.getPapersWithCandidates);

// Paper Statistics endpoints
router.get('/overview', requireProjectRole('MEMBER'), statsController.getOverview);
router.get('/by-year', requireProjectRole('MEMBER'), statsController.getByYear);
router.get('/publication-types', requireProjectRole('MEMBER'), statsController.getPublicationTypes);
router.get('/top-journals', requireProjectRole('MEMBER'), statsController.getTopJournals);
router.get('/top-conferences', requireProjectRole('MEMBER'), statsController.getTopConferences);
router.get('/top-publishers', requireProjectRole('MEMBER'), statsController.getTopPublishers);
router.get('/languages', requireProjectRole('MEMBER'), statsController.getLanguages);
router.get('/fulltext-status', requireProjectRole('MEMBER'), statsController.getFulltextStatus);
router.get('/top-keywords', requireProjectRole('MEMBER'), statsController.getTopKeywords);
router.get('/data-quality', requireProjectRole('MEMBER'), statsController.getDataQuality);

router.get('/:paperId/fulltext-markdown', requireProjectRole('MEMBER'), controller.getFullTextMarkdown);
router.get('/:paperId', requireProjectRole('MEMBER'), controller.getById);
router.post('/:paperId/pdf', requireProjectRole('OWNER'), paperFullTextPdfUpload, controller.uploadPdf);
router.delete('/:paperId', requireProjectRole('OWNER'), controller.delete);

export default router;
