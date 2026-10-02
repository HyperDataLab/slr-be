import { Request, Response, NextFunction } from 'express';
import { AuthService } from './auth.service.js';

export class AuthController {
  private authService = new AuthService();

  login = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { keyLogin, password } = req.body;
      const data = await this.authService.login(keyLogin, password);
      
      // Send both standard format and FE legacy isSuccess format
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Login successful',
        errors: [],
        data,
      });
    } catch (error) {
      next(error);
    }
  };

  quickLogin = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const keyLogin = req.body?.keyLogin || req.body?.role || req.body?.login || req.body?.email || 'admin';
      const data = await this.authService.quickLogin(keyLogin);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Quick login successful',
        errors: [],
        data,
      });
    } catch (error) {
      next(error);
    }
  };

  register = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await this.authService.register(req.body);
      res.status(201).json({
        isSuccess: true,
        success: true,
        message: 'Registration successful',
        errors: [],
        data,
      });
    } catch (error) {
      next(error);
    }
  };

  googleLogin = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { idToken } = req.body;
      const data = await this.authService.googleLogin(idToken);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Google login successful',
        errors: [],
        data,
      });
    } catch (error) {
      next(error);
    }
  };

  refresh = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await this.authService.refresh();
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Token refreshed',
        errors: [],
        data,
      });
    } catch (error) {
      next(error);
    }
  };
}
