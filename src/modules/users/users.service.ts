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
}
