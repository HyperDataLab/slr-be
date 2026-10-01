import { auth, db } from '../../config/firebase.js';
import { logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { findDevAuthAccountByLogin, findDevAuthAccountByUid, type DevAuthAccount } from './dev-auth.js';
import { UsersService } from '../users/users.service.js';

export class AuthService {
  private usersService = new UsersService();

  private async syncDevelopmentProfile(account: DevAuthAccount) {
    try {
      await this.usersService.syncUser(account.uid, {
        email: account.email,
        displayName: account.displayName,
        username: account.email.split('@')[0],
        globalRole: account.globalRole,
      });
    } catch (error) {
      logger.warn({ err: error, uid: account.uid }, 'Development profile sync failed');
    }
  }

  async register(data: { fullName: string; email: string; username?: string; password?: string }) {
    let uid = `user_${Date.now()}`;

    try {
      if (data.email && data.password && env.NODE_ENV !== 'test') {
        const userRecord = await auth.createUser({
          email: data.email,
          password: data.password,
          displayName: data.fullName,
        });
        uid = userRecord.uid;
      }
    } catch (err: any) {
      logger.warn({ err }, 'Firebase createUser fallback (using generated UID)');
    }

    const now = new Date().toISOString();
    await db.collection('users').doc(uid).set({
      email: data.email,
      displayName: data.fullName,
      username: data.username || data.email.split('@')[0],
      globalRole: 'USER',
      createdAt: now,
      updatedAt: now,
    });

    return {
      userId: uid,
      username: data.username || data.email.split('@')[0],
      email: data.email,
    };
  }

  async login(keyLogin?: string, password?: string) {
    if (!keyLogin?.trim()) {
      throw new UnauthorizedError('Username or email is required');
    }

    if (!env.DEV_AUTH_ENABLED || env.NODE_ENV === 'production') {
      throw new UnauthorizedError('Password login is disabled; use Firebase Authentication');
    }

    const account = findDevAuthAccountByLogin(keyLogin);
    if (!account) {
      throw new UnauthorizedError('Invalid development credentials');
    }

    if (account.password && password !== account.password) {
      throw new UnauthorizedError('Invalid development credentials');
    }

    await this.syncDevelopmentProfile(account);

    const token = `dev-${account.uid}`;
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    return {
      userId: account.uid,
      username: account.displayName,
      email: account.email,
      accessToken: token,
      accessTokenExpiresAt: expiresAt,
      role: account.globalRole,
    };
  }

  async quickLogin(keyLogin: string) {
    if (!env.DEV_AUTH_ENABLED || env.NODE_ENV === 'production') {
      throw new UnauthorizedError('Quick login is available only in development');
    }

    const account = findDevAuthAccountByLogin(keyLogin);
    if (!account) {
      throw new UnauthorizedError('Unknown development account');
    }

    await this.syncDevelopmentProfile(account);

    return {
      userId: account.uid,
      username: account.displayName,
      email: account.email,
      accessToken: `dev-${account.uid}`,
      accessTokenExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      role: account.globalRole,
    };
  }

  async googleLogin(idToken: string) {
    if (!idToken?.trim()) {
      throw new UnauthorizedError('Google ID token is required');
    }

    let decoded: Awaited<ReturnType<typeof auth.verifyIdToken>>;
    try {
      decoded = await auth.verifyIdToken(idToken);
    } catch (err) {
      logger.warn({ err }, 'Firebase ID token verification failed');
      throw new UnauthorizedError('Invalid or expired Google ID token');
    }

    const roles = Array.isArray(decoded.roles) ? decoded.roles : [];
    const role = roles.includes('ADMIN') || decoded.globalRole === 'ADMIN' ? 'ADMIN' : 'USER';
    const email = decoded.email || '';
    const displayName = decoded.name || email.split('@')[0] || decoded.uid;
    const userRef = db.collection('users').doc(decoded.uid);
    const userSnapshot = await userRef.get();
    const existingUser = userSnapshot.data() || {};
    const now = new Date().toISOString();

    // A successful Google sign-in must also create the Firestore profile
    // consumed by GET /api/users/me. Keep existing profile fields and roles.
    await userRef.set({
      email: email || existingUser.email || '',
      displayName: displayName || existingUser.displayName || '',
      photoURL: decoded.picture || existingUser.photoURL || '',
      username: existingUser.username || email.split('@')[0] || decoded.uid,
      globalRole: existingUser.globalRole || existingUser.role || role,
      createdAt: existingUser.createdAt || now,
      updatedAt: now,
    }, { merge: true });

    const expiresAt = decoded.exp
      ? new Date(decoded.exp * 1000).toISOString()
      : new Date(Date.now() + 60 * 60 * 1000).toISOString();

    return {
      userId: decoded.uid,
      username: displayName,
      email,
      accessToken: idToken,
      accessTokenExpiresAt: expiresAt,
      role,
    };
  }

  async refresh(currentUid?: string) {
    if (!env.DEV_AUTH_ENABLED || env.NODE_ENV === 'production') {
      throw new UnauthorizedError('Development token refresh is disabled');
    }

    const account = currentUid
      ? findDevAuthAccountByUid(currentUid)
      : findDevAuthAccountByLogin(env.DEV_AUTH_EMAIL || 'admin');
    if (!account) {
      throw new UnauthorizedError('Development authentication is not configured');
    }

    await this.syncDevelopmentProfile(account);

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    return {
      userId: account.uid,
      username: account.displayName,
      email: account.email,
      accessToken: `dev-${account.uid}`,
      accessTokenExpiresAt: expiresAt,
      role: account.globalRole,
    };
  }
}
