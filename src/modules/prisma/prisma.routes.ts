import { Router } from 'express';
import { PrismaController } from './prisma.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { classifySourceSchema, generateReportSchema } from './prisma.schemas.js';

/** Any member reads and exports. Saving a snapshot is for OWNER and LECTURER; snapshots are never deleted. */
const router = Router({ mergeParams: true });
const controller = new PrismaController();

router.use(requireAuth);

router.get('/', requireProjectRole('MEMBER'), controller.getLive);
router.get('/writing-export.json', requireProjectRole('MEMBER'), controller.exportWritingJson);
router.get('/flow-diagram.docx', requireProjectRole('MEMBER'), controller.exportFlowDiagramDocx);
router.patch('/sources/:sourceId/classification', requireProjectRole('LECTURER'), validate(classifySourceSchema), controller.classifySource);
router.post('/reports', requireProjectRole('LECTURER'), validate(generateReportSchema), controller.generateReport);
router.get('/reports', requireProjectRole('MEMBER'), controller.listReports);
router.get('/reports/latest/docx', requireProjectRole('MEMBER'), controller.exportLatestDocx);
router.get('/reports/latest', requireProjectRole('MEMBER'), controller.getLatestReport);
router.get('/reports/:reportId/docx', requireProjectRole('MEMBER'), controller.exportDocx);
router.get('/reports/:reportId', requireProjectRole('MEMBER'), controller.getReportById);

export default router;
