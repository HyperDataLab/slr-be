import { Response, NextFunction } from 'express';
import { auth } from '../config/firebase.js';
import { UnauthorizedError } from '../shared/errors/app-error.js';
import { AuthenticatedRequest } from '../shared/types/common.types.js';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';

export const requireAuth = async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      if (env.NODE_ENV === 'development') {
        req.user = {
          uid: 'admin_user',
          email: 'admin@slr.local',
          displayName: 'Admin User',
          roles: ['ADMIN'],
        };
        return next();
      }
      throw new UnauthorizedError('Missing or invalid Authorization header');
    }

    const token = authHeader.split(' ')[1];

    // For testing/mocking in development or test environments
    if ((env.NODE_ENV === 'test' || env.NODE_ENV === 'development') && (token.startsWith('mock-') || token.startsWith('dev-'))) {
      const uid = token.replace(/^(mock-|dev-)/, '');
      req.user = {
        uid,
        email: `${uid}@test.local`,
        displayName: `Dev User (${uid})`,
        roles: token.includes('admin') ? ['ADMIN'] : ['USER'],
      };
      return next();
    }

    const decodedToken = await auth.verifyIdToken(token);
    req.user = {
      uid: decodedToken.uid,
      email: decodedToken.email,
      displayName: decodedToken.name,
      roles: (decodedToken.roles as string[]) || [],
    };

    return next();
  } catch (error: any) {
    logger.debug({ err: error }, 'Token verification failed');
    return next(new UnauthorizedError('Invalid or expired authentication token'));
  }
};
