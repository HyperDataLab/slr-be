import { Response, NextFunction } from 'express';
import { auth, db } from '../config/firebase.js';
import { UnauthorizedError } from '../shared/errors/app-error.js';
import { AuthenticatedRequest } from '../shared/types/common.types.js';
import { createLogger } from '../config/logger.js';
import { env } from '../config/env.js';
import { findDevAuthAccountByLogin, findDevAuthAccountByUid } from '../modules/auth/dev-auth.js';
import { cacheService } from '../shared/cache/cache.service.js';

const logger = createLogger('AUTH');
const GLOBAL_ROLE_TTL_MS = 15_000;
const globalRoleCacheKey = (uid: string) => `auth:global-role:${uid}`;

const createDevUser = (uid?: string) => {
  if (!env.DEV_AUTH_ENABLED || env.NODE_ENV === 'production') {
    return null;
  }

  const account = uid?.trim()
    ? findDevAuthAccountByUid(uid.trim())
    : findDevAuthAccountByLogin(env.DEV_AUTH_EMAIL || 'admin');

  if (!account) {
    return null;
  }

  return {
    uid: account.uid,
    email: account.email,
    displayName: account.displayName,
    roles: [account.globalRole],
  };
};

export const getStoredGlobalRole = async (uid: string): Promise<'ADMIN' | 'USER'> => {
  const cached = await cacheService.get<'ADMIN' | 'USER'>(globalRoleCacheKey(uid));
  if (cached) return cached;
  try {
    const snapshot = await db.collection('users').doc(uid).get();
    const data = snapshot.data() || {};
    const role = String(data.globalRole || data.role || '').toUpperCase() === 'ADMIN' ? 'ADMIN' : 'USER';
    await cacheService.set(globalRoleCacheKey(uid), role, GLOBAL_ROLE_TTL_MS);
    return role;
  } catch (err) {
    logger.warn({ err, uid }, 'Failed to load global role from Firestore');
    return 'USER';
  }
};

export const invalidateStoredGlobalRole = (uid: string) => cacheService.delete(globalRoleCacheKey(uid));

export const requireAuth =async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      const devUser = createDevUser();
      if (devUser) {
        req.user = devUser;
        return next();
      }
      throw new UnauthorizedError('Missing or invalid Authorization header');
    }

    const token = authHeader.split(' ')[1];

    // For testing/mocking in development or test environments
    if (env.DEV_AUTH_ENABLED && (token.startsWith('mock-') || token.startsWith('dev-'))) {
      const devUser = createDevUser(token.replace(/^(mock-|dev-)/, ''));
      if (!devUser) {
        throw new UnauthorizedError('Development authentication is not configured');
      }
      req.user = devUser;
      return next();
    }

    const decodedToken = await auth.verifyIdToken(token);
    const roles = Array.isArray(decodedToken.roles) ? [...(decodedToken.roles as string[])] : [];

    // The Firestore profile is the source of truth for the global role;
    // custom claims are honored too but are usually not set.
    if (!roles.includes('ADMIN')) {
      const globalRole = decodedToken.globalRole === 'ADMIN' ? 'ADMIN' : await getStoredGlobalRole(decodedToken.uid);
      if (globalRole === 'ADMIN') roles.push('ADMIN');
    }

    req.user = {
      uid: decodedToken.uid,
      email: decodedToken.email,
      displayName: decodedToken.name,
      roles,
    };

    return next();
  } catch (error: any) {
    logger.debug({ err: error }, 'Token verification failed');
    return next(new UnauthorizedError('Invalid or expired authentication token'));
  }
};
