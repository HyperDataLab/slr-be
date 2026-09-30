import { Router } from 'express';
import { PrismaController } from './prisma.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router({ mergeParams: true });
const controller = new PrismaController();

router.use(requireAuth);

router.get('/', requireProjectRole('VIEWER'), controller.getLive);
router.post('/reports', requireProjectRole('ADMIN'), controller.generateReport);
router.get('/reports', requireProjectRole('VIEWER'), controller.listReports);
router.get('/reports/latest', requireProjectRole('VIEWER'), controller.getLatestReport);
router.get('/reports/:reportId', requireProjectRole('VIEWER'), controller.getReportById);

export default router;
