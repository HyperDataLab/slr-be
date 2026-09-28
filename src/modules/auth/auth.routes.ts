import { Router } from 'express';
import { AuthController } from './auth.controller.js';

const router = Router();
const controller = new AuthController();

router.post('/login', controller.login);
router.post('/register', controller.register);
router.post('/google/login', controller.googleLogin);
router.post('/refresh', controller.refresh);

export default router;
