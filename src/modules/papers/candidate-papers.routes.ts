import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { CandidatePapersController } from './candidate-papers.controller.js';

const router = Router();
const controller = new CandidatePapersController();

router.use(requireAuth);

router.get('/', controller.getCandidatesByReviewProcess);
router.post('/select', controller.selectCandidates);
router.post('/reject', controller.rejectCandidates);

export const paperCandidateRouter = Router({ mergeParams: true });
paperCandidateRouter.use(requireAuth);
paperCandidateRouter.get('/:paperId/candidates', controller.getCandidatesByPaperId);
paperCandidateRouter.get('/:paperId/extract-references/:jobId', controller.getReferenceExtractionStatus);
paperCandidateRouter.get('/:paperId/extract-references/:jobId/events', controller.streamReferenceExtractionStatus);
paperCandidateRouter.post('/:paperId/extract-references', controller.extractReferences);

export default router;
