import { Router } from 'express';
import { MasterSourcesController } from './master-sources.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';

const router = Router();
const controller = new MasterSourcesController();

router.use(requireAuth);

router.get('/', controller.getAll);
router.post('/', controller.create);
router.get('/:id', controller.getById);
router.put('/:id', controller.update);
router.delete('/:id', controller.delete);
router.patch('/:id/toggle-status', controller.toggleStatus);
router.get('/:id/usage', controller.getUsageCount);

export default router;
