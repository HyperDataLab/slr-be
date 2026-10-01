import { db } from '../../config/firebase.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { ProjectRole } from '../../middleware/role.middleware.js';

export class InvitationsService {
  async getInvitationsFrom(projectId: string, status?: number) {
    let query: FirebaseFirestore.Query = db.collection('invitations').where('projectId', '==', projectId);
    if (status !== undefined) {
      query = query.where('status', '==', Number(status));
    }
    const snapshot = await query.get();
    return snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));
  }

  async getInvitationById(id: string) {
    const doc = await db.collection('invitations').doc(id).get();
    if (!doc.exists) {
      throw new NotFoundError('Invitation not found');
    }
    return { id: doc.id, ...doc.data() };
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

    const batch = db.batch();
    const now = new Date().toISOString();
    const expiredAt = data.expiredAt || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    for (const userId of data.userIds) {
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
        status: 2, // Auto accepted for instant collaboration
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
    const newMemberUserIds = Array.from(new Set([...currentMemberUserIds, ...data.userIds]));
    batch.update(projectRef, {
      memberUserIds: newMemberUserIds,
      updatedAt: now,
    });

    await batch.commit();
    return { success: true };
  }

  async acceptInvitation(invitationId: string) {
    const invRef = db.collection('invitations').doc(invitationId);
    const invDoc = await invRef.get();
    if (!invDoc.exists) {
      throw new NotFoundError('Invitation not found');
    }
    const invData = invDoc.data() as any;
    await invRef.update({
      status: 2,
      respondedAt: new Date().toISOString(),
    });

    // Ensure member is added to project
    const projectRef = db.collection('projects').doc(invData.projectId);
    const memberRef = projectRef.collection('members').doc(invData.invitedUserId);
    const role = this.toInvitedRole(invData.role);
    await memberRef.set(
      {
        userId: invData.invitedUserId,
        role,
        email: invData.invitedUserEmail,
        fullName: invData.invitedUserFullName,
        joinedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    return { success: true };
  }

  async rejectInvitation(invitationId: string, responseMessage?: string) {
    const invRef = db.collection('invitations').doc(invitationId);
    await invRef.update({
      status: 3,
      responseMessage: responseMessage || '',
      respondedAt: new Date().toISOString(),
    });
    return { success: true };
  }

  async cancelInvitation(invitationId: string) {
    const invRef = db.collection('invitations').doc(invitationId);
    await invRef.update({
      status: 4,
      updatedAt: new Date().toISOString(),
    });
    return { success: true };
  }

  private toInvitedRole(value: unknown): Exclude<ProjectRole, 'OWNER'> {
    const role = String(value ?? '').trim().toUpperCase();
    if (role === 'LECTURER' || role === '2' || role === '1') return 'LECTURER';
    if (role === 'REVIEWER' || role === '3') return 'REVIEWER';
    throw new BadRequestError('Invitation role must be LECTURER or REVIEWER');
  }
}
