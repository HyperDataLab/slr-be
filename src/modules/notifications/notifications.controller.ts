import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { NotificationsService } from './notifications.service.js';

export class NotificationsController {
  private notifService = new NotificationsService();

  list = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.uid;
      const notifications = await this.notifService.listUserNotifications(userId);
      res.status(200).json({ success: true, data: notifications });
    } catch (error) {
      next(error);
    }
  };

  markAsRead = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.uid;
      const { notificationId } = req.params;
      await this.notifService.markAsRead(userId, notificationId);
      res.status(200).json({ success: true, message: 'Notification marked as read' });
    } catch (error) {
      next(error);
    }
  };

  markAllAsRead = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const updated = await this.notifService.markAllAsRead(req.user!.uid);
      res.status(200).json({ success: true, data: { updated }, message: 'Notifications marked as read' });
    } catch (error) {
      next(error);
    }
  };

  getUnreadCount = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.uid;
      const count = userId ? await this.notifService.countUnread(userId) : 0;
      res.status(200).json({ success: true, isSuccess: true, data: count, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };
}
