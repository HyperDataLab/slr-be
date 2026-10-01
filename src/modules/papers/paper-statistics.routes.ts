import { Router } from 'express';
import { PaperStatisticsController } from './paper-statistics.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';

const router = Router({ mergeParams: true });
const controller = new PaperStatisticsController();

router.use(requireAuth);

router.get('/overview', controller.getOverview);
router.get('/by-year', controller.getByYear);
router.get('/publication-types', controller.getPublicationTypes);
router.get('/top-journals', controller.getTopJournals);
router.get('/top-conferences', controller.getTopConferences);
router.get('/top-publishers', controller.getTopPublishers);
router.get('/languages', controller.getLanguages);
router.get('/fulltext-status', controller.getFulltextStatus);
router.get('/top-keywords', controller.getTopKeywords);
router.get('/data-quality', controller.getDataQuality);

export default router;
