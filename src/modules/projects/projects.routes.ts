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
router.post('/', validate(createProjectSchema), controller.create);
router.get('/:projectId', requireProjectRole('VIEWER'), controller.getById);
router.put('/:projectId', requireProjectRole('ADMIN'), validate(updateProjectSchema), controller.update);
router.delete('/:projectId', requireProjectRole('OWNER'), controller.delete);
router.get('/:projectId/review-processes', requireProjectRole('VIEWER'), controller.getReviewProcesses);
router.get('/:projectId/ai-setup/setup-details', requireProjectRole('VIEWER'), controller.getAiSetupDetails);

// Member operations
router.get('/:projectId/my-membership', controller.getMyMembership);
router.get('/:projectId/members', requireProjectRole('VIEWER'), controller.listMembers);
router.post('/:projectId/members', requireProjectRole('ADMIN'), validate(addMemberSchema), controller.addMember);
router.put('/:projectId/members/:userId', requireProjectRole('ADMIN'), validate(updateMemberRoleSchema), controller.updateMemberRole);
router.delete('/:projectId/members/:userId', requireProjectRole('ADMIN'), controller.removeMember);

export default router;
