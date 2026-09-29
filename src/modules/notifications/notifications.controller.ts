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

  getUnreadCount = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.uid;
      let count = 0;
      if (userId) {
        const notifs = await this.notifService.listUserNotifications(userId);
        count = notifs.filter((n) => !n.isRead).length;
      }
      res.status(200).json({ success: true, isSuccess: true, data: count, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };
}
