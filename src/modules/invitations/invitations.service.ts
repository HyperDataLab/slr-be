import { db } from '../../config/firebase.js';
import type { DocumentSnapshot, Query } from 'firebase-admin/firestore';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { ProjectRole, resolveProjectRole } from '../../middleware/role.middleware.js';
import type { AuthenticatedUser } from '../../shared/types/common.types.js';
import { mergeProjectMemberIds } from '../projects/project-membership.js';
import { NotificationsService } from '../notifications/notifications.service.js';

/** Same numbers the frontend sends and reads (`InvitationStatus`). */
export const INVITATION_STATUS = { pending: 1, accepted: 2, rejected: 3, cancelled: 4 } as const;

interface InvitationRecord {
  projectId: string;
  invitedUserId: string;
  status: number;
  expiredAt?: string;
  role?: unknown;
  invitedUserEmail?: string;
  invitedUserFullName?: string;
}

export class InvitationsService {
  async getInvitationsFrom(projectId: string, status?: number) {
    let query: Query = db.collection('invitations').where('projectId', '==', projectId);
    if (status !== undefined) {
      query = query.where('status', '==', Number(status));
    }
    const snapshot = await query.get();
    return snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));
  }

  /** Visible to the invited user and to the owner of the project that sent it. */
  async getInvitationById(id: string, user: AuthenticatedUser) {
    const doc = await db.collection('invitations').doc(id).get();
    if (!doc.exists) {
      throw new NotFoundError('Invitation not found');
    }
    const invitation = doc.data() as InvitationRecord;
    if (invitation.invitedUserId !== user.uid) {
      await this.requireProjectOwner(invitation.projectId, user);
    }
    return { id: doc.id, ...invitation };
  }

  async sendInvitations(
    projectId: string,
    invitedByUserId: string,
    data: { userIds: string[]; role: number | string; expiredAt?: string }
  ) {
    const projectRef = db.collection('projects').doc(projectId);
    const projectDoc = await projectRef.get();
    if (!projectDoc.exists) {
      throw new NotFoundError('Project not found');
    }
    const projectData = projectDoc.data() as any;
    const invRole = this.toInvitedRole(data.role);

    const userIds = Array.from(new Set(
      (Array.isArray(data.userIds) ? data.userIds : [])
        .map((userId) => typeof userId === 'string' ? userId.trim() : '')
        .filter(Boolean),
    ));
    if (!userIds.length) {
      throw new BadRequestError('At least one user is required', 'USERS_REQUIRED');
    }

    const batch = db.batch();
    const now = new Date().toISOString();
    const expiredAt = data.expiredAt || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    for (const userId of userIds) {
      if (projectData.ownerId === userId) {
        throw new ForbiddenError('The project creator must remain the project owner');
      }
      const userDoc = await db.collection('users').doc(userId).get();
      const userData = userDoc.data() || {};

      const invRef = db.collection('invitations').doc();
      const invData = {
        id: invRef.id,
        projectId,
        projectTitle: projectData.name || projectData.title || 'Project',
        invitedUserId: userId,
        invitedUserFullName: userData.displayName || userData.fullName || userData.username || 'User',
        invitedUserEmail: userData.email || '',
        invitedByUserId,
        invitedByUserFullName: 'Project Leader',
        status: INVITATION_STATUS.accepted, // Auto accepted for instant collaboration
        role: invRole,
        expiredAt,
        createdAt: now,
      };
      batch.set(invRef, invData);

      // Add to project members subcollection
      const memberRef = projectRef.collection('members').doc(userId);
      batch.set(memberRef, {
        userId,
        role: invRole,
        email: userData.email || '',
        fullName: userData.displayName || userData.fullName || userData.username || 'User',
        userName: userData.username || userData.email?.split('@')[0] || userId,
        joinedAt: now,
      });
    }

    const currentMemberUserIds = Array.isArray(projectData.memberUserIds) ? projectData.memberUserIds : [];
    const newMemberUserIds = mergeProjectMemberIds(currentMemberUserIds, userIds);
    batch.update(projectRef, {
      memberUserIds: newMemberUserIds,
      updatedAt: now,
    });

    await batch.commit();

    const notifications = new NotificationsService();
    await Promise.allSettled(userIds.map((userId) => notifications.send(userId, {
      type: 'PROJECT_INVITATION',
      title: 'You joined a project',
      message: `You have been added to ${projectData.name || projectData.title || 'a project'}.`,
      projectId,
      actionUrl: `/projects/${projectId}`,
    })));
    return { success: true };
  }

  /** Only the invited user answers an invitation, and only while it is pending and not expired. */
  async acceptInvitation(invitationId: string, userId: string) {
    const invRef = db.collection('invitations').doc(invitationId);
    await db.runTransaction(async (transaction) => {
      const invData = this.requireAnswerable(await transaction.get(invRef), userId);
      const projectRef = db.collection('projects').doc(invData.projectId);
      const projectDoc = await transaction.get(projectRef);
      if (!projectDoc.exists) {
        throw new NotFoundError('Project not found');
      }

      const memberRef = projectRef.collection('members').doc(invData.invitedUserId);
      const role = this.toInvitedRole(invData.role);
      const now = new Date().toISOString();
      transaction.update(invRef, {
        status: INVITATION_STATUS.accepted,
        respondedAt: now,
      });
      transaction.set(memberRef, {
        userId: invData.invitedUserId,
        role,
        email: invData.invitedUserEmail,
        fullName: invData.invitedUserFullName,
        joinedAt: now,
      }, { merge: true });
      transaction.update(projectRef, {
        memberUserIds: mergeProjectMemberIds(projectDoc.data()?.memberUserIds, [invData.invitedUserId]),
        updatedAt: now,
      });
    });

    return { success: true };
  }

  async rejectInvitation(invitationId: string, userId: string, responseMessage?: string) {
    const invRef = db.collection('invitations').doc(invitationId);
    await db.runTransaction(async (transaction) => {
      this.requireAnswerable(await transaction.get(invRef), userId);
      transaction.update(invRef, {
        status: INVITATION_STATUS.rejected,
        responseMessage: responseMessage || '',
        respondedAt: new Date().toISOString(),
      });
    });
    return { success: true };
  }

  /** The project owner withdraws an invitation that has not been answered. */
  async cancelInvitation(invitationId: string, user: AuthenticatedUser) {
    const invRef = db.collection('invitations').doc(invitationId);
    const invDoc = await invRef.get();
    if (!invDoc.exists) {
      throw new NotFoundError('Invitation not found');
    }
    const invitation = invDoc.data() as InvitationRecord;
    await this.requireProjectOwner(invitation.projectId, user);
    if (invitation.status !== INVITATION_STATUS.pending) {
      throw new ConflictError('Only a pending invitation can be cancelled', 'INVITATION_NOT_PENDING');
    }
    await invRef.update({
      status: INVITATION_STATUS.cancelled,
      updatedAt: new Date().toISOString(),
    });
    return { success: true };
  }

  private requireAnswerable(doc: DocumentSnapshot, userId: string): InvitationRecord {
    if (!doc.exists) {
      throw new NotFoundError('Invitation not found');
    }
    const invitation = doc.data() as InvitationRecord;
    if (invitation.invitedUserId !== userId) {
      throw new ForbiddenError('This invitation was sent to another user');
    }
    if (invitation.status !== INVITATION_STATUS.pending) {
      throw new ConflictError('This invitation has already been answered or withdrawn', 'INVITATION_NOT_PENDING');
    }
    if (invitation.expiredAt && Date.parse(invitation.expiredAt) < Date.now()) {
      throw new ConflictError('This invitation has expired', 'INVITATION_EXPIRED');
    }
    return invitation;
  }

  private async requireProjectOwner(projectId: string, user: AuthenticatedUser): Promise<void> {
    if ((await resolveProjectRole(projectId, user)) !== 'OWNER') {
      throw new ForbiddenError('Only the project owner can manage invitations');
    }
  }

  private toInvitedRole(value: unknown): Exclude<ProjectRole, 'OWNER'> {
    const role = String(value ?? '').trim().toUpperCase();
    if (['LECTURER', 'MEMBER', '1', '2', '3', 'REVIEWER'].includes(role)) return 'REVIEWER';
    throw new BadRequestError('Invitation role must be REVIEWER');
  }
}
