import { Router, type Response, type NextFunction } from 'express';
import { UsersController } from './users.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { syncUserSchema } from './users.schemas.js';
import { db } from '../../config/firebase.js';
import { ForbiddenError } from '../../shared/errors/app-error.js';
import { normalizeProjectRole } from '../../middleware/role.middleware.js';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';

const router = Router();
const controller = new UsersController();

// All user routes require authentication
router.use(requireAuth);

const requireUserDirectoryAccess = async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
  try {
    if (req.user?.roles?.includes('ADMIN')) {
      return next();
    }

    const user = req.user;
    if (!user) {
      return next(new ForbiddenError('User authentication is required'));
    }

    const projectId = String(req.query.projectId || '').trim();
    if (!projectId) {
      return next(new ForbiddenError('Project context is required to browse users'));
    }

    const memberDoc = await db
      .collection('projects')
      .doc(projectId)
      .collection('members')
      .doc(user.uid)
      .get();
    const role = memberDoc.exists ? normalizeProjectRole(memberDoc.data()?.role) : null;

    if (role !== 'OWNER') {
      return next(new ForbiddenError('Only project owners can browse users for invitations'));
    }

    return next();
  } catch (error) {
    return next(error);
  }
};

router.post('/sync', validate(syncUserSchema), controller.sync);
router.get('/me', controller.getMe);
router.get('/search', requireUserDirectoryAccess, controller.search);
router.get('/export/excel', controller.exportExcel);
router.put('/:userId/profile', controller.updateProfile);
router.patch('/:userId/status', controller.toggleStatus);
router.get('/', requireUserDirectoryAccess, controller.list);

export default router;
