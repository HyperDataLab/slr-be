import { db } from '../../config/firebase.js';

export interface UserNotification {
  id: string;
  userId: string;
  projectId?: string;
  type: string;
  title: string;
  message: string;
  actionUrl?: string;
  read: boolean;
  createdAt: string;
}

export class NotificationsService {
  async send(
    userId: string,
    notification: { type: string; title: string; message: string; projectId?: string; actionUrl?: string }
  ): Promise<UserNotification> {
    const notifRef = db.collection('users').doc(userId).collection('notifications').doc();
    const entry: UserNotification = {
      id: notifRef.id,
      userId,
      projectId: notification.projectId,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      actionUrl: notification.actionUrl,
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

  async markAllAsRead(userId: string): Promise<number> {
    const notificationsRef = db.collection('users').doc(userId).collection('notifications');
    const snapshot = await notificationsRef.where('read', '==', false).get();
    let updated = 0;
    for (let start = 0; start < snapshot.docs.length; start += 400) {
      const batch = db.batch();
      const docs = snapshot.docs.slice(start, start + 400);
      docs.forEach((doc) => batch.update(doc.ref, { read: true }));
      await batch.commit();
      updated += docs.length;
    }
    return updated;
  }

  async countUnread(userId: string): Promise<number> {
    const snapshot = await db.collection('users').doc(userId).collection('notifications')
      .where('read', '==', false).get();
    return snapshot.size;
  }
}
