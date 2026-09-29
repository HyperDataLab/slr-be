import { db } from '../../config/firebase.js';

export class UsersService {
  /**
   * Syncs user profile data into Firestore after Firebase Auth login/signup.
   */
  async syncUser(uid: string, data: { email: string; displayName?: string; photoURL?: string }) {
    const userRef = db.collection('users').doc(uid);
    const userDoc = await userRef.get();

    if (!userDoc.exists) {
      await userRef.set({
        email: data.email,
        displayName: data.displayName || '',
        photoURL: data.photoURL || '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    } else {
      await userRef.update({
        email: data.email,
        ...(data.displayName ? { displayName: data.displayName } : {}),
        ...(data.photoURL ? { photoURL: data.photoURL } : {}),
        updatedAt: new Date().toISOString(),
      });
    }

    return { uid, ...data };
  }

  async getUser(uid: string) {
    const userRef = db.collection('users').doc(uid);
    const userDoc = await userRef.get();

    if (!userDoc.exists) return null;

    const data = userDoc.data() || {};
    return {
      id: uid,
      uid,
      fullName: data.displayName || data.fullName || data.username || 'User',
      displayName: data.displayName || data.fullName || data.username || 'User',
      email: data.email || '',
      username: data.username || data.email?.split('@')[0] || uid,
      isActive: data.isActive !== undefined ? data.isActive : true,
      role: data.globalRole || data.role || 'USER',
      globalRole: data.globalRole || data.role || 'USER',
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
      ...data,
    };
  }

  async listUsers(options?: { search?: string; isActive?: boolean }) {
    const snapshot = await db.collection('users').get();
    let users = snapshot.docs.map((doc) => {
      const data = doc.data() || {};
      return {
        id: doc.id,
        uid: doc.id,
        fullName: data.displayName || data.fullName || data.username || 'User',
        email: data.email || '',
        username: data.username || data.email?.split('@')[0] || doc.id,
        isActive: data.isActive !== undefined ? data.isActive : true,
        role: data.globalRole || data.role || 'USER',
        createdAt: data.createdAt || new Date().toISOString(),
        updatedAt: data.updatedAt || new Date().toISOString(),
      };
    });

    if (options?.search) {
      const q = options.search.toLowerCase();
      users = users.filter(
        (u) =>
          u.fullName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q)
      );
    }

    if (options?.isActive !== undefined) {
      users = users.filter((u) => u.isActive === options.isActive);
    }

    return users;
  }

  async searchUsers(keyword?: string, projectId?: string) {
    let memberIds: string[] = [];
    if (projectId) {
      const membersSnap = await db
        .collection('projects')
        .doc(projectId)
        .collection('members')
        .get();
      memberIds = membersSnap.docs.map((d) => d.id);
    }

    const users = await this.listUsers({ search: keyword });
    return users.map((u) => ({
      id: u.id,
      email: u.email,
      username: u.username,
      fullName: u.fullName,
      isAlreadyMember: memberIds.includes(u.id),
    }));
  }

  async updateUserStatus(uid: string, isActive: boolean) {
    const userRef = db.collection('users').doc(uid);
    await userRef.update({
      isActive,
      updatedAt: new Date().toISOString(),
    });
    return { id: uid, isActive };
  }
}

