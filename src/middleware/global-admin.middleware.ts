import type { NextFunction, Response } from 'express';
import { ForbiddenError } from '../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../shared/types/common.types.js';

export const requireGlobalAdmin = (
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
) => {
  if (!req.user?.roles?.includes('ADMIN')) {
    return next(new ForbiddenError('Only global admins can manage master search sources'));
  }

  return next();
};
