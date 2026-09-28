import { Response, NextFunction } from 'express';
import { db } from '../config/firebase.js';
import { ForbiddenError, NotFoundError } from '../shared/errors/app-error.js';
import { AuthenticatedRequest } from '../shared/types/common.types.js';

export type ProjectRole = 'OWNER' | 'ADMIN' | 'REVIEWER' | 'VIEWER';

const roleHierarchy: Record<ProjectRole, number> = {
  OWNER: 4,
  ADMIN: 3,
  REVIEWER: 2,
  VIEWER: 1,
};

export const requireProjectRole = (requiredRole: ProjectRole) => {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      const user = req.user;
      if (!user) {
        return next(new ForbiddenError('User not authenticated'));
      }

      // Check global admin custom claim
      if (user.roles?.includes('ADMIN')) {
        req.projectContext = {
          projectId: req.params.projectId,
          role: 'OWNER', // Global admins get top privilege
        };
        return next();
      }

      const { projectId } = req.params;
      if (!projectId) {
        return next(new NotFoundError('Project ID is required in URL'));
      }

      // Query member record in Firestore
      const memberDoc = await db
        .collection('projects')
        .doc(projectId)
        .collection('members')
        .doc(user.uid)
        .get();

      if (!memberDoc.exists) {
        // Also check if user is the direct project owner on the project document
        const projectDoc = await db.collection('projects').doc(projectId).get();
        if (projectDoc.exists && projectDoc.data()?.ownerId === user.uid) {
          req.projectContext = {
            projectId,
            role: 'OWNER',
          };
          return next();
        }

        return next(new ForbiddenError('You are not a member of this project'));
      }

      const memberRole = (memberDoc.data()?.role || 'VIEWER') as ProjectRole;

      if (roleHierarchy[memberRole] < roleHierarchy[requiredRole]) {
        return next(new ForbiddenError(`Requires ${requiredRole} role, but user is ${memberRole}`));
      }

      req.projectContext = {
        projectId,
        role: memberRole,
      };

      return next();
    } catch (error) {
      return next(error);
    }
  };
};
