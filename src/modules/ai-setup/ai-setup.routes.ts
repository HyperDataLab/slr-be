import { Router } from 'express';
import { AISetupController } from './ai-setup.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router({ mergeParams: true });
const controller = new AISetupController();

router.use(requireAuth);

router.get('/setup-details', requireProjectRole('MEMBER'), controller.getSetupDetails);
router.put('/setup-details', requireProjectRole('OWNER'), controller.updateSetup);
router.post('/analyze-topic', requireProjectRole('OWNER'), controller.analyzeTopic);
router.post('/generate-picoc', requireProjectRole('OWNER'), controller.generatePicoc);
router.post('/generate-rqs', requireProjectRole('OWNER'), controller.generateRqs);
router.post('/suggest-extraction-fields', requireProjectRole('OWNER'), controller.suggestExtractionFields);

export default router;
