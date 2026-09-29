import { auth, db } from '../../config/firebase.js';
import { logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { UnauthorizedError } from '../../shared/errors/app-error.js';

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

  async login(keyLogin?: string, _password?: string) {
    if (!keyLogin?.trim()) {
      throw new UnauthorizedError('Username or email is required');
    }

    if (!env.DEV_AUTH_ENABLED || env.NODE_ENV === 'production') {
      throw new UnauthorizedError('Password login is disabled; use Firebase Authentication');
    }

    // In dev / emulator mode, generate custom token or mock token for instant login
    let uid = keyLogin.includes('@') ? keyLogin.replace(/[^a-zA-Z0-9]/g, '_') : keyLogin;
    let email = keyLogin.includes('@') ? keyLogin : `${keyLogin}@test.local`;
    let displayName = keyLogin;

    try {
      const userRecord = await auth.getUserByEmail(keyLogin).catch(() => null);
      if (userRecord) {
        uid = userRecord.uid;
        email = userRecord.email || email;
        displayName = userRecord.displayName || displayName;
      } else {
        const userByDoc = await db.collection('users').doc(keyLogin).get();
        if (userByDoc.exists) {
          const u = userByDoc.data()!;
          uid = userByDoc.id;
          email = u.email || email;
          displayName = u.displayName || displayName;
        } else {
          const userSnap = await db.collection('users').where('email', '==', keyLogin).limit(1).get();
          if (!userSnap.empty) {
            const u = userSnap.docs[0].data();
            uid = userSnap.docs[0].id;
            email = u.email || email;
            displayName = u.displayName || displayName;
          } else {
            const userSnapName = await db.collection('users').where('username', '==', keyLogin).limit(1).get();
            if (!userSnapName.empty) {
              const u = userSnapName.docs[0].data();
              uid = userSnapName.docs[0].id;
              email = u.email || email;
              displayName = u.displayName || displayName;
            }
          }
        }
      }
    } catch (err) {
      // Ignored in emulator
    }

    const token = `dev-${uid}`;
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    return {
      userId: uid,
      username: displayName,
      email,
      accessToken: token,
      accessTokenExpiresAt: expiresAt,
      role: env.DEV_AUTH_ROLE,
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

    const uid = currentUid || env.DEV_AUTH_UID;
    if (!uid || !env.DEV_AUTH_EMAIL) {
      throw new UnauthorizedError('Development authentication is not configured');
    }

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    return {
      userId: uid,
      username: env.DEV_AUTH_DISPLAY_NAME || uid,
      email: env.DEV_AUTH_EMAIL,
      accessToken: `dev-${uid}`,
      accessTokenExpiresAt: expiresAt,
      role: env.DEV_AUTH_ROLE,
    };
  }
}
