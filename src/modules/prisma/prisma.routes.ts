import { Router } from 'express';
import { PrismaController } from './prisma.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router({ mergeParams: true });
const controller = new PrismaController();

router.use(requireAuth);

router.get('/', requireProjectRole('MEMBER'), controller.getLive);
router.post('/reports', requireProjectRole('MEMBER'), controller.generateReport);
router.get('/reports', requireProjectRole('MEMBER'), controller.listReports);
router.get('/reports/latest/docx', requireProjectRole('MEMBER'), controller.exportLatestDocx);
router.get('/reports/latest', requireProjectRole('MEMBER'), controller.getLatestReport);
router.get('/reports/:reportId/docx', requireProjectRole('MEMBER'), controller.exportDocx);
router.get('/reports/:reportId', requireProjectRole('MEMBER'), controller.getReportById);
router.post('/reports/cleanup', requireProjectRole('MEMBER'), controller.cleanupReports);

export default router;
