import { db } from '../../config/firebase.js';

export interface UserProfileSyncData {
  email: string;
  displayName?: string;
  photoURL?: string;
  username?: string;
  globalRole?: string;
  isActive?: boolean;
}

export class UsersService {
  /**
   * Syncs user profile data into Firestore after Firebase Auth login/signup.
   */
  async syncUser(uid: string, data: UserProfileSyncData) {
    const userRef = db.collection('users').doc(uid);
    const userDoc = await userRef.get();
    const existing = userDoc.data() || {};
    const now = new Date().toISOString();
    const email = data.email || existing.email || '';
    const displayName =
      data.displayName ||
      existing.displayName ||
      existing.fullName ||
      existing.username ||
      email.split('@')[0] ||
      uid;
    const username = data.username || existing.username || email.split('@')[0] || uid;

    const profile = {
      uid,
      email,
      displayName,
      fullName: existing.fullName || displayName,
      username,
      globalRole: data.globalRole || existing.globalRole || existing.role || 'USER',
      isActive: data.isActive ?? existing.isActive ?? true,
      ...(data.photoURL || existing.photoURL ? { photoURL: data.photoURL || existing.photoURL } : {}),
      createdAt: existing.createdAt || now,
      updatedAt: now,
    };

    await userRef.set(profile, { merge: true });

    return { id: uid, ...profile };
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
    let allUsers = snapshot.docs.map((doc) => {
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

    if (params?.isActive !== undefined) {
      allUsers = allUsers.filter((user) => user.isActive === params.isActive);
    }

    if (params?.search?.trim()) {
      const term = params.search.trim().toLowerCase();
      allUsers = allUsers.filter(
        (u) =>
          u.fullName.toLowerCase().includes(term) ||
          u.email.toLowerCase().includes(term) ||
          u.username.toLowerCase().includes(term)
      );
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

  async searchUsers(keyword?: string, projectId?: string) {
    const res = await this.listUsers({ search: keyword, isActive: true, pageSize: 20 });
    let memberIds = new Set<string>();

    if (projectId?.trim()) {
      const memberSnapshot = await db
        .collection('projects')
        .doc(projectId.trim())
        .collection('members')
        .get();
      memberIds = new Set(memberSnapshot.docs.map((doc) => doc.id));
    }

    return res.items.map((u) => ({
      ...u,
      isAlreadyMember: memberIds.has(u.id),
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
    const rows = items.map((u) =>
      `"${u.id}","${u.fullName}","${u.username}","${u.email}","${u.role}","${u.isActive ? 'Active' : 'Inactive'}","${u.createdAt || ''}"`
    ).join('\n');
    return header + rows;
  }
}

