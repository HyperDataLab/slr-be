import { Response, NextFunction } from 'express';
import { db } from '../config/firebase.js';
import { ForbiddenError, NotFoundError } from '../shared/errors/app-error.js';
import { AuthenticatedRequest } from '../shared/types/common.types.js';

export type ProjectRole = 'OWNER' | 'REVIEWER';
export type RequiredProjectRole = ProjectRole | 'MEMBER';

/** Convert legacy project roles without granting permissions to unknown values. */
export const normalizeProjectRole = (role: unknown): ProjectRole | null => {
  switch (String(role || '').trim().toUpperCase()) {
    case 'OWNER':
    case 'ADMIN': // Legacy project admins become project owners.
    case 'LEADER':
    case '1':
      return 'OWNER';
    case 'LECTURER':
    case 'MEMBER':
    case '2':
    case 'REVIEWER':
    case '3':
      return 'REVIEWER';
    default:
      return null;
  }
};

export const requireProjectRole = (requiredRole: RequiredProjectRole) => {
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
          role: 'OWNER', // System admins have owner access in every project.
        };
        return next();
      }

      const { projectId } = req.params;
      if (!projectId) {
        return next(new NotFoundError('Project ID is required in URL'));
      }

      const projectRef = db.collection('projects').doc(projectId);
      const projectDoc = await projectRef.get();
      if (!projectDoc.exists) {
        return next(new NotFoundError(`Project with ID ${projectId} not found`));
      }

      // Query member record in Firestore
      const memberDoc = await projectRef.collection('members').doc(user.uid).get();

      if (!memberDoc.exists) {
        // Also check if user is the direct project owner on the project document
        if (projectDoc.data()?.ownerId === user.uid) {
          req.projectContext = {
            projectId,
            role: 'OWNER',
          };
          return next();
        }

        return next(new ForbiddenError('You are not a member of this project'));
      }

      const storedRole = memberDoc.data()?.role;
      const memberRole = normalizeProjectRole(storedRole);
      if (!memberRole) {
        return next(new ForbiddenError('Project member has no recognized role'));
      }

      const allowed = memberRole === 'OWNER'
        || requiredRole === 'MEMBER'
        || memberRole === requiredRole;
      if (!allowed) {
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
