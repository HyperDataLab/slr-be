import { Router } from 'express';
import { SearchController } from './search.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router({ mergeParams: true });
const controller = new SearchController();

router.use(requireAuth);

router.get('/semantic-scholar', requireProjectRole('REVIEWER'), controller.search);

export default router;
