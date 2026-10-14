import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../shared/types/common.types.js';

/**
 * `requireProjectRole` reads `req.params.projectId`. Routes that name their project another way (a process
 * id, a record id, the request body) resolve it first with this middleware. Express gives every route its
 * own `req.params`, so each route must run it itself; `router.use` would not carry the value over.
 */
export type ProjectResolver = (req: AuthenticatedRequest) => string | Promise<string>;

export const resolveProjectId = (resolve: ProjectResolver) =>
  async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      req.params.projectId = await resolve(req);
      next();
    } catch (error) {
      next(error);
    }
  };
