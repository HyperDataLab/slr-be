import { Response, NextFunction } from 'express';
import { db } from '../config/firebase.js';
import { ForbiddenError, NotFoundError } from '../shared/errors/app-error.js';
import { AuthenticatedRequest } from '../shared/types/common.types.js';

export type CanonicalProjectRole = 'OWNER' | 'REVIEWER' | 'VIEWER';
export type ProjectRole = CanonicalProjectRole | 'LECTURER';
export type RequiredProjectRole = ProjectRole | 'MEMBER';

/** Convert legacy project roles to the canonical role set. */
export const normalizeProjectRole = (role: unknown): CanonicalProjectRole | null => {
  switch (String(role || '').trim().toUpperCase()) {
    case 'OWNER':
    case 'ADMIN': // Legacy project admins become project owners.
      return 'OWNER';
    case 'LECTURER':
      return 'VIEWER';
    case 'REVIEWER':
      return 'REVIEWER';
    case 'VIEWER':
    case 'MEMBER':
      return 'VIEWER';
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

      const storedRole = memberDoc.data()?.role;
      const memberRole = normalizeProjectRole(storedRole);
      if (!memberRole) {
        return next(new ForbiddenError('Project member has no recognized role'));
      }

      const requiredRoleName = String(requiredRole).trim().toUpperCase();
      const allowed = memberRole === 'OWNER'
        || requiredRoleName === 'MEMBER'
        || requiredRoleName === 'VIEWER'
        || requiredRoleName === 'LECTURER'
        || memberRole === requiredRoleName;
      if (!allowed) {
        return next(new ForbiddenError(`Requires ${requiredRoleName} role, but user is ${memberRole}`));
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

/** Apply the same project-role policy to legacy process-scoped URLs. */
export const requireProcessProjectRole = (requiredRole: RequiredProjectRole) => (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) => {
  const processId = String(req.params.processId || req.params.id || '').trim();
  req.params.projectId = processId.replace(/^(?:qa_|de_|sy_|rp_|sp_)/, '');
  return requireProjectRole(requiredRole)(req, res, next);
};
