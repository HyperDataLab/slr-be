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

    return { uid, ...userDoc.data() };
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

  async searchUsers(keyword?: string) {
    const res = await this.listUsers({ search: keyword, pageSize: 20 });
    return res.items.map((u) => ({
      ...u,
      isAlreadyMember: false,
    }));
  }
}

