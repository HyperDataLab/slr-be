import { Response, NextFunction } from 'express';
import { db } from '../config/firebase.js';
import { ForbiddenError, NotFoundError } from '../shared/errors/app-error.js';
import { AuthenticatedRequest, AuthenticatedUser } from '../shared/types/common.types.js';
import { PAPERS_COLLECTION } from '../modules/papers/paper-collection.js';

export type ProjectRole = 'OWNER' | 'LECTURER' | 'REVIEWER';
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
    case 'MEMBER': // Legacy alias for the project lecturer role.
    case '2':
      return 'LECTURER';
    case 'REVIEWER':
    case '3':
      return 'REVIEWER';
    default:
      return null;
  }
};

export async function resolveProjectRole(
  projectId: string,
  user: AuthenticatedUser | undefined,
): Promise<ProjectRole> {
  if (!user) {
    throw new ForbiddenError('User not authenticated');
  }

  if (user.roles?.includes('ADMIN')) {
    return 'OWNER';
  }

  if (!projectId) {
    throw new NotFoundError('Project ID is required in URL');
  }

  const projectRef = db.collection('projects').doc(projectId);
  const projectDoc = await projectRef.get();
  if (!projectDoc.exists) {
    throw new NotFoundError(`Project with ID ${projectId} not found`);
  }

  const memberDoc = await projectRef.collection('members').doc(user.uid).get();
  if (!memberDoc.exists) {
    if (projectDoc.data()?.ownerId === user.uid) {
      return 'OWNER';
    }

    throw new ForbiddenError('You are not a member of this project');
  }

  const memberRole = normalizeProjectRole(memberDoc.data()?.role);
  if (!memberRole) {
    throw new ForbiddenError('Project member has no recognized role');
  }

  return memberRole;
}

export const requireProjectRole = (requiredRole: RequiredProjectRole) => {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      const role = await resolveProjectRole(req.params.projectId, req.user);
      const allowed = role === 'OWNER' || requiredRole === 'MEMBER' || role === requiredRole;
      if (!allowed) {
        throw new ForbiddenError(`Requires ${requiredRole} role, but user is ${role}`);
      }

      // Papers share one collection, so a paper id from another project must not resolve under this one.
      const { projectId, paperId } = req.params;
      if (paperId) {
        const paper = await db.collection(PAPERS_COLLECTION).doc(paperId).get();
        if (paper.exists && paper.data()?.projectId !== projectId) {
          throw new NotFoundError('Paper not found in this project', 'PAPER_NOT_FOUND');
        }
      }

      req.projectContext = {
        projectId: req.params.projectId,
        role,
      };

      return next();
    } catch (error) {
      return next(error);
    }
  };
};
