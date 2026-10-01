import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { MasterSourcesController } from './master-sources.controller.js';
import {
  createMasterSourceSchema,
  masterSourceIdSchema,
  updateMasterSourceSchema,
} from './master-sources.schemas.js';

const router = Router();
const controller = new MasterSourcesController();

router.use(requireAuth, requireGlobalAdmin);
router.get('/', controller.getAll);
router.post('/', validate(createMasterSourceSchema), controller.create);
router.get('/:id/usage', validate(masterSourceIdSchema), controller.getUsageCount);
router.patch('/:id/toggle-status', validate(masterSourceIdSchema), controller.toggleStatus);
router.get('/:id', validate(masterSourceIdSchema), controller.getById);
router.put('/:id', validate(updateMasterSourceSchema), controller.update);
router.delete('/:id', validate(masterSourceIdSchema), controller.delete);

export default router;
