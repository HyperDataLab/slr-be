import { Router } from 'express';
import { AuditController } from './audit.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';

const router = Router();
const controller = new AuditController();

router.use(requireAuth);

router.get('/admin', controller.getAdminAuditLogs);
router.get('/project-leader/:projectId', controller.getProjectLeaderAuditLogs);

export default router;
