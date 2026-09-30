import { Router } from 'express';
import { UsersController } from './users.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { syncUserSchema } from './users.schemas.js';

const router = Router();
const controller = new UsersController();

// All user routes require authentication
router.use(requireAuth);

router.post('/sync', validate(syncUserSchema), controller.sync);
router.get('/me', controller.getMe);
router.get('/search', controller.search);
router.get('/export/excel', controller.exportExcel);
router.put('/:userId/profile', controller.updateProfile);
router.patch('/:userId/status', controller.toggleStatus);
router.get('/', controller.list);

export default router;
