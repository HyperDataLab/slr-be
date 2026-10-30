import { db } from '../../config/firebase.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { normalizeProjectRole } from '../../middleware/role.middleware.js';
import { isPaperPoolVisible, PapersService } from '../papers/papers.service.js';
import type { Paper } from '../papers/papers.types.js';
import { hasCriteria, normalizeStrategy } from '../quality-assessment/quality-strategy.js';
import type { DocumentSnapshot, QueryDocumentSnapshot, Transaction } from 'firebase-admin/firestore';

import { papersForProject } from '../papers/paper-collection.js';
const REVIEW_PROCESS_PREFIX = 'rp_';
const ASSIGNMENT_COLLECTION = 'reviewProcessPapers';

async function hasIdentificationWork(projectId: string): Promise<boolean> {
  const projectRef = db.collection('projects').doc(projectId);
  const [searchesSnapshot, papersSnapshot] = await Promise.all([
    projectRef.collection('searchExecutions').limit(1).get(),
    papersForProject(projectRef).limit(1).get(),
  ]);
  return !searchesSnapshot.empty || !papersSnapshot.empty;
}

export function getProjectIdFromReviewProcessId(reviewProcessId: string): string {
  const normalized = reviewProcessId.trim();
  const projectId = normalized.startsWith(REVIEW_PROCESS_PREFIX)
    ? normalized.slice(REVIEW_PROCESS_PREFIX.length)
    : normalized;

  if (!projectId) {
    throw new BadRequestError('Review process ID is required', 'INVALID_REVIEW_PROCESS_ID');
  }

  return projectId;
}

export function calculateReviewProcessProgress(assignedCount: number, eligibleCount: number): number {
  if (eligibleCount <= 0) return 0;
  return Math.min(100, Math.round((assignedCount / eligibleCount) * 100));
}

type ReviewProcessSnapshot = {
  reviewProcessId: string;
  reviewProcessName: string;
  statusText: string;
  progressPercent: number;
  existingPaperIds: string[];
};

type ReviewProcessProject = {
  name?: unknown;
  title?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  reviewProcess?: unknown;
};

type ReviewProcessAssignment = {
  id?: unknown;
  paperId?: unknown;
};

type ReviewProcessPaper = Pick<Paper, 'id' | 'status' | 'isDuplicate'> & {
  isConflict?: boolean;
};

export function buildReviewProcessOverview(
  reviewProcessId: string,
  projectId: string,
  project: ReviewProcessProject,
  assignments: ReviewProcessAssignment[],
  papers: ReviewProcessPaper[],
  now = new Date().toISOString(),
  qualityAssessmentStatistics?: {
    totalPapers: number;
    highQualityPapers: number;
    lowQualityPapers: number;
    inProgressPapers: number;
    notStartedPapers: number;
    hasSetupCriteria: boolean;
  },
) {
  const existingPaperIdSet = new Set(papers.map((p) => p.id));
  const paperIds = Array.from(
    new Set(
      assignments
        .map((assignment) => String(assignment.paperId || assignment.id || '').trim())
        .filter((id) => id && existingPaperIdSet.has(id)),
    ),
  );
  const assignedPaperIds = new Set(paperIds);
  // Duplicates leave the screening pool, so they never block or count toward Study Selection.
  const assignedPapers = papers.filter((paper) => assignedPaperIds.has(paper.id) && isPaperPoolVisible(paper));
  const eligiblePapers = papers.filter(isPaperPoolVisible);
  const finalIncludedCount = assignedPapers.filter((paper) => paper.status === 'INCLUDED').length;
  const finalExcludedCount = assignedPapers.filter((paper) => paper.status === 'EXCLUDED').length;
  const configuredProcess = project.reviewProcess && typeof project.reviewProcess === 'object'
    ? project.reviewProcess as { name?: unknown; notes?: unknown }
    : undefined;
  const name = String(configuredProcess?.name || project.name || project.title || 'Systematic Literature Review');
  const createdAt = String(project.createdAt || now);
  const studySelectionProcessId = `sp_${projectId}`;
  const buildSelectionStatistics = (phase: 'TITLE_ABSTRACT' | 'FULL_TEXT') => {
    const conflictCount = assignedPapers.filter((paper) => paper.isConflict).length;
    const includedCount = assignedPapers.filter((paper) =>
      paper.status === 'INCLUDED' ||
      (phase === 'TITLE_ABSTRACT' && paper.status === 'SCREENING_FULL_TEXT'),
    ).length;
    const excludedCount = assignedPapers.filter((paper) => paper.status === 'EXCLUDED').length;
    const inScreeningCount = assignedPapers.filter((paper) =>
      !paper.isConflict && (
        (phase === 'TITLE_ABSTRACT' && paper.status === 'SCREENING_TITLE_ABSTRACT') ||
        (phase === 'FULL_TEXT' && paper.status === 'SCREENING_FULL_TEXT')
      ),
    ).length;
    const totalPapers = assignedPapers.length;
    const pendingCount = Math.max(
      totalPapers - includedCount - excludedCount - inScreeningCount - conflictCount,
      0,
    );

    return {
      studySelectionProcessId,
      totalPapers,
      includedCount,
      excludedCount,
      inScreeningCount,
      conflictCount,
      pendingCount,
      completionPercentage: totalPapers > 0
        ? Math.round(((includedCount + excludedCount) / totalPapers) * 100)
        : 0,
      exclusionReasonBreakdown: [],
    };
  };
  const titleAbstractStatistics = buildSelectionStatistics('TITLE_ABSTRACT');
  const fullTextStatistics = buildSelectionStatistics('FULL_TEXT');
  const selectionConflictCount = assignedPapers.filter((paper) => paper.isConflict).length;
  const finalSelectionIncludedCount = assignedPapers.filter((paper) => paper.status === 'INCLUDED').length;
  const unresolvedSelectionCount = assignedPapers.filter((paper) =>
    paper.isConflict || !['INCLUDED', 'EXCLUDED'].includes(paper.status),
  ).length;
  const selectionStatistics = {
    studySelectionProcessId,
    totalPapers: assignedPapers.length,
    includedCount: finalSelectionIncludedCount,
    excludedCount: finalExcludedCount,
    inScreeningCount: assignedPapers.filter((paper) =>
      paper.status === 'SCREENING_TITLE_ABSTRACT' || paper.status === 'SCREENING_FULL_TEXT',
    ).length,
    conflictCount: selectionConflictCount,
    pendingCount: Math.max(
      assignedPapers.length - finalSelectionIncludedCount - finalExcludedCount
        - assignedPapers.filter((paper) =>
          paper.status === 'SCREENING_TITLE_ABSTRACT' || paper.status === 'SCREENING_FULL_TEXT',
        ).length - selectionConflictCount,
      0,
    ),
    completionPercentage: assignedPapers.length > 0
      ? Math.round(((finalSelectionIncludedCount + finalExcludedCount) / assignedPapers.length) * 100)
      : 0,
    exclusionReasonBreakdown: [],
  };

  const studySelectionMeta = ((project as any)?.studySelection || {}) as {
    status?: number;
    statusText?: string;
    startedAt?: string;
    completedAt?: string | null;
  };
  const storedStudySelectionStatus = typeof studySelectionMeta.status === 'number' ? studySelectionMeta.status : 1;
  // A previously completed phase may still contain papers awaiting full-text
  // screening. Keep it active until every assigned paper has a final decision.
  const studySelectionStatus = storedStudySelectionStatus === 2 && unresolvedSelectionCount > 0
    ? 1
    : storedStudySelectionStatus;
  const studySelectionStatusText = studySelectionStatus === 1
    ? 'InProgress'
    : studySelectionMeta.statusText || (studySelectionStatus === 2 ? 'Completed' : 'NotStarted');
  const studySelectionStartedAt = studySelectionMeta.startedAt || createdAt;
  const studySelectionCompletedAt = studySelectionStatus === 2 ? studySelectionMeta.completedAt || null : null;

  const qualityAssessmentMeta = ((project as any)?.qualityAssessment || {}) as {
    status?: number;
    statusText?: string;
    startedAt?: string;
    completedAt?: string | null;
  };
  const qualityAssessmentStatus = typeof qualityAssessmentMeta.status === 'number' ? qualityAssessmentMeta.status : 0;
  const qualityAssessmentStatusText = qualityAssessmentMeta.statusText || (qualityAssessmentStatus === 2 ? 'Completed' : qualityAssessmentStatus === 1 ? 'InProgress' : 'NotStarted');
  const qualityAssessmentStartedAt = qualityAssessmentMeta.startedAt || null;
  const qualityAssessmentCompletedAt = qualityAssessmentMeta.completedAt || null;

  const dataExtractionMeta = ((project as any)?.dataExtraction || {}) as {
    status?: number;
    statusText?: string;
    startedAt?: string;
    completedAt?: string | null;
  };
  const dataExtractionStatus = typeof dataExtractionMeta.status === 'number' ? dataExtractionMeta.status : 0;
  const dataExtractionStatusText = dataExtractionMeta.statusText || (dataExtractionStatus === 2 ? 'Completed' : dataExtractionStatus === 1 ? 'InProgress' : 'NotStarted');
  const dataExtractionStartedAt = dataExtractionMeta.startedAt || null;
  const dataExtractionCompletedAt = dataExtractionMeta.completedAt || null;

  const synthesisMeta = ((project as any)?.synthesis || {}) as {
    status?: number;
    statusText?: string;
    startedAt?: string;
    completedAt?: string | null;
  };
  const synthesisStatus = typeof synthesisMeta.status === 'number' ? synthesisMeta.status : 0;
  const synthesisStatusText = synthesisMeta.statusText || (synthesisStatus === 2 ? 'Completed' : synthesisStatus === 1 ? 'InProgress' : 'NotStarted');
  const synthesisStartedAt = synthesisMeta.startedAt || null;
  const synthesisCompletedAt = synthesisMeta.completedAt || null;

  const identificationMeta = ((project as any)?.identification || {}) as {
    status?: number;
    statusText?: string;
  };
  const identificationStatus = typeof identificationMeta.status === 'number' ? identificationMeta.status : 0;
  const identificationStatusText = identificationMeta.statusText || (identificationStatus === 2 ? 'Completed' : identificationStatus === 1 ? 'InProgress' : 'NotStarted');

  const isExplicitlyCompleted = (configuredProcess as any)?.status === 2 || (configuredProcess as any)?.statusText === 'Completed';
  const isAllPhasesCompleted = identificationStatus === 2 && studySelectionStatus === 2 && qualityAssessmentStatus === 2 && dataExtractionStatus === 2 && synthesisStatus === 2;
  const identificationIsIncomplete = identificationStatusText !== 'Completed';
  const reviewProcessStatus = identificationIsIncomplete
    ? identificationStatusText === 'NotStarted' && (configuredProcess as any)?.status === 0 ? 0 : 1
    : (isExplicitlyCompleted || isAllPhasesCompleted) ? 2 : ((configuredProcess as any)?.status === 0 ? 0 : 1);
  const reviewProcessStatusText = reviewProcessStatus === 2 ? 'Completed' : (reviewProcessStatus === 0 ? 'NotStarted' : 'InProgress');

  return {
    id: reviewProcessId,
    processId: reviewProcessId,
    projectId,
    name,
    processName: name,
    statusText: reviewProcessStatusText,
    status: reviewProcessStatus,
    currentPhase: studySelectionStatus === 2 ? 2 : 1,
    currentPhaseText: studySelectionStatus === 2 ? 'Extraction/Quality' : 'Screening',
    progressPercent: calculateReviewProcessProgress(assignedPapers.length, eligiblePapers.length),
    totalPapersImported: assignedPapers.length,
    totalIncludedPapers: finalIncludedCount,
    totalExcludedPapers: finalExcludedCount,
    identificationProcess: {
      id: `ip_${projectId}`,
      reviewProcessId,
      status: identificationStatus,
      statusText: identificationStatusText,
      createdAt,
      modifiedAt: String(project.updatedAt || createdAt),
    },
    studySelectionProcess: {
      id: studySelectionProcessId,
      reviewProcessId,
      notes: null,
      startedAt: studySelectionStartedAt,
      completedAt: studySelectionCompletedAt,
      status: studySelectionStatus,
      statusText: studySelectionStatusText,
      createdAt,
      modifiedAt: String(project.updatedAt || createdAt),
      selectionStatistics,
      phaseStatistics: {
        titleAbstract: titleAbstractStatistics,
        fullText: fullTextStatistics,
      },
    },
    qualityAssessmentProcess: {
      id: `qa_${projectId}`,
      reviewProcessId,
      notes: null,
      status: qualityAssessmentStatus,
      statusText: qualityAssessmentStatusText,
      startedAt: qualityAssessmentStartedAt,
      completedAt: qualityAssessmentCompletedAt,
      createdAt,
      modifiedAt: String(project.updatedAt || createdAt),
      qualityStatistics: {
        qualityAssessmentProcessId: `qa_${projectId}`,
        totalPapers: qualityAssessmentStatistics?.totalPapers ?? finalIncludedCount,
        highQualityPapers: qualityAssessmentStatistics?.highQualityPapers ?? 0,
        lowQualityPapers: qualityAssessmentStatistics?.lowQualityPapers ?? 0,
        inProgressPapers: qualityAssessmentStatistics?.inProgressPapers ?? 0,
        notStartedPapers: qualityAssessmentStatistics?.notStartedPapers ?? finalIncludedCount,
        hasSetupCriteria: qualityAssessmentStatistics?.hasSetupCriteria ?? false,
      },
    },
    dataExtractionProcess: {
      id: `de_${projectId}`,
      reviewProcessId,
      status: dataExtractionStatus,
      statusText: dataExtractionStatusText,
      startedAt: dataExtractionStartedAt,
      completedAt: dataExtractionCompletedAt,
      notes: null,
      createdAt,
      modifiedAt: String(project.updatedAt || createdAt),
    },
    synthesisProcess: {
      id: `sy_${projectId}`,
      reviewProcessId,
      status: synthesisStatus,
      statusText: synthesisStatusText,
      startedAt: synthesisStartedAt,
      completedAt: synthesisCompletedAt,
      createdAt,
      modifiedAt: String(project.updatedAt || createdAt),
    },
    startedAt: (configuredProcess as any)?.startedAt || createdAt,
    completedAt: reviewProcessStatus === 2
      ? (configuredProcess as any)?.completedAt || (isAllPhasesCompleted ? (synthesisCompletedAt || now) : null)
      : null,
    notes: typeof configuredProcess?.notes === 'string'
      ? configuredProcess.notes
      : 'Primary review process running on Firebase backend.',
    createdAt,
    modifiedAt: String(project.updatedAt || createdAt),
  };
}

type PaperPoolQueryOptions = Parameters<PapersService['listPaperPool']>[1];

export class ReviewProcessesService {
  private papersService = new PapersService();

  async createProjectReviewProcess(
    projectId: string,
    input: { name: string; notes?: string | null },
    userId: string,
    isGlobalAdmin = false,
  ) {
    const normalizedProjectId = projectId.trim();
    if (!normalizedProjectId) {
      throw new BadRequestError('Project ID is required', 'PROJECT_ID_REQUIRED');
    }

    const projectRef = db.collection('projects').doc(normalizedProjectId);
    const processId = `rp_${normalizedProjectId}`;
    const now = new Date().toISOString();

    await db.runTransaction(async (transaction: Transaction) => {
      const projectDoc = await transaction.get(projectRef);
      if (!projectDoc.exists) {
        throw new NotFoundError('Project not found');
      }

      if (!isGlobalAdmin) {
        const project = projectDoc.data() as { ownerId?: unknown };
        const memberDoc = await transaction.get(projectRef.collection('members').doc(userId));
        if (!memberDoc.exists && project.ownerId !== userId) {
          throw new ForbiddenError('You are not allowed to create a review process for this project');
        }
        const role = memberDoc.exists ? String(memberDoc.data()?.role || '') : 'OWNER';
        if (!['OWNER', 'ADMIN'].includes(role)) {
          throw new ForbiddenError('Only the project owner can create a review process');
        }
      }

      if (projectDoc.data()?.reviewProcess) {
        throw new ConflictError('A review process already exists for this project', 'REVIEW_PROCESS_EXISTS');
      }

      transaction.update(projectRef, {
        reviewProcess: {
          id: processId,
          projectId: normalizedProjectId,
          name: input.name.trim(),
          notes: input.notes?.trim() || '',
          createdBy: userId,
          createdAt: now,
          updatedAt: now,
        },
        updatedAt: now,
      });
    });

    return this.getOverview(processId, userId, isGlobalAdmin);
  }

  private async assertCanViewProcess(reviewProcessId: string, userId: string, isGlobalAdmin: boolean) {
    const projectId = getProjectIdFromReviewProcessId(reviewProcessId);
    const projectRef = db.collection('projects').doc(projectId);
    const projectDoc = await projectRef.get();

    if (!projectDoc.exists) {
      throw new NotFoundError('Project for review process not found');
    }

    if (isGlobalAdmin) {
      return { projectId, projectRef, project: projectDoc.data() as ReviewProcessProject };
    }

    const project = projectDoc.data() as ReviewProcessProject & { ownerId?: unknown };
    const memberDoc = await projectRef.collection('members').doc(userId).get();
    if (!memberDoc.exists && project.ownerId !== userId) {
      throw new ForbiddenError('You are not a member of this project');
    }

    return { projectId, projectRef, project };
  }

  async getOverview(reviewProcessId: string, userId: string, isGlobalAdmin = false) {
    const { projectId, projectRef, project } = await this.assertCanViewProcess(
      reviewProcessId,
      userId,
      isGlobalAdmin,
    );
    const [assignmentsSnapshot, papersSnapshot, templatesSnapshot, searchExecutionsSnapshot] = await Promise.all([
      projectRef.collection(ASSIGNMENT_COLLECTION).get(),
      papersForProject(projectRef).get(),
      projectRef.collection('qualityTemplates').get(),
      projectRef.collection('searchExecutions').limit(1).get(),
    ]);

    const identification = ((project as any).identification || {}) as Record<string, unknown>;
    const hasWork = !searchExecutionsSnapshot.empty || !papersSnapshot.empty;
    const storedIdentificationStatus = typeof identification.status === 'number'
      ? identification.status
      : 0;
    const storedIdentificationStatusText = String(identification.statusText || (
      storedIdentificationStatus === 2 ? 'Completed' : storedIdentificationStatus === 1 ? 'InProgress' : 'NotStarted'
    ));
    const normalizedIdentification = !hasWork && storedIdentificationStatusText === 'Completed'
      ? {
          ...identification,
          status: identification.startedAt ? 1 : 0,
          statusText: identification.startedAt ? 'InProgress' : 'NotStarted',
          completedAt: null,
        }
      : identification;
    const overviewProject = { ...project, identification: normalizedIdentification };

    const assignments: ReviewProcessAssignment[] = assignmentsSnapshot.docs.map((doc: QueryDocumentSnapshot) => doc.data() as ReviewProcessAssignment);
    const papers: ReviewProcessPaper[] = papersSnapshot.docs.map((doc: QueryDocumentSnapshot) => ({
      ...(doc.data() as Omit<ReviewProcessPaper, 'id'>),
      id: String((doc.data() as { id?: unknown }).id || doc.id),
    }));
    const processPaperIds = new Set(
      assignments
        .map((assignment: ReviewProcessAssignment) => String(assignment.paperId || assignment.id || '').trim())
        .filter(Boolean),
    );
    // Auto-heal orphan assignments for deleted papers
    const orphanAssignments = assignmentsSnapshot.docs.filter((doc: QueryDocumentSnapshot) => {
      const data = doc.data() as ReviewProcessAssignment;
      const paperId = String(data.paperId || data.id || doc.id || '').trim();
      return !papers.some((p) => p.id === paperId);
    });
    if (orphanAssignments.length > 0) {
      const cleanupBatch = db.batch();
      orphanAssignments.forEach((doc) => cleanupBatch.delete(doc.ref));
      cleanupBatch.commit().catch(() => {});
    }

    const includedPapers = papersSnapshot.docs.filter((doc: QueryDocumentSnapshot) => {
      const data = doc.data() as ReviewProcessPaper & { id?: unknown };
      const paperId = String(data.id || doc.id);
      return processPaperIds.has(paperId) && data.status === 'INCLUDED' && data.isDuplicate !== true;
    });
    const assessmentSnapshots = await Promise.all(includedPapers.map((paperDoc: QueryDocumentSnapshot) =>
      paperDoc.ref.collection('qualityAssessments').get(),
    ));
    let highQualityPapers = 0;
    let lowQualityPapers = 0;
    let inProgressPapers = 0;
    let notStartedPapers = 0;
    includedPapers.forEach((paperDoc: QueryDocumentSnapshot, index: number) => {
      const paper = paperDoc.data() as { qualityResolution?: { finalDecision?: unknown } };
      const rawDecision = paper.qualityResolution?.finalDecision;
      const finalDecision = Number(rawDecision);
      if ((rawDecision === 0 || rawDecision === 1 || rawDecision === '0' || rawDecision === '1')) {
        if (finalDecision === 1) highQualityPapers += 1;
        else lowQualityPapers += 1;
      } else if (assessmentSnapshots[index].empty) {
        notStartedPapers += 1;
      } else {
        inProgressPapers += 1;
      }
    });

    return buildReviewProcessOverview(
      reviewProcessId,
      projectId,
      overviewProject,
      assignments,
      papers,
      new Date().toISOString(),
      {
        totalPapers: includedPapers.length,
        highQualityPapers,
        lowQualityPapers,
        inProgressPapers,
        notStartedPapers,
        hasSetupCriteria: hasCriteria(templatesSnapshot.docs.map((doc: QueryDocumentSnapshot) =>
          normalizeStrategy(projectId, doc.id, doc.data()))),
      },
    );
  }

  private async assertCanManageProcess(reviewProcessId: string, userId: string, isGlobalAdmin: boolean) {
    const projectId = getProjectIdFromReviewProcessId(reviewProcessId);
    const projectRef = db.collection('projects').doc(projectId);
    const projectDoc = await projectRef.get();

    if (!projectDoc.exists) {
      throw new NotFoundError('Project for review process not found');
    }

    if (isGlobalAdmin) {
      return { projectId, projectRef, project: projectDoc.data() as Record<string, unknown> };
    }

    const project = projectDoc.data() as Record<string, unknown>;
    const memberDoc = await projectRef.collection('members').doc(userId).get();
    const role = memberDoc.exists ? String(memberDoc.data()?.role || 'VIEWER') : project.ownerId === userId ? 'OWNER' : null;

    if (!role || !['OWNER', 'ADMIN'].includes(role)) {
      throw new ForbiddenError('Only project leaders can add papers to a review process');
    }

    return { projectId, projectRef, project };
  }

  private async getSnapshot(
    reviewProcessId: string,
    projectId: string,
    project: Record<string, unknown>,
  ): Promise<ReviewProcessSnapshot> {
    const assignmentsSnapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection(ASSIGNMENT_COLLECTION)
      .get();
    const eligiblePapers = await this.papersService.listPaperPool(projectId, {
      pageNumber: 1,
      pageSize: 100,
    });

    const existingPaperIds = assignmentsSnapshot.docs
      .map((doc: QueryDocumentSnapshot) => String(doc.data().paperId || doc.id))
      .filter(Boolean);
    const configuredProcess = project.reviewProcess && typeof project.reviewProcess === 'object'
      ? project.reviewProcess as { name?: unknown }
      : undefined;

    return {
      reviewProcessId,
      reviewProcessName: String(configuredProcess?.name || project.name || project.title || 'Systematic Literature Review'),
      statusText: 'InProgress',
      progressPercent: calculateReviewProcessProgress(existingPaperIds.length, eligiblePapers.totalCount),
      existingPaperIds,
    };
  }

  async addSelectedPapers(
    reviewProcessId: string,
    paperIds: string[],
    userId: string,
    isGlobalAdmin = false,
  ) {
    const { projectId, projectRef, project } = await this.assertCanManageProcess(reviewProcessId, userId, isGlobalAdmin);
    const uniquePaperIds = Array.from(new Set(paperIds.map((paperId) => paperId.trim()).filter(Boolean)));

    if (!uniquePaperIds.length) {
      throw new BadRequestError('At least one paper is required', 'EMPTY_PAPER_SELECTION');
    }

    const papersRef = papersForProject(projectRef);
    const assignmentsRef = projectRef.collection(ASSIGNMENT_COLLECTION);
    const [paperSnapshots, assignmentSnapshots] = await Promise.all([
      Promise.all(uniquePaperIds.map((paperId) => papersRef.doc(paperId).get())),
      Promise.all(uniquePaperIds.map((paperId) => assignmentsRef.doc(paperId).get())),
    ]);

    const missingPaperIds = paperSnapshots
      .map((snapshot: DocumentSnapshot, index: number) => snapshot.exists ? null : uniquePaperIds[index])
      .filter((paperId: string | null): paperId is string => Boolean(paperId));

    if (missingPaperIds.length) {
      throw new NotFoundError(`Paper not found: ${missingPaperIds.join(', ')}`);
    }

    const batch = db.batch();
    const now = new Date().toISOString();
    let inserted = 0;
    let skippedAsDuplicate = 0;

    paperSnapshots.forEach((paperSnapshot: DocumentSnapshot, index: number) => {
      const paper = paperSnapshot.data() as Paper;
      const assignmentSnapshot = assignmentSnapshots[index];

      if (assignmentSnapshot.exists || !isPaperPoolVisible(paper)) {
        skippedAsDuplicate += 1;
        return;
      }

      const paperId = uniquePaperIds[index];
      batch.set(assignmentsRef.doc(paperId), {
        id: paperId,
        projectId,
        reviewProcessId,
        paperId,
        status: 'ASSIGNED',
        assignedBy: userId,
        assignedAt: now,
        updatedAt: now,
      });
      inserted += 1;
    });

    if (inserted > 0) {
      await batch.commit();
    }

    const snapshot = await this.getSnapshot(reviewProcessId, projectId, project);
    return {
      inserted,
      skippedAsDuplicate,
      reviewProcessSnapshot: snapshot,
    };
  }

  async addPapersFromFilterSetting(
    reviewProcessId: string,
    filterSettingId: string,
    userId: string,
    isGlobalAdmin = false,
  ) {
    const { projectId } = await this.assertCanManageProcess(reviewProcessId, userId, isGlobalAdmin);
    const filterDoc = await db
      .collection('projects')
      .doc(projectId)
      .collection('filterSettings')
      .doc(filterSettingId)
      .get();

    if (!filterDoc.exists) {
      throw new NotFoundError('Saved filter not found');
    }

    const setting = filterDoc.data() as { searchText?: string; filters?: Record<string, unknown> };
    const filters = setting.filters || {};
    const options: PaperPoolQueryOptions = {
      searchText: setting.searchText || undefined,
      keyword: typeof filters.keyword === 'string' ? filters.keyword : undefined,
      yearFrom: typeof filters.yearFrom === 'number' ? filters.yearFrom : undefined,
      yearTo: typeof filters.yearTo === 'number' ? filters.yearTo : undefined,
      paperSource: typeof filters.paperSource === 'string' ? filters.paperSource : undefined,
      searchSourceId: typeof filters.searchSourceId === 'string' ? filters.searchSourceId : undefined,
      importBatchId: typeof filters.importBatchId === 'string' ? filters.importBatchId : undefined,
      doiState: filters.doiState as PaperPoolQueryOptions['doiState'],
      fullTextState: filters.fullTextState as PaperPoolQueryOptions['fullTextState'],
      onlyUnused: filters.onlyUnused === true,
      recentlyImported: filters.recentlyImported === true,
      pageNumber: 1,
      pageSize: 100,
    };

    const firstPage = await this.papersService.listPaperPool(projectId, options);
    const allItems = [...firstPage.items];

    for (let pageNumber = 2; pageNumber <= firstPage.totalPages; pageNumber += 1) {
      const page = await this.papersService.listPaperPool(projectId, { ...options, pageNumber });
      allItems.push(...page.items);
    }

    const result = await this.addSelectedPapers(
      reviewProcessId,
      allItems.map((paper) => paper.id),
      userId,
      isGlobalAdmin,
    );

    return {
      inserted: result.inserted,
      skippedAsDuplicate: result.skippedAsDuplicate,
      matchedTotal: firstPage.totalCount,
      processSnapshot: {
        processId: result.reviewProcessSnapshot.reviewProcessId,
        processName: result.reviewProcessSnapshot.reviewProcessName,
        statusText: result.reviewProcessSnapshot.statusText,
        progressPercent: result.reviewProcessSnapshot.progressPercent,
        existingPaperIds: result.reviewProcessSnapshot.existingPaperIds,
      },
    };
  }

  async reopenPhase(
    reviewProcessId: string,
    phase: string | number,
    userId: string,
    isGlobalAdmin = false,
  ) {
    const projectId = getProjectIdFromReviewProcessId(reviewProcessId);

    const projectRef = db.collection('projects').doc(projectId);
    const projectDoc = await projectRef.get();
    if (!projectDoc.exists) {
      throw new NotFoundError('Project not found');
    }

    if (!isGlobalAdmin) {
      const project = projectDoc.data() as { ownerId?: unknown };
      const memberDoc = await projectRef.collection('members').doc(userId).get();
      const rawRole = memberDoc.exists ? memberDoc.data()?.role : (project.ownerId === userId ? 'OWNER' : null);
      const role = normalizeProjectRole(rawRole);
      if (role !== 'OWNER') {
        throw new ForbiddenError('Only project leaders can reopen review phases');
      }
    }

    const now = new Date().toISOString();
    const phaseKey = String(phase).trim().toLowerCase();
    const updatePayload: Record<string, any> = {};

    if (phaseKey === '1' || phaseKey === 'screening' || phaseKey === 'studyselection') {
      updatePayload.studySelection = {
        status: 1,
        statusText: 'InProgress',
        completedAt: null,
        updatedAt: now,
      };
    } else if (phaseKey === '2' || phaseKey === 'extraction' || phaseKey === 'dataextraction') {
      updatePayload.dataExtraction = {
        status: 1,
        statusText: 'InProgress',
        completedAt: null,
        updatedAt: now,
      };
    } else if (phaseKey === '3' || phaseKey === 'quality' || phaseKey === 'qualityassessment') {
      updatePayload.qualityAssessment = {
        status: 1,
        statusText: 'InProgress',
        completedAt: null,
        updatedAt: now,
      };
    } else if (phaseKey === '4' || phaseKey === 'synthesis') {
      updatePayload.synthesis = {
        status: 1,
        statusText: 'InProgress',
        completedAt: null,
        updatedAt: now,
      };
    } else if (phaseKey === '0' || phaseKey === 'identification') {
      updatePayload.identification = {
        status: 1,
        statusText: 'InProgress',
        completedAt: null,
        updatedAt: now,
      };
    } else {
      throw new BadRequestError(`Unknown phase: ${phase}`, 'INVALID_PHASE');
    }

    await projectRef.set(updatePayload, { merge: true });

    return this.getOverview(reviewProcessId, userId, isGlobalAdmin);
  }

  async completeReviewProcess(
    reviewProcessId: string,
    userId: string,
    isGlobalAdmin = false,
  ) {
    const { projectId, projectRef, project } = await this.assertCanManageProcess(
      reviewProcessId,
      userId,
      isGlobalAdmin,
    );

    const identification = (project as Record<string, any>).identification || {};
    const identificationStatus = typeof identification.status === 'number' ? identification.status : 0;
    const identificationStatusText = identification.statusText || (
      identificationStatus === 2 ? 'Completed' : identificationStatus === 1 ? 'InProgress' : 'NotStarted'
    );
    if (identificationStatusText !== 'Completed' || !(await hasIdentificationWork(projectId))) {
      throw new ConflictError('Complete the Identification phase before completing the review process', 'IDENTIFICATION_INCOMPLETE');
    }

    const now = new Date().toISOString();
    const currentReviewProcess = (project as any)?.reviewProcess;

    await projectRef.set(
      {
        reviewProcess: {
          ...(typeof currentReviewProcess === 'object' && currentReviewProcess ? currentReviewProcess : {}),
          id: reviewProcessId,
          projectId,
          status: 2,
          statusText: 'Completed',
          completedAt: now,
          updatedAt: now,
        },
        updatedAt: now,
      },
      { merge: true },
    );

    return this.getOverview(reviewProcessId, userId, isGlobalAdmin);
  }

  async startReviewProcess(
    reviewProcessId: string,
    userId: string,
    isGlobalAdmin = false,
  ) {
    const { projectId, projectRef, project } = await this.assertCanManageProcess(
      reviewProcessId,
      userId,
      isGlobalAdmin,
    );

    const now = new Date().toISOString();
    const currentReviewProcess = (project as any)?.reviewProcess;

    await projectRef.set(
      {
        reviewProcess: {
          ...(typeof currentReviewProcess === 'object' && currentReviewProcess ? currentReviewProcess : {}),
          id: reviewProcessId,
          projectId,
          status: 1,
          statusText: 'InProgress',
          startedAt: (currentReviewProcess as any)?.startedAt || now,
          completedAt: null,
          updatedAt: now,
        },
        updatedAt: now,
      },
      { merge: true },
    );

    return this.getOverview(reviewProcessId, userId, isGlobalAdmin);
  }
}
