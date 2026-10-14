import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { SynthesisController } from './synthesis.controller.js';
import {
  addEvidenceSchema,
  createThemeSchema,
  saveFindingSchema,
  updateThemeSchema,
  upsertStrategySchema,
} from './synthesis.schemas.js';

/**
 * Project-scoped Synthesis API. Any member reads. OWNER runs the phase; LECTURER (and OWNER) does the
 * synthesis work: themes, evidence, findings and the strategy.
 */
const router = Router({ mergeParams: true });
const controller = new SynthesisController();

router.use(requireAuth);

router.get('/workspace', requireProjectRole('MEMBER'), controller.getWorkspace);
router.get('/source-data', requireProjectRole('MEMBER'), controller.listSourceData);
router.post('/start', requireProjectRole('OWNER'), controller.start);
router.post('/complete', requireProjectRole('OWNER'), controller.complete);

router.get('/themes', requireProjectRole('MEMBER'), controller.listThemes);
router.post('/themes', requireProjectRole('LECTURER'), validate(createThemeSchema), controller.createTheme);
router.put('/themes/:themeId', requireProjectRole('LECTURER'), validate(updateThemeSchema), controller.updateTheme);
router.delete('/themes/:themeId', requireProjectRole('LECTURER'), controller.deleteTheme);
router.post('/themes/:themeId/evidence', requireProjectRole('LECTURER'), validate(addEvidenceSchema), controller.addEvidence);
router.delete('/themes/:themeId/evidence/:evidenceId', requireProjectRole('LECTURER'), controller.removeEvidence);

router.get('/findings', requireProjectRole('MEMBER'), controller.listFindings);
router.put('/findings/:researchQuestionId', requireProjectRole('LECTURER'), validate(saveFindingSchema), controller.saveFinding);

router.get('/strategies', requireProjectRole('MEMBER'), controller.listStrategies);
router.post('/strategies/upsert', requireProjectRole('LECTURER'), validate(upsertStrategySchema), controller.upsertStrategy);

export default router;
