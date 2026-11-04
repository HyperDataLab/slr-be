import { db } from '../../config/firebase.js';
import { invalidateProjectRoleCache } from '../../middleware/role.middleware.js';
import { createLogger } from '../../config/logger.js';
import { NotFoundError, ForbiddenError } from '../../shared/errors/app-error.js';
import { normalizeProjectRole, ProjectRole } from '../../middleware/role.middleware.js';
import { mergeProjectMemberIds } from './project-membership.js';
import type { ParsedOsfRegistration } from './osf-registration.parser.js';
import { CoreGovernanceService } from '../core-governance/core-governance.service.js';
import { papersForProject } from '../papers/paper-collection.js';
import type {
  DocumentReference,
  DocumentSnapshot,
  QueryDocumentSnapshot,
  QuerySnapshot,
  Transaction,
} from 'firebase-admin/firestore';

const logger = createLogger('PROJECTS');

export interface ProjectData {
  id: string;
  name: string;
  description?: string;
  domain?: string;
  status: 'PLANNING' | 'IDENTIFICATION' | 'SCREENING' | 'EXTRACTION' | 'SYNTHESIS' | 'COMPLETED' | 'ARCHIVED';
  ownerId: string;
  memberUserIds: string[];
  startDate?: string | null;
  endDate?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  deletedBy?: string | null;
  osfImport?: {
    sourceDocumentId: string;
    timelineEventId: string;
  };
}

function isMissingFirestoreIndex(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const firestoreError = error as { code?: unknown; message?: unknown; details?: unknown };
  return firestoreError.code === 9
    && /index/i.test(`${String(firestoreError.message || '')} ${String(firestoreError.details || '')}`);
}

export function getActivatedProjectStatus(status: ProjectData['status']): ProjectData['status'] {
  return status === 'PLANNING' ? 'IDENTIFICATION' : status;
}

const PROJECT_ROLE_NUMBERS: Record<ProjectRole, number> = {
  OWNER: 1,
  LECTURER: 2,
  REVIEWER: 3,
};

export function formatProjectForMember<T extends ProjectData>(
  project: T,
  roleValue: unknown,
) {
  const role = normalizeProjectRole(roleValue);
  return {
    ...project,
    role: role ? PROJECT_ROLE_NUMBERS[role] : null,
    roleText: role || 'UNKNOWN',
    isLeader: role === 'OWNER',
  };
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
    startDate: p.startDate || null,
    endDate: p.endDate || null,
    ...processProgress,
    createdAt,
    modifiedAt,
    updatedAt: p.updatedAt || modifiedAt,
  };
}

function formatProjectDocument(doc: DocumentSnapshot) {
  return formatProject({ ...(doc.data() || {}), id: doc.id });
}

export class ProjectsService {
  private coreGovernanceService = new CoreGovernanceService();

  async createProjectFromOsfFile(
    userId: string,
    data: {
      title: string;
      domain?: string;
      description?: string;
      startDate?: string;
      endDate?: string;
      sourceFileName: string;
      registration: ParsedOsfRegistration;
    },
  ): Promise<ProjectData> {
    const project = await this.createProject(userId, data);
    const protocolRef = db.collection('projects').doc(project.id).collection('protocol').doc('main');
    await protocolRef.set({
      source: 'OSF_REGISTRATION',
      sourceFileName: data.sourceFileName,
      importedAt: new Date().toISOString(),
      osfRegistration: data.registration,
      osfScan: {
        totalExpectedSections: 65,
        importedSectionCount: data.registration.sections.length,
        missingSectionIds: data.registration.missingSectionIds,
        authorCompletionSectionIds: data.registration.authorCompletionSectionIds,
        scannedAt: new Date().toISOString(),
      },
      pico: data.registration.pico,
      searchStrategy: {
        databases: data.registration.searchDatabases,
        reviewStages: data.registration.reviewStages,
      },
      extraction: {
        entities: data.registration.extractedEntities,
        qualityAssessmentCriteria: data.registration.qualityAssessmentCriteria,
      },
      researchQuestions: [
        ...((data.registration.primaryResearchQuestions as string[] | undefined) || []),
        ...((data.registration.secondaryResearchQuestions as string[] | undefined) || []),
      ].map((question, index) => ({
        id: `osf-rq-${index + 1}`,
        code: `RQ${index + 1}`,
        question,
      })),
      inclusionCriteria: ((data.registration.inclusionCriteria as Array<{ id: string; description: string }> | undefined) || [])
        .map((criterion) => ({ ...criterion })),
      exclusionCriteria: ((data.registration.exclusionCriteria as Array<{ id: string; description: string }> | undefined) || [])
        .map((criterion) => ({ ...criterion })),
      updatedAt: new Date().toISOString(),
    }, { merge: true });

    const importedAt = new Date().toISOString();
    const [sourceDocument, timelineEvent] = await Promise.all([
      this.coreGovernanceService.createDocument({
        projectId: project.id,
        sponsor: 'OSF registration',
        scope: data.title,
        documentUrl: `osf-registration://${project.id}/${encodeURIComponent(data.sourceFileName)}`,
        sourceFileName: data.sourceFileName,
        documentType: 'OSF_GSRRF_MARKDOWN',
      }),
      this.coreGovernanceService.createTimelineEvent({
        projectId: project.id,
        eventType: 'OSF_REGISTRATION_IMPORTED',
        title: 'OSF registration imported',
        description: `Imported ${data.sourceFileName} and created the review protocol.`,
        actor: 'OSF registration',
        metadata: {
          sourceFileName: data.sourceFileName,
          importedAt,
          sectionCount: data.registration.sections.length,
        },
      }),
    ]);

    if (data.registration.background) {
      await this.coreGovernanceService.createReviewNeed({
        projectId: project.id,
        description: data.registration.background,
        justification: data.registration.sectionsById['GSRRF-24']?.content || 'Imported from OSF registration criteria.',
        identifiedBy: 'OSF registration',
      });
    }

    if (data.registration.sectionsById['GSRRF-5']?.content) {
      await this.coreGovernanceService.createObjective({
        projectId: project.id,
        objectiveStatement: data.registration.sectionsById['GSRRF-5'].content,
      });
    }

    const questions = [
      ...data.registration.primaryResearchQuestions.map((question) => ({ question, questionType: 'PRIMARY' })),
      ...data.registration.secondaryResearchQuestions.map((question) => ({ question, questionType: 'SECONDARY' })),
    ];
    await Promise.all(questions.map(({ question, questionType }) =>
      this.coreGovernanceService.createResearchQuestion({
        projectId: project.id,
        questionText: question,
        questionType,
        rationale: data.registration.background,
      }),
    ));

    return {
      ...project,
      osfImport: {
        sourceDocumentId: sourceDocument.documentId,
        timelineEventId: timelineEvent.eventId,
      },
    };
  }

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
    if (isSystemAdmin) {
      const snapshot = await projects.get();
      return snapshot.docs.map(formatProjectDocument);
    }

    // `memberUserIds` is a denormalized index. Older/accepted invitations can
    // have a member document without updating that array, so use the scoped
    // membership documents as a second source of truth as well.
    const [indexedSnapshot, ownerSnapshot] = await Promise.all([
      projects.where('memberUserIds', 'array-contains', userId).get(),
      projects.where('ownerId', '==', userId).get(),
    ]);

    const projectRefs = new Map<string, DocumentReference>();
    const addProjectRefs = (snapshot: QuerySnapshot) => {

      snapshot.docs.forEach((doc) => projectRefs.set(doc.id, doc.ref));

    };
    addProjectRefs(indexedSnapshot);
    addProjectRefs(ownerSnapshot);

    try {
      const membershipSnapshot = await db.collectionGroup('members').where('userId', '==', userId).get();
      membershipSnapshot.docs.forEach((memberDoc: QueryDocumentSnapshot) => {
        const projectRef = memberDoc.ref.parent.parent;
        if (projectRef) projectRefs.set(projectRef.id, projectRef);
      });
    } catch (error) {
      if (!isMissingFirestoreIndex(error)) throw error;

      // Keep project listing available while the collection-group index builds.
      // This slower scan only runs when Firestore explicitly reports a missing index.
      const allProjects = await projects.get();
      const unindexedProjects = allProjects.docs.filter((doc) => !projectRefs.has(doc.id));
      for (let offset = 0; offset < unindexedProjects.length; offset += 100) {
        const chunk = unindexedProjects.slice(offset, offset + 100);
        const memberDocs = await db.getAll(...chunk.map((projectDoc) =>
          projectDoc.ref.collection('members').doc(userId),
        ));
        memberDocs.forEach((memberDoc, index) => {
          if (memberDoc.exists) {
            const projectDoc = chunk[index];
            if (projectDoc) projectRefs.set(projectDoc.id, projectDoc.ref);
          }
        });
      }
      logger.warn({ projectCount: allProjects.size }, 'Firestore members index missing; scanned project memberships');
    }

    if (!projectRefs.size) return [];

    const projectDocs = await db.getAll(...Array.from(projectRefs.values()));
    return projectDocs
      .filter((doc: DocumentSnapshot) => doc.exists)
      .map(formatProjectDocument);
  }

  async listUserProjectsWithLeaders(userId: string, isSystemAdmin = false) {
    const projects = await this.listUserProjects(userId, isSystemAdmin);
    if (!projects.length) return projects;

    const ownerIds = Array.from(new Set(projects.map((project) => project.ownerId).filter(Boolean)));
    const [ownerDocs, memberDocs]: [DocumentSnapshot[], DocumentSnapshot[]] = await Promise.all([
      ownerIds.length
        ? db.getAll(...ownerIds.map((ownerId) => db.collection('users').doc(ownerId)))
        : Promise.resolve([] as DocumentSnapshot[]),
      db.getAll(...projects.map((project) =>
        db.collection('projects').doc(project.id).collection('members').doc(userId),
      )),
    ]);
    const ownersById = new Map<string, Record<string, unknown>>(
      ownerDocs.map((doc: DocumentSnapshot) => [doc.id, (doc.data() || {}) as Record<string, unknown>]),
    );
    const membersByProjectId = new Map(projects.map((project, index) => [
      project.id,
      memberDocs[index]?.exists ? normalizeProjectRole(memberDocs[index].data()?.role) : null,
    ]));

    return projects.map((project) => {
      const owner = ownersById.get(project.ownerId) || {};
      const email = String(owner.email || '');
      const username = String(owner.username || (email ? email.split('@')[0] : project.ownerId));
      const fullName = String(owner.fullName || owner.displayName || owner.name || username || 'Project owner');
      const leader = project.ownerId ? {
        userId: project.ownerId,
        fullName,
        username,
        email,
      } : undefined;
      const role = isSystemAdmin
        ? 'OWNER'
        : membersByProjectId.get(project.id) || (project.ownerId === userId ? 'OWNER' : null);

      return {
        ...formatProjectForMember(project, role),
        ...(leader ? { leader } : {}),
      };
    });
  }

  async getProjectForMember(projectId: string, userId: string, isSystemAdmin = false) {
    const project = await this.getProject(projectId);
    const [member, ownerDoc] = await Promise.all([
      isSystemAdmin ? Promise.resolve({ role: 'OWNER' as const }) : this.getMember(projectId, userId),
      project.ownerId ? db.collection('users').doc(project.ownerId).get() : Promise.resolve(null),
    ]);
    const owner = ownerDoc?.data() || {};
    const email = String(owner.email || '');
    const username = String(owner.username || (email ? email.split('@')[0] : project.ownerId));

    return {
      ...formatProjectForMember(project, member?.role || (project.ownerId === userId ? 'OWNER' : null)),
      ...(project.ownerId ? {
        leader: {
          userId: project.ownerId,
          fullName: String(owner.fullName || owner.displayName || owner.name || username || 'Project owner'),
          username,
          email,
        },
      } : {}),
    };
  }

  async getProject(projectId: string): Promise<ProjectData> {
    const doc = await db.collection('projects').doc(projectId).get();
    if (!doc.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }
    return formatProjectDocument(doc);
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

    // Sync updates to aiSetup/details if it exists
    try {
      const aiDocRef = projectRef.collection('aiSetup').doc('details');
      const aiDoc = await aiDocRef.get();
      if (aiDoc.exists) {
        const aiUpdates: Record<string, any> = {};
        if (data.name) aiUpdates.researchTopic = data.name;
        if (data.description !== undefined) aiUpdates.researchObjective = data.description;
        if (data.domain !== undefined) aiUpdates.domain = data.domain;
        if (Object.keys(aiUpdates).length > 0) {
          await aiDocRef.update({ ...aiUpdates, updatedAt: new Date().toISOString() });
        }
      }
    } catch (error) {
      logger.warn({ err: error, projectId }, 'Failed to sync aiSetup details');
    }

    return formatProject({ ...(doc.data() as ProjectData), ...updates, id: doc.id });
  }

  async updateProjectDates(
    projectId: string,
    data: { startDate?: string | null; endDate?: string | null }
  ): Promise<ProjectData> {
    const projectRef = db.collection('projects').doc(projectId);
    const doc = await projectRef.get();
    if (!doc.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }

    const updates = {
      startDate: data.startDate || null,
      endDate: data.endDate || null,
      updatedAt: new Date().toISOString(),
    };

    await projectRef.update(updates);
    return formatProject({ ...(doc.data() as ProjectData), ...updates, id: doc.id });
  }

  async completeProject(projectId: string): Promise<ProjectData> {
    const projectRef = db.collection('projects').doc(projectId);
    const doc = await projectRef.get();
    if (!doc.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }

    const updates = {
      status: 'COMPLETED' as const,
      updatedAt: new Date().toISOString(),
    };

    await projectRef.update(updates);
    return formatProject({ ...(doc.data() as ProjectData), ...updates, id: doc.id });
  }

  async archiveProject(projectId: string): Promise<ProjectData> {
    const projectRef = db.collection('projects').doc(projectId);
    const doc = await projectRef.get();
    if (!doc.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }

    const updates = {
      status: 'ARCHIVED' as const,
      updatedAt: new Date().toISOString(),
    };

    await projectRef.update(updates);
    return formatProject({ ...(doc.data() as ProjectData), ...updates, id: doc.id });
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
      return formatProject({ ...project, id: doc.id });
    }

    const updates = {
      status,
      updatedAt: new Date().toISOString(),
    };

    await projectRef.update(updates);
    return formatProject({ ...project, ...updates, id: doc.id });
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

    // PICOC Wizard data (incl. the title/abstract snapshot and consent evidence) is deleted with the project.
    await Promise.all(['picocWizard', 'picocWizardEvents', 'picocWizardConsents', 'picocWizardRecommendations'].map(
      (collection) => db.recursiveDelete(projectRef.collection(collection)),
    ));
    // Papers live in the shared collection, so removing the project must remove its own papers explicitly.
    const papers = await papersForProject(projectRef).select().get();
    await Promise.all(papers.docs.map((paper) => db.recursiveDelete(paper.ref)));
    await projectRef.delete();
  }

  async softDeleteProject(projectId: string, userId: string, isSystemAdmin = false): Promise<void> {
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
    if (project.deletedAt) return;

    const now = new Date().toISOString();
    await projectRef.update({ deletedAt: now, deletedBy: userId, updatedAt: now });
  }

  async restoreProject(projectId: string, userId: string, isSystemAdmin = false): Promise<void> {
    const projectRef = db.collection('projects').doc(projectId);
    const doc = await projectRef.get();
    if (!doc.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }

    const project = doc.data() as ProjectData;
    const member = await this.getMember(projectId, userId);
    if (!isSystemAdmin && project.ownerId !== userId && member?.role !== 'OWNER') {
      throw new ForbiddenError('Only the project owner can restore the project');
    }
    if (!project.deletedAt) {
      throw new NotFoundError(`Deleted project with ID ${projectId} not found`);
    }

    await projectRef.update({ deletedAt: null, deletedBy: null, updatedAt: new Date().toISOString() });
  }

  // --- Member Management ---

  async listMembers(projectId: string) {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('members')
      .get();

    return snapshot.docs.map((doc: QueryDocumentSnapshot) => ({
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

    const memberUserIds = mergeProjectMemberIds(projectData.memberUserIds, [newMember.userId]);
    if (memberUserIds.length !== (Array.isArray(projectData.memberUserIds) ? projectData.memberUserIds.length : 0)) {
      batch.update(projectRef, {
        memberUserIds,
        updatedAt: new Date().toISOString(),
      });
    }

    await batch.commit();
    await invalidateProjectRoleCache(projectId, newMember.userId);
    return { userId: newMember.userId, role: newMember.role };
  }

  async updateMemberRole(projectId: string, targetUserId: string, role: ProjectRole) {
    const projectRef = db.collection('projects').doc(projectId);
    const memberRef = projectRef.collection('members').doc(targetUserId);
    const now = new Date().toISOString();
    let previousOwnerId = '';

    await db.runTransaction(async (transaction: Transaction) => {
      const projectDoc = await transaction.get(projectRef);
      if (!projectDoc.exists) throw new NotFoundError('Project not found');

      const memberDoc = await transaction.get(memberRef);
      if (!memberDoc.exists) throw new NotFoundError('Member not found in project');

      const currentOwnerId = String(projectDoc.data()?.ownerId || '');
      previousOwnerId = currentOwnerId;
      if (role === 'OWNER' && currentOwnerId !== targetUserId) {
        const previousOwnerRef = currentOwnerId
          ? projectRef.collection('members').doc(currentOwnerId)
          : null;
        if (previousOwnerRef) {
          const previousOwnerDoc = await transaction.get(previousOwnerRef);
          if (previousOwnerDoc.exists) {
            transaction.update(previousOwnerRef, { role: 'REVIEWER', updatedAt: now });
          }
        }
        transaction.update(projectRef, { ownerId: targetUserId, updatedAt: now });
      } else if (role !== 'OWNER' && currentOwnerId === targetUserId) {
        throw new ForbiddenError('Assign another project leader before changing the current leader role');
      }

      transaction.update(memberRef, { role, updatedAt: now });
    });

    await Promise.all([
      invalidateProjectRoleCache(projectId, targetUserId),
      ...(previousOwnerId && previousOwnerId !== targetUserId
        ? [invalidateProjectRoleCache(projectId, previousOwnerId)]
        : []),
    ]);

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
      memberUserIds: (Array.isArray(projectData.memberUserIds) ? projectData.memberUserIds : [])
        .filter((id) => id !== targetUserId),
      updatedAt: new Date().toISOString(),
    });

    await batch.commit();
    await invalidateProjectRoleCache(projectId, targetUserId);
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
