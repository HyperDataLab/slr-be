import { Router } from 'express';
import { ExclusionReasonsController } from './exclusion-reasons.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';

const router = Router();
const controller = new ExclusionReasonsController();

router.use(requireAuth);

// The library is shared by every project: anyone signed in reads it, only global admins change it.
router.get('/', controller.getAll);
router.post('/bulk', requireGlobalAdmin, controller.createBulk);
router.get('/:id', controller.getById);
router.patch('/:id/toggle-active', requireGlobalAdmin, controller.toggleActive);
router.delete('/:id', requireGlobalAdmin, controller.delete);

export default router;
