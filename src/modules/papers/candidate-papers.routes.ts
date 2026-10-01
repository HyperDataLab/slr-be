import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { CandidatePapersController } from './candidate-papers.controller.js';

const router = Router();
const controller = new CandidatePapersController();

router.use(requireAuth);

router.get('/', controller.getCandidates);
router.post('/select', controller.selectCandidates);
router.post('/reject', controller.rejectCandidates);

export default router;
