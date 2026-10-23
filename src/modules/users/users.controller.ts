import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { UsersService } from './users.service.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';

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
      let user = await this.usersService.getUser(uid);

      if (!user) {
        // A valid authenticated account can exist before its Firestore profile
        // (for example, a development quick-login account). Provision it from
        // the verified identity so the first profile request succeeds.
        await this.usersService.syncUser(uid, {
          email: req.user!.email || '',
          displayName: req.user!.displayName,
          globalRole: req.user!.roles?.includes('ADMIN') ? 'ADMIN' : 'USER',
        });
        user = await this.usersService.getUser(uid);
      }

      if (!user) throw new NotFoundError('User profile could not be created');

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

  updateProfile = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { userId } = req.params;
      if (userId !== req.user!.uid && !req.user!.roles?.includes('ADMIN')) {
        throw new ForbiddenError('You can only edit your own profile');
      }
      const user = await this.usersService.updateUserProfile(userId, req.body);
      if (!user) throw new NotFoundError('User not found');

      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'User profile updated successfully',
        data: user,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  toggleStatus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { userId } = req.params;
      const user = await this.usersService.toggleUserStatus(userId);
      if (!user) throw new NotFoundError('User not found');

      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'User status updated successfully',
        data: user,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  exportExcel = async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const csv = await this.usersService.exportUsersCsv();
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="users_export.csv"');
      res.status(200).send(csv);
    } catch (error) {
      next(error);
    }
  };
}

