import { Router } from 'express';
import { AIController } from './ai.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router({ mergeParams: true });
const controller = new AIController();

router.use(requireAuth);

router.get('/papers/:paperId/screen-assist', requireProjectRole('REVIEWER'), controller.screenAssistance);
router.post('/papers/:paperId/screen-assist', requireProjectRole('REVIEWER'), controller.screenAssistance);

export default router;
