import { Router, type NextFunction, type Response } from 'express';
import { UsersController } from './users.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { syncUserSchema } from './users.schemas.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';

const router = Router();
const controller = new UsersController();

const requireProjectOwnerForSearch = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
  if (!projectId) {
    return next(new BadRequestError('projectId is required to search project members', 'PROJECT_ID_REQUIRED'));
  }

  req.params.projectId = projectId;
  return requireProjectRole('OWNER')(req, res, next);
};

// All user routes require authentication
router.use(requireAuth);

router.post('/sync', validate(syncUserSchema), controller.sync);
router.get('/me', controller.getMe);
router.get('/search', requireProjectOwnerForSearch, controller.search);
// Managing accounts is for global admins. A profile can also be edited by its owner (checked in the controller).
router.get('/export/excel', requireGlobalAdmin, controller.exportExcel);
router.put('/:userId/profile', controller.updateProfile);
router.patch('/:userId/status', requireGlobalAdmin, controller.toggleStatus);
router.get('/', requireGlobalAdmin, controller.list);

export default router;
