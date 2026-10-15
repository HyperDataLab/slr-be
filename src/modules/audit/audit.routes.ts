import { Router } from 'express';
import { AuditController } from './audit.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router();
const controller = new AuditController();

router.use(requireAuth);

router.get('/admin', requireGlobalAdmin, controller.getAdminAuditLogs);
router.get('/project-leader/:projectId', requireProjectRole('OWNER'), controller.getProjectLeaderAuditLogs);

export default router;
