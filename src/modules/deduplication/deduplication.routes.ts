import { Router } from 'express';
import { DeduplicationController } from './deduplication.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router({ mergeParams: true });
const controller = new DeduplicationController();

router.use(requireAuth);

router.post('/run', requireProjectRole('ADMIN'), controller.run);

export default router;
