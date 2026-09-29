import { Router } from 'express';
import { UsersController } from './users.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { syncUserSchema } from './users.schemas.js';

const router = Router();
const controller = new UsersController();

// All user routes require authentication
router.use(requireAuth);

router.get('/', controller.list);
router.get('/search', controller.search);
router.post('/sync', validate(syncUserSchema), controller.sync);
router.get('/me', controller.getMe);
router.patch('/:userId/status', controller.updateStatus);

export default router;

