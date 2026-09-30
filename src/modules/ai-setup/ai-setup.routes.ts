import { Router } from 'express';
import { AISetupController } from './ai-setup.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router({ mergeParams: true });
const controller = new AISetupController();

router.use(requireAuth);

router.get('/setup-details', requireProjectRole('VIEWER'), controller.getSetupDetails);
router.put('/setup-details', requireProjectRole('ADMIN'), controller.updateSetup);
router.post('/analyze-topic', requireProjectRole('ADMIN'), controller.analyzeTopic);
router.post('/generate-picoc', requireProjectRole('ADMIN'), controller.generatePicoc);
router.post('/generate-rqs', requireProjectRole('ADMIN'), controller.generateRqs);

export default router;
