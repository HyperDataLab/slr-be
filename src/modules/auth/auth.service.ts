import { auth, db } from '../../config/firebase.js';
import { logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { findDevAuthAccountByLogin, findDevAuthAccountByUid } from './dev-auth.js';

export class AuthService {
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

    try {
      const decoded = await auth.verifyIdToken(idToken);
      const roles = Array.isArray(decoded.roles) ? decoded.roles : [];
      const role = roles.includes('ADMIN') || decoded.globalRole === 'ADMIN' ? 'ADMIN' : 'USER';
      const expiresAt = decoded.exp
        ? new Date(decoded.exp * 1000).toISOString()
        : new Date(Date.now() + 60 * 60 * 1000).toISOString();

      return {
        userId: decoded.uid,
        username: decoded.name || decoded.email || decoded.uid,
        email: decoded.email || '',
        accessToken: idToken,
        accessTokenExpiresAt: expiresAt,
        role,
      };
    } catch (err) {
      logger.warn({ err }, 'Google ID Token verification failed');
      throw new UnauthorizedError('Invalid or expired Google ID token');
    }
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
