import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { StudySelectionController } from './study-selection.controller.js';

const router = Router();
const controller = new StudySelectionController();

router.use(requireAuth);
router.get('/process/:processId', controller.getEmptyCriteria);

export default router;
