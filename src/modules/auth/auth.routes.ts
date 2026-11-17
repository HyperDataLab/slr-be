import { Router } from 'express';
import { AuthController } from './auth.controller.js';

const router = Router();
const controller = new AuthController();

router.post('/login', controller.login);
router.post('/dev/quick-login', controller.quickLogin);
router.post('/register', controller.register);
router.post('/google/login', controller.googleLogin);
router.post('/sso/login', controller.ssoLogin);
router.post('/refresh', controller.refresh);

export default router;
