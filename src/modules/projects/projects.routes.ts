import { Router } from 'express';
import { ProjectsController } from './projects.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import {
  createProjectSchema,
  updateProjectSchema,
  addMemberSchema,
  updateMemberRoleSchema,
} from './projects.schemas.js';

const router = Router();
const controller = new ProjectsController();

router.use(requireAuth);

// Project operations
router.get('/', controller.list);
router.get('/my', controller.list);
router.get('/export/excel', controller.exportExcel);
router.post('/', validate(createProjectSchema), controller.create);
router.get('/:projectId', requireProjectRole('VIEWER'), controller.getById);
router.put('/:projectId', requireProjectRole('ADMIN'), validate(updateProjectSchema), controller.update);
router.post('/:projectId/activate', requireProjectRole('ADMIN'), controller.activate);
router.delete('/:projectId', requireProjectRole('OWNER'), controller.delete);
router.get('/:projectId/review-processes', requireProjectRole('VIEWER'), controller.getReviewProcesses);
router.get('/:projectId/picos', requireProjectRole('VIEWER'), controller.getPicocs);
router.get('/:projectId/picocs', requireProjectRole('VIEWER'), controller.getPicocs);
router.get('/:projectId/research-questions', requireProjectRole('VIEWER'), controller.getResearchQuestions);
router.get('/:projectId/search-questions', requireProjectRole('VIEWER'), controller.getResearchQuestions);

// Member operations
router.get('/:projectId/my-membership', controller.getMyMembership);
router.get('/:projectId/members', requireProjectRole('VIEWER'), controller.listMembers);
router.post('/:projectId/members', requireProjectRole('ADMIN'), validate(addMemberSchema), controller.addMember);
router.put('/:projectId/members/:userId', requireProjectRole('ADMIN'), validate(updateMemberRoleSchema), controller.updateMemberRole);
router.delete('/:projectId/members/:userId', requireProjectRole('ADMIN'), controller.removeMember);
router.post('/:projectId/invitations', requireProjectRole('ADMIN'), controller.sendInvitations);
router.get('/:projectId/invitations', requireProjectRole('VIEWER'), controller.listInvitations);

export default router;
