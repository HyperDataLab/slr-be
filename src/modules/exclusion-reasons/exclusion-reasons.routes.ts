import { Router } from 'express';
import { ExclusionReasonsController } from './exclusion-reasons.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';

const router = Router();
const controller = new ExclusionReasonsController();

router.use(requireAuth);

router.get('/', controller.getAll);
router.post('/bulk', controller.createBulk);
router.get('/:id', controller.getById);
router.patch('/:id/toggle-active', controller.toggleActive);
router.delete('/:id', controller.delete);

export default router;
