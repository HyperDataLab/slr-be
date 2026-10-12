import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { SelectionCriteriaController } from './selection-criteria.controller.js';
import { processIdSchema, saveSelectionCriteriaSchema } from './selection-criteria.schemas.js';

const router = Router();
const controller = new SelectionCriteriaController();

router.use(requireAuth);
router.get('/process/:processId', validate(processIdSchema), controller.getByProcessId);
router.post('/generate-ai/:processId', validate(processIdSchema), controller.generateAi);
router.post('/save-ai-result', validate(saveSelectionCriteriaSchema), controller.save);

export default router;
