import { auth, db } from '../../config/firebase.js';
import { createLogger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { invalidateStoredGlobalRole } from '../../middleware/auth.middleware.js';

const logger = createLogger('AUTH');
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
    await invalidateStoredGlobalRole(uid);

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

    let decoded: Awaited<ReturnType<typeof auth.verifyIdToken>>;
    try {
      decoded = await auth.verifyIdToken(idToken);
    } catch (err) {
      logger.warn({ err }, 'Firebase ID token verification failed');
      throw new UnauthorizedError('Invalid or expired Google ID token');
    }

    const roles = Array.isArray(decoded.roles) ? decoded.roles : [];
    const claimRole = roles.includes('ADMIN') || decoded.globalRole === 'ADMIN' ? 'ADMIN' : 'USER';
    const email = decoded.email || '';
    const displayName = decoded.name || email.split('@')[0] || decoded.uid;
    const userRef = db.collection('users').doc(decoded.uid);
    let existingUser: Record<string, unknown> = {};
    let role = claimRole;
    const now = new Date().toISOString();

    try {
      const userSnapshot = await userRef.get();
      existingUser = userSnapshot.data() || {};
      const storedRole = String(existingUser.globalRole || existingUser.role || '').toUpperCase();
      // Firestore profile is the source of truth; an ADMIN claim can still elevate.
      role = claimRole === 'ADMIN' || storedRole === 'ADMIN' ? 'ADMIN' : 'USER';

      // Keep existing profile fields and roles while syncing verified identity data.
      await userRef.set({
        email: email || String(existingUser.email || ''),
        displayName: displayName || String(existingUser.displayName || ''),
        photoURL: decoded.picture || String(existingUser.photoURL || ''),
        username: existingUser.username || email.split('@')[0] || decoded.uid,
        globalRole: role,
        createdAt: existingUser.createdAt || now,
        updatedAt: now,
      }, { merge: true });
      await invalidateStoredGlobalRole(decoded.uid);
    } catch (err) {
      // Token verification is sufficient to establish identity. Profile provisioning
      // can be retried by GET /users/me; never elevate from a role we could not read.
      role = claimRole;
      logger.error({ err, uid: decoded.uid }, 'Google sign-in profile sync failed; continuing with verified token');
    }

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
