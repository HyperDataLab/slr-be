import { Router } from 'express';
import { InvitationsController } from './invitations.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';

const router = Router();
const controller = new InvitationsController();

router.use(requireAuth);

router.get('/:projectId/from', requireProjectRole('OWNER'), controller.getFromProject);
router.get('/:id', controller.getById);
router.delete('/:id', controller.cancel);
router.post('/:invitationId/accept', controller.accept);
router.post('/:invitationId/reject', controller.reject);

export default router;
