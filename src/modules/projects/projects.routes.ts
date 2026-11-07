import { Router } from 'express';
import { ProjectsController } from './projects.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { upload } from '../../middleware/upload.middleware.js';
import {
  createProjectSchema,
  updateProjectSchema,
  updateDatesSchema,
  addMemberSchema,
  updateMemberRoleSchema,
  createReviewProcessSchema,
} from './projects.schemas.js';

const router = Router();
const controller = new ProjectsController();

router.use(requireAuth);

// Project operations
router.get('/', controller.list);
router.get('/my', controller.list);
router.get('/deleted', controller.listDeleted);
router.get('/export/excel', controller.exportExcel);
router.get('/:projectId/export/slr', requireProjectRole('OWNER'), controller.exportSlrPackage);
// Any authenticated researcher can create a project; the creator becomes its owner.
router.post('/', validate(createProjectSchema), controller.create);
router.post('/from-osf-file', upload.single('file'), controller.createFromOsfFile);
router.get('/:projectId', requireProjectRole('MEMBER'), controller.getById);
router.put('/:projectId', requireProjectRole('OWNER'), validate(updateProjectSchema), controller.update);
router.put('/:projectId/dates', requireProjectRole('OWNER'), validate(updateDatesSchema), controller.updateDates);
router.post('/:projectId/activate', requireProjectRole('OWNER'), controller.activate);
router.post('/:projectId/complete', requireProjectRole('OWNER'), controller.complete);
router.post('/:projectId/archive', requireProjectRole('OWNER'), controller.archive);
router.post('/:projectId/soft-delete', requireProjectRole('OWNER'), controller.softDelete);
router.post('/:projectId/restore', requireProjectRole('OWNER'), controller.restore);
router.delete('/:projectId', requireProjectRole('OWNER'), controller.delete);
router.get('/:projectId/review-processes', requireProjectRole('MEMBER'), controller.getReviewProcesses);
router.post('/:projectId/review-processes', requireProjectRole('OWNER'), validate(createReviewProcessSchema), controller.createReviewProcess);
router.get('/:projectId/picos', requireProjectRole('MEMBER'), controller.getPicocs);
router.get('/:projectId/picocs', requireProjectRole('MEMBER'), controller.getPicocs);
router.get('/:projectId/research-questions', requireProjectRole('MEMBER'), controller.getResearchQuestions);
router.get('/:projectId/search-questions', requireProjectRole('MEMBER'), controller.getResearchQuestions);

// Member operations
router.get('/:projectId/my-membership', controller.getMyMembership);
router.get('/:projectId/members', requireProjectRole('MEMBER'), controller.listMembers);
router.post('/:projectId/members', requireProjectRole('OWNER'), validate(addMemberSchema), controller.addMember);
router.put('/:projectId/members/:userId', requireProjectRole('OWNER'), validate(updateMemberRoleSchema), controller.updateMemberRole);
router.delete('/:projectId/members/:userId', requireProjectRole('OWNER'), controller.removeMember);
router.post('/:projectId/invitations', requireProjectRole('OWNER'), controller.sendInvitations);
router.get('/:projectId/invitations', requireProjectRole('MEMBER'), controller.listInvitations);

export default router;
