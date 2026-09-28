import { db } from '../../config/firebase.js';

export interface UserNotification {
  id: string;
  userId: string;
  projectId?: string;
  type: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export class NotificationsService {
  async send(
    userId: string,
    notification: { type: string; title: string; message: string; projectId?: string }
  ): Promise<UserNotification> {
    const notifRef = db.collection('users').doc(userId).collection('notifications').doc();
    const entry: UserNotification = {
      id: notifRef.id,
      userId,
      projectId: notification.projectId,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      read: false,
      createdAt: new Date().toISOString(),
    };

    await notifRef.set(entry);
    return entry;
  }

  async listUserNotifications(userId: string, limit = 50): Promise<UserNotification[]> {
    const snapshot = await db
      .collection('users')
      .doc(userId)
      .collection('notifications')
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();

    return snapshot.docs.map((doc) => doc.data() as UserNotification);
  }

  async markAsRead(userId: string, notificationId: string): Promise<void> {
    const notifRef = db
      .collection('users')
      .doc(userId)
      .collection('notifications')
      .doc(notificationId);

    await notifRef.update({ read: true });
  }
}
