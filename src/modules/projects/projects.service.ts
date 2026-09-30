import { db } from '../../config/firebase.js';
import { NotFoundError, ForbiddenError } from '../../shared/errors/app-error.js';
import { normalizeProjectRole, ProjectRole } from '../../middleware/role.middleware.js';

export interface ProjectData {
  id: string;
  name: string;
  description?: string;
  domain?: string;
  status: 'PLANNING' | 'IDENTIFICATION' | 'SCREENING' | 'EXTRACTION' | 'SYNTHESIS' | 'COMPLETED';
  ownerId: string;
  memberUserIds: string[];
  createdAt: string;
  updatedAt: string;
}

export function getActivatedProjectStatus(status: ProjectData['status']): ProjectData['status'] {
  return status === 'PLANNING' ? 'IDENTIFICATION' : status;
}

const REVIEW_PHASES = [
  'identification',
  'studySelection',
  'qualityAssessment',
  'dataExtraction',
  'synthesis',
] as const;

function isPhaseCompleted(phase: unknown, defaultStatus = 0): boolean {
  if (!phase || typeof phase !== 'object') return defaultStatus === 2;
  const phaseData = phase as { status?: unknown; statusText?: unknown };
  const statusText = String(phaseData.statusText || '').toLowerCase();
  if (phaseData.status === 2 || statusText === 'completed') return true;
  if (phaseData.status == null && !statusText) return defaultStatus === 2;
  return false;
}

function getProjectProcessProgress(project: Record<string, unknown>) {
  const completedProcesses = REVIEW_PHASES.reduce((completed, phaseName) => {
    const defaultStatus = phaseName === 'identification' ? 2 : 0;
    return completed + Number(isPhaseCompleted(project[phaseName], defaultStatus));
  }, 0);

  return { totalProcesses: REVIEW_PHASES.length, completedProcesses };
}

export function formatProject(p: any): ProjectData & {
  title: string;
  code: string;
  modifiedAt: string;
  statusText: string;
  totalProcesses: number;
  completedProcesses: number;
} {
  const title = p.title || p.name || 'Untitled Project';
  const modifiedAt = p.modifiedAt || p.updatedAt || p.createdAt || new Date().toISOString();
  const createdAt = p.createdAt || new Date().toISOString();
  const code = p.code || (p.id ? p.id.slice(0, 8).toUpperCase() : 'PRJ');
  const statusText = p.statusText || (
    p.status === 'PLANNING' || p.status === 'DRAFT'
      ? 'Draft'
      : p.status === 'COMPLETED'
        ? 'Completed'
        : 'Active'
  );
  const statusNumber = p.status === 'COMPLETED' ? 2 : 1;
  const processProgress = getProjectProcessProgress(p);

  return {
    ...p,
    title,
    name: p.name || title,
    code,
    status: (typeof p.status === 'number' ? p.status : statusNumber) as any,
    statusText,
    ...processProgress,
    createdAt,
    modifiedAt,
    updatedAt: p.updatedAt || modifiedAt,
  };
}

export class ProjectsService {
  async createProject(userId: string, data: { name?: string; title?: string; description?: string; domain?: string }): Promise<ProjectData> {
    const projectRef = db.collection('projects').doc();
    const now = new Date().toISOString();

    const projectData: ProjectData = {
      id: projectRef.id,
      name: (data.name || data.title || 'Untitled Project').trim(),
      description: data.description || '',
      domain: data.domain || '',
      status: 'PLANNING',
      ownerId: userId,
      memberUserIds: [userId],
      createdAt: now,
      updatedAt: now,
    };

    const batch = db.batch();
    batch.set(projectRef, projectData);

    // Add owner to members subcollection
    const memberRef = projectRef.collection('members').doc(userId);
    batch.set(memberRef, {
      userId,
      role: 'OWNER',
      joinedAt: now,
    });

    // Initialize default protocol document
    const protocolRef = projectRef.collection('protocol').doc('main');
    batch.set(protocolRef, {
      researchQuestions: [],
      pico: {
        population: [],
        intervention: [],
        comparison: [],
        outcome: [],
        context: [],
      },
      inclusionCriteria: [],
      exclusionCriteria: [],
      updatedAt: now,
    });

    await batch.commit();

    return formatProject(projectData);
  }

  async listUserProjects(userId: string, isSystemAdmin = false): Promise<ProjectData[]> {
    const projects = db.collection('projects');
    const snapshot = isSystemAdmin
      ? await projects.get()
      : await projects.where('memberUserIds', 'array-contains', userId).get();

    return snapshot.docs.map((doc) => formatProject(doc.data()));
  }

  async listUserProjectsWithLeaders(userId: string, isSystemAdmin = false) {
    const projects = await this.listUserProjects(userId, isSystemAdmin);
    const ownerIds = Array.from(new Set(projects.map((project) => project.ownerId).filter(Boolean)));
    if (!ownerIds.length) return projects;

    const ownerDocs = await db.getAll(...ownerIds.map((ownerId) => db.collection('users').doc(ownerId)));
    const ownersById = new Map(ownerDocs.map((doc) => [doc.id, doc.data() || {}]));

    return projects.map((project) => {
      if (!project.ownerId) return project;
      const owner = ownersById.get(project.ownerId) || {};
      const email = String(owner.email || '');
      const username = String(owner.username || (email ? email.split('@')[0] : project.ownerId));
      const fullName = String(owner.fullName || owner.displayName || owner.name || username || 'Project owner');

      return {
        ...project,
        leader: {
          userId: project.ownerId,
          fullName,
          username,
          email,
        },
      };
    });
  }

  async getProject(projectId: string): Promise<ProjectData> {
    const doc = await db.collection('projects').doc(projectId).get();
    if (!doc.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }
    return formatProject(doc.data());
  }

  async updateProject(
    projectId: string,
    data: Partial<Pick<ProjectData, 'name' | 'description' | 'domain' | 'status'>>
  ): Promise<ProjectData> {
    const projectRef = db.collection('projects').doc(projectId);
    const doc = await projectRef.get();
    if (!doc.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }

    const updates = {
      ...data,
      updatedAt: new Date().toISOString(),
    };

    await projectRef.update(updates);
    return formatProject({ ...(doc.data() as ProjectData), ...updates });
  }

  async activateProject(projectId: string): Promise<ProjectData> {
    const projectRef = db.collection('projects').doc(projectId);
    const doc = await projectRef.get();
    if (!doc.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }

    const project = doc.data() as ProjectData;
    const status = getActivatedProjectStatus(project.status);

    if (status === project.status) {
      return formatProject(project);
    }

    const updates = {
      status,
      updatedAt: new Date().toISOString(),
    };

    await projectRef.update(updates);
    return formatProject({ ...project, ...updates });
  }

  async deleteProject(projectId: string, userId: string, isSystemAdmin = false): Promise<void> {
    const projectRef = db.collection('projects').doc(projectId);
    const doc = await projectRef.get();
    if (!doc.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }

    const project = doc.data() as ProjectData;
    const member = await this.getMember(projectId, userId);
    if (!isSystemAdmin && project.ownerId !== userId && member?.role !== 'OWNER') {
      throw new ForbiddenError('Only the project owner can delete the project');
    }

    await projectRef.delete();
  }

  // --- Member Management ---

  async listMembers(projectId: string) {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('members')
      .get();

    return snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));
  }

  async addMember(
    projectId: string,
    newMember: { userId: string; role: ProjectRole; email?: string }
  ) {
    const projectRef = db.collection('projects').doc(projectId);
    const projectDoc = await projectRef.get();
    if (!projectDoc.exists) {
      throw new NotFoundError('Project not found');
    }

    const projectData = projectDoc.data() as ProjectData;
    if (projectData.ownerId === newMember.userId) {
      throw new ForbiddenError('The project creator must remain the project owner');
    }
    const memberRef = projectRef.collection('members').doc(newMember.userId);

    const batch = db.batch();
    batch.set(memberRef, {
      userId: newMember.userId,
      role: newMember.role,
      email: newMember.email || '',
      joinedAt: new Date().toISOString(),
    });

    if (!projectData.memberUserIds.includes(newMember.userId)) {
      batch.update(projectRef, {
        memberUserIds: [...projectData.memberUserIds, newMember.userId],
        updatedAt: new Date().toISOString(),
      });
    }

    await batch.commit();
    return { userId: newMember.userId, role: newMember.role };
  }

  async updateMemberRole(projectId: string, targetUserId: string, role: ProjectRole) {
    const projectDoc = await db.collection('projects').doc(projectId).get();
    if (!projectDoc.exists) throw new NotFoundError('Project not found');
    if (projectDoc.data()?.ownerId === targetUserId) {
      throw new ForbiddenError('The project creator must remain the project owner');
    }

    const memberRef = db
      .collection('projects')
      .doc(projectId)
      .collection('members')
      .doc(targetUserId);

    const doc = await memberRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Member not found in project');
    }

    await memberRef.update({
      role,
      updatedAt: new Date().toISOString(),
    });

    return { userId: targetUserId, role };
  }

  async removeMember(projectId: string, targetUserId: string) {
    const projectRef = db.collection('projects').doc(projectId);
    const projectDoc = await projectRef.get();
    if (!projectDoc.exists) {
      throw new NotFoundError('Project not found');
    }

    const projectData = projectDoc.data() as ProjectData;
    if (projectData.ownerId === targetUserId) {
      throw new ForbiddenError('Cannot remove project owner from members');
    }

    const memberRef = projectRef.collection('members').doc(targetUserId);

    const batch = db.batch();
    batch.delete(memberRef);
    batch.update(projectRef, {
      memberUserIds: projectData.memberUserIds.filter((id) => id !== targetUserId),
      updatedAt: new Date().toISOString(),
    });

    await batch.commit();
    return { success: true };
  }

  async getMember(projectId: string, userId: string) {
    const memberDoc = await db.collection('projects').doc(projectId).collection('members').doc(userId).get();
    if (!memberDoc.exists) {
      return null;
    }
    const data = memberDoc.data()!;
    const role = normalizeProjectRole(data.role);
    if (!role) return null;
    return {
      userId,
      role,
      email: data.email || '',
      joinedAt: data.joinedAt,
    };
  }
}

