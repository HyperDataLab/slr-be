import { Router } from 'express';
import { DeduplicationController } from './deduplication.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router({ mergeParams: true });
export const duplicatePairsRouter = Router({ mergeParams: true });
const controller = new DeduplicationController();

router.use(requireAuth);

duplicatePairsRouter.use(requireAuth);
duplicatePairsRouter.get('/duplicate-pairs', requireProjectRole('MEMBER'), controller.listPairs);
duplicatePairsRouter.patch('/duplicate-pairs/:pairId/resolve', requireProjectRole('LECTURER'), controller.resolvePair);
router.post('/run', requireProjectRole('LECTURER'), controller.run);

export default router;
