import { Router } from 'express';
import { ProtocolController } from './protocol.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { updateProtocolSchema } from './protocol.schemas.js';

const router = Router({ mergeParams: true });
const controller = new ProtocolController();

router.use(requireAuth);

router.get('/', requireProjectRole('MEMBER'), controller.get);
router.put('/', requireProjectRole('OWNER'), validate(updateProtocolSchema), controller.update);

export default router;
