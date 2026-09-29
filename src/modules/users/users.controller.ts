import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { UsersService } from './users.service.js';
import { NotFoundError } from '../../shared/errors/app-error.js';

export class UsersController {
  private usersService = new UsersService();

  sync = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const uid = req.user!.uid;
      const data = req.body;
      const syncedUser = await this.usersService.syncUser(uid, data);

      res.status(200).json({
        success: true,
        data: syncedUser,
      });
    } catch (error) {
      next(error);
    }
  };

  getMe = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const uid = req.user!.uid;
      const user = await this.usersService.getUser(uid);

      if (!user) {
        throw new NotFoundError('User profile not found in database');
      }

      res.status(200).json({
        success: true,
        data: user,
      });
    } catch (error) {
      next(error);
    }
  };

  list = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { search, isActive, pageNumber, pageSize } = req.query;
      const result = await this.usersService.listUsers({
        search: search as string,
        isActive: isActive !== undefined ? isActive === 'true' : undefined,
        pageNumber: pageNumber ? Number(pageNumber) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      });

      res.status(200).json({
        isSuccess: true,
        success: true,
        message: '',
        errors: null,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  search = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { keyword } = req.query;
      const users = await this.usersService.searchUsers(keyword as string);

      res.status(200).json({
        isSuccess: true,
        success: true,
        message: '',
        errors: null,
        data: users,
      });
    } catch (error) {
      next(error);
    }
  };
}
