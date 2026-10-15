import { Router } from 'express';
import { UsersController } from './users.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { syncUserSchema } from './users.schemas.js';

const router = Router();
const controller = new UsersController();

// All user routes require authentication
router.use(requireAuth);

router.post('/sync', validate(syncUserSchema), controller.sync);
router.get('/me', controller.getMe);
router.get('/search', controller.search);
// Managing accounts is for global admins. A profile can also be edited by its owner (checked in the controller).
router.get('/export/excel', requireGlobalAdmin, controller.exportExcel);
router.put('/:userId/profile', controller.updateProfile);
router.patch('/:userId/status', requireGlobalAdmin, controller.toggleStatus);
router.get('/', requireGlobalAdmin, controller.list);

export default router;
