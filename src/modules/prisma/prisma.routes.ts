import { Router } from 'express';
import { PrismaController } from './prisma.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router({ mergeParams: true });
const controller = new PrismaController();

router.use(requireAuth);

router.get('/', requireProjectRole('MEMBER'), controller.getLive);
router.post('/reports', requireProjectRole('OWNER'), controller.generateReport);
router.get('/reports', requireProjectRole('MEMBER'), controller.listReports);
router.get('/reports/latest', requireProjectRole('MEMBER'), controller.getLatestReport);
router.get('/reports/:reportId', requireProjectRole('MEMBER'), controller.getReportById);

export default router;
