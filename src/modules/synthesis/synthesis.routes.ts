import { Router } from 'express';
import { SynthesisController } from './synthesis.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { createThemeSchema, addEvidenceSchema } from './synthesis.schemas.js';

const router = Router({ mergeParams: true });
const controller = new SynthesisController();

router.use(requireAuth);

router.get('/themes', requireProjectRole('VIEWER'), controller.listThemes);
router.post('/themes', requireProjectRole('REVIEWER'), validate(createThemeSchema), controller.createTheme);
router.post('/themes/:themeId/evidence', requireProjectRole('REVIEWER'), validate(addEvidenceSchema), controller.addEvidence);

export default router;
