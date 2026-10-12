import { db } from '../../config/firebase.js';
import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';

type UserListItem = {
  id: string;
  uid: string;
  fullName: string;
  name: string;
  displayName: string;
  email: string;
  username: string;
  isActive: boolean;
  role: string;
  globalRole: string;
  createdAt: unknown;
  updatedAt: unknown;
};

export class UsersService {
  /**
   * Syncs user profile data into Firestore after Firebase Auth login/signup.
   */
  async syncUser(uid: string, data: {
    email: string;
    displayName?: string;
    photoURL?: string;
    globalRole?: 'ADMIN' | 'USER';
  }) {
    const userRef = db.collection('users').doc(uid);
    const userDoc = await userRef.get();
    const now = new Date().toISOString();

    if (!userDoc.exists) {
      await userRef.set({
        email: data.email,
        displayName: data.displayName || '',
        photoURL: data.photoURL || '',
        username: data.email ? data.email.split('@')[0] : uid,
        globalRole: data.globalRole || 'USER',
        createdAt: now,
        updatedAt: now,
      });
    } else {
      await userRef.update({
        email: data.email,
        ...(data.displayName ? { displayName: data.displayName } : {}),
        ...(data.photoURL ? { photoURL: data.photoURL } : {}),
        updatedAt: now,
      });
    }

    return { uid, ...data };
  }

  async getUser(uid: string) {
    const userRef = db.collection('users').doc(uid);
    const userDoc = await userRef.get();

    if (!userDoc.exists) return null;

    const data = userDoc.data() || {};
    const email = data.email || '';
    const fullName = data.fullName || data.displayName || data.username || email.split('@')[0] || uid;

    return {
      ...data,
      id: uid,
      uid,
      fullName,
      name: fullName,
      displayName: data.displayName || fullName,
      email,
      username: data.username || email.split('@')[0] || uid,
      isActive: data.isActive !== false,
      role: data.globalRole || data.role || 'USER',
      globalRole: data.globalRole || data.role || 'USER',
    };
  }

  async listUsers(params?: { search?: string; isActive?: boolean; pageNumber?: number; pageSize?: number }) {
    const pageNumber = Number(params?.pageNumber) || 1;
    const pageSize = Number(params?.pageSize) || 10;

    const snapshot = await db.collection('users').get();
    let allUsers: UserListItem[] = snapshot.docs.map((doc: QueryDocumentSnapshot) => {
      const data = doc.data();
      return {
        id: doc.id,
        uid: doc.id,
        fullName: data.displayName || data.fullName || data.username || doc.id,
        name: data.displayName || data.fullName || data.username || doc.id,
        displayName: data.displayName || data.fullName || data.username || doc.id,
        email: data.email || '',
        username: data.username || (data.email ? data.email.split('@')[0] : doc.id),
        isActive: data.isActive !== false,
        role: data.globalRole || 'USER',
        globalRole: data.globalRole || 'USER',
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
      };
    });

    if (params?.search?.trim()) {
      const term = params.search.trim().toLowerCase();
      allUsers = allUsers.filter(
        (u) =>
          u.fullName.toLowerCase().includes(term) ||
          u.email.toLowerCase().includes(term) ||
          u.username.toLowerCase().includes(term)
      );
    }

    if (params?.isActive !== undefined) {
      allUsers = allUsers.filter((user) => user.isActive === params.isActive);
    }

    const totalCount = allUsers.length;
    const totalPages = Math.ceil(totalCount / pageSize) || 1;
    const startIndex = (pageNumber - 1) * pageSize;
    const items = allUsers.slice(startIndex, startIndex + pageSize);

    return {
      items,
      pageNumber,
      pageSize,
      totalCount,
      totalPages,
    };
  }

  async searchUsers(keyword?: string) {
    const res = await this.listUsers({ search: keyword, pageSize: 20 });
    return res.items.map((u: UserListItem) => ({
      ...u,
      isAlreadyMember: false,
    }));
  }

  async updateUserProfile(userId: string, data: { fullName?: string; email?: string; username?: string }) {
    const userRef = db.collection('users').doc(userId);
    const doc = await userRef.get();
    if (!doc.exists) return null;

    const existing: Record<string, any> = doc.data() || {};
    const updated: Record<string, any> = {
      ...existing,
      displayName: data.fullName || existing.displayName || existing.fullName,
      fullName: data.fullName || existing.fullName || existing.displayName,
      email: data.email || existing.email,
      username: data.username || existing.username,
      updatedAt: new Date().toISOString(),
    };

    await userRef.set(updated, { merge: true });

    return {
      id: userId,
      uid: userId,
      fullName: updated.fullName || updated.displayName || userId,
      name: updated.fullName || updated.displayName || userId,
      displayName: updated.fullName || updated.displayName || userId,
      email: updated.email || '',
      username: updated.username || userId,
      isActive: updated.isActive !== false,
      role: updated.globalRole || 'USER',
      globalRole: updated.globalRole || 'USER',
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    };
  }

  async toggleUserStatus(userId: string) {
    const userRef = db.collection('users').doc(userId);
    const doc = await userRef.get();
    if (!doc.exists) return null;

    const existing: Record<string, any> = doc.data() || {};
    const newStatus = existing.isActive === false ? true : false;
    await userRef.set({ isActive: newStatus, updatedAt: new Date().toISOString() }, { merge: true });

    return {
      id: userId,
      uid: userId,
      fullName: existing.displayName || existing.fullName || userId,
      name: existing.displayName || existing.fullName || userId,
      displayName: existing.displayName || existing.fullName || userId,
      email: existing.email || '',
      username: existing.username || userId,
      isActive: newStatus,
      role: existing.globalRole || 'USER',
      globalRole: existing.globalRole || 'USER',
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
  }

  async exportUsersCsv(): Promise<string> {
    const { items } = await this.listUsers({ pageSize: 1000 });
    const header = 'ID,Full Name,Username,Email,Role,Status,Created At\n';
    const rows = items.map((u: UserListItem) =>
      `"${u.id}","${u.fullName}","${u.username}","${u.email}","${u.role}","${u.isActive ? 'Active' : 'Inactive'}","${u.createdAt || ''}"`
    ).join('\n');
    return header + rows;
  }
}

