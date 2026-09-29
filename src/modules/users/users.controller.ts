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
      const pageNumber = parseInt(req.query.pageNumber as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 10;
      const search = (req.query.search as string) || undefined;
      const isActive = req.query.isActive !== undefined ? req.query.isActive === 'true' : undefined;

      const allUsers = await this.usersService.listUsers({ search, isActive });
      const totalCount = allUsers.length;
      const totalPages = Math.ceil(totalCount / pageSize);
      const start = (pageNumber - 1) * pageSize;
      const paginatedItems = allUsers.slice(start, start + pageSize);

      res.status(200).json({
        isSuccess: true,
        success: true,
        message: '',
        errors: null,
        data: {
          items: paginatedItems,
          pageNumber,
          pageSize,
          totalCount,
          totalPages,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  search = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const keyword = (req.query.keyword as string) || (req.query.search as string) || '';
      const projectId = (req.query.projectId as string) || undefined;

      const users = await this.usersService.searchUsers(keyword, projectId);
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

  updateStatus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { userId } = req.params;
      const { isActive } = req.body;
      const result = await this.usersService.updateUserStatus(userId, Boolean(isActive));

      res.status(200).json({
        isSuccess: true,
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}

