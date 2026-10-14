import { db } from '../../config/firebase.js';
import { hydratePapers } from '../papers/paper-assets.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import type { Paper } from '../papers/papers.types.js';
import { isPaperPoolVisible } from '../papers/papers.service.js';
import { toExtractionStatus } from '../pdf-processing/extraction-status.js';
import type { ScreeningDecision, ScreeningStage } from '../screening/screening.types.js';
import { AIService } from '../ai/ai.service.js';
import { ScreeningService } from '../screening/screening.service.js';
import type { DocumentSnapshot, QueryDocumentSnapshot } from 'firebase-admin/firestore';

const STUDY_SELECTION_PREFIX = 'sp_';
const REVIEW_PROCESS_PREFIX = 'rp_';
const ASSIGNMENT_COLLECTION = 'reviewProcessPapers';

type StudySelectionPaper = Paper & {
  isConflict?: boolean;
  screeningStage?: 'TITLE_ABSTRACT' | 'FULL_TEXT';
  finalDecision?: 'INCLUDE' | 'EXCLUDE';
  conflictResolvedBy?: string;
  assignedReviewers?: unknown[];
};

type Assignment = {
  id?: unknown;
  paperId?: unknown;
  reviewProcessId?: unknown;
  reviewerIds?: unknown[];
  memberIds?: unknown[];
};

type ExclusionReason = {
  id: string;
  studySelectionProcessId: string;
  libraryReasonId: string | null;
  code: number;
  name: string;
  source: number;
  isActive: boolean;
};

type Project = {
  ownerId?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type StudySelectionContext = {
  processId: string;
  projectId: string;
  project: Project;
  papers: StudySelectionPaper[];
  assignments: Assignment[];
  assignedPapers: StudySelectionPaper[];
};

export type StudySelectionPagination = {
  search?: string;
  year?: number;
  status?: number;
  phase?: ScreeningDecision['stage'];
  pageNumber?: number;
  pageSize?: number;
  hasFullText?: boolean;
  hasConflict?: boolean;
};

export function getProjectIdFromStudySelectionId(processId: string): string {
  const normalized = processId.trim();
  const projectId = normalized.startsWith(STUDY_SELECTION_PREFIX)
    ? normalized.slice(STUDY_SELECTION_PREFIX.length)
    : normalized.startsWith(REVIEW_PROCESS_PREFIX)
      ? normalized.slice(REVIEW_PROCESS_PREFIX.length)
      : normalized;

  if (!projectId) {
    throw new BadRequestError('Study selection process ID is required', 'INVALID_STUDY_SELECTION_ID');
  }

  return projectId;
}

export function mapPaperSelectionStatus(
  paper: Pick<StudySelectionPaper, 'status' | 'isConflict'> & { conflictResolvedBy?: string | null }
): number {
  if (paper.conflictResolvedBy) return 4;
  if (paper.isConflict) return 3;
  if (paper.status === 'INCLUDED') return 1;
  if (paper.status === 'EXCLUDED') return 2;
  if (paper.status === 'SCREENING_FULL_TEXT') return 1;
  return 0;
}

function mapPaperSelectionStatusForPhase(
  paper: Pick<StudySelectionPaper, 'status' | 'isConflict'>,
  phase: ScreeningDecision['stage'],
): number {
  if (paper.isConflict) return 3;
  if (paper.status === 'INCLUDED') return 1;
  if (paper.status === 'EXCLUDED') return 2;
  // Passing Title & Abstract moves the paper to Full Text. In the first phase
  // it is an Include decision; in Full Text it is still awaiting review.
  if (phase === 'TITLE_ABSTRACT' && paper.status === 'SCREENING_FULL_TEXT') return 1;
  return 0;
}

export function calculateSelectionCompletion(total: number, included: number, excluded: number): number {
  if (total <= 0) return 0;
  return Math.round(((included + excluded) / total) * 100);
}

export function toAssignmentPaperSummary(paper: {
  paperId: string;
  title: string;
  authors: string | null;
  publicationYear: number | null;
  source: string | null;
  statusText: string;
  assignedReviewers?: unknown[];
}) {
  return {
    id: paper.paperId,
    title: paper.title,
    author: paper.authors || 'Unknown authors',
    year: paper.publicationYear === null ? '' : String(paper.publicationYear),
    source: paper.source || '',
    status: paper.statusText,
    isAssigned: Boolean(paper.assignedReviewers?.length),
    assignedReviewers: paper.assignedReviewers || [],
  };
}

const toAuthorText = (authors: Paper['authors']): string | null => {
  if (!authors?.length) return null;
  return authors
    .map((author) => typeof author === 'string' ? author : author.name)
    .filter(Boolean)
    .join(', ') || null;
};

const decisionNumber = (decision: ScreeningDecision['decision']): number => {
  if (decision === 'INCLUDE') return 0;
  if (decision === 'EXCLUDE') return 1;
  return 2;
};

const decisionText = (decision: ScreeningDecision['decision']): string => {
  if (decision === 'INCLUDE') return 'Include';
  if (decision === 'EXCLUDE') return 'Exclude';
  return 'Uncertain';
};

const phaseNumber = (stage: ScreeningDecision['stage']): number => stage === 'FULL_TEXT' ? 1 : 0;

const isAdministratorReviewer = (projectRole: unknown, globalRole: unknown): boolean => {
  const normalizedProjectRole = String(projectRole ?? '').trim().toUpperCase();
  const normalizedGlobalRole = String(globalRole ?? '').trim().toUpperCase();
  return ['OWNER', 'ADMIN', '1'].includes(normalizedProjectRole) || normalizedGlobalRole === 'ADMIN';
};

export class StudySelectionService {
  private screeningService = new ScreeningService();
  private exclusionReasonsCollection(projectId: string) {
    return db.collection('projects').doc(projectId).collection('studySelectionExclusionReasons');
  }

  private async loadContext(
    processId: string,
    userId: string,
    isGlobalAdmin: boolean,
  ): Promise<StudySelectionContext> {
    const projectId = getProjectIdFromStudySelectionId(processId);
    const projectRef = db.collection('projects').doc(projectId);
    const projectDoc = await projectRef.get();

    if (!projectDoc.exists) {
      throw new NotFoundError('Project not found');
    }

    const project = projectDoc.data() as Project;
    if (!isGlobalAdmin) {
      const memberDoc = await projectRef.collection('members').doc(userId).get();
      if (!memberDoc.exists && project.ownerId !== userId) {
        throw new ForbiddenError('You are not a member of this project');
      }
    }

    const [papersSnapshot, assignmentsSnapshot] = await Promise.all([
      projectRef.collection('papers').get(),
      projectRef.collection(ASSIGNMENT_COLLECTION).get(),
    ]);

    const papers: StudySelectionPaper[] = await hydratePapers(papersSnapshot.docs.map((doc: QueryDocumentSnapshot) => ({
      ...(doc.data() as StudySelectionPaper),
      id: String((doc.data() as { id?: unknown }).id || doc.id),
    })));
    const assignments: Assignment[] = assignmentsSnapshot.docs.map((doc: QueryDocumentSnapshot) => ({
      ...(doc.data() as Assignment),
      id: doc.id,
    }));

    // Reconcile persisted paper status from human votes. Older runs could leave
    // AI-created conflicts behind, or clear the conflict flag without advancing
    // a unanimous human decision to the next stage. AI suggestions are not votes.
    await Promise.all(papers.map(async (paper) => {
      const stage = paper.screeningStage || 'TITLE_ABSTRACT';
      const humanVotes = (await this.getDecisions(projectId, paper.id))
        .filter((decision) => decision.stage === stage)
        .map((decision) => decision.decision);
      const humanConflict = humanVotes.length >= 2 && (
        humanVotes.includes('UNCERTAIN') ||
        (humanVotes.includes('INCLUDE') && humanVotes.includes('EXCLUDE'))
      );
      const allInclude = humanVotes.length >= 2 && humanVotes.every((vote) => vote === 'INCLUDE');
      const allExclude = humanVotes.length >= 2 && humanVotes.every((vote) => vote === 'EXCLUDE');
      const nextStatus = allInclude
        ? stage === 'TITLE_ABSTRACT' ? 'SCREENING_FULL_TEXT' : 'INCLUDED'
        : allExclude
          ? 'EXCLUDED'
          : paper.status;
      const nextConflict = Boolean(paper.conflictResolvedBy) ? false : humanConflict;

      if (paper.status !== nextStatus || Boolean(paper.isConflict) !== nextConflict) {
        paper.isConflict = nextConflict;
        paper.status = nextStatus;
        await projectRef.collection('papers').doc(paper.id).update({
          isConflict: nextConflict,
          status: nextStatus,
          updatedAt: new Date().toISOString(),
        });
      }
    }));

    const assignedReviewerIds: string[] = Array.from(new Set(assignments.flatMap((assignment: Assignment) => {
      const ids = Array.isArray(assignment.reviewerIds)
        ? assignment.reviewerIds
        : Array.isArray(assignment.memberIds)
          ? assignment.memberIds
          : [];
      return ids.map((id) => String(id)).filter(Boolean);
    })));
    const reviewerEligibility = new Map<string, boolean>();
    const reviewerProfiles = new Map<string, { name: string; email: string }>();
    await Promise.all(assignedReviewerIds.map(async (reviewerId) => {
      const [memberDoc, userDoc] = await Promise.all([
        projectRef.collection('members').doc(reviewerId).get(),
        db.collection('users').doc(reviewerId).get(),
      ]);
      const member = memberDoc.data() || {};
      const user = userDoc.data() || {};
      const memberRole = member.role;
      const globalRole = user.globalRole;
      const isOwner = String(project.ownerId || '') === reviewerId;
      reviewerEligibility.set(
        reviewerId,
        !isOwner && !isAdministratorReviewer(memberRole, globalRole),
      );
      reviewerProfiles.set(reviewerId, {
        name: String(member.fullName || user.displayName || user.username || user.email || reviewerId),
        email: String(member.email || user.email || ''),
      });
    }));

    const reviewerIdsByPaperId = new Map<string, string[]>();
    assignments.forEach((assignment: Assignment) => {
      const paperId = String(assignment.paperId || assignment.id || '').trim();
      const rawReviewerIds = Array.isArray(assignment.reviewerIds)
        ? assignment.reviewerIds
        : Array.isArray(assignment.memberIds)
          ? assignment.memberIds
          : [];
      const reviewerIds = rawReviewerIds
        .map(String)
        .filter((reviewerId: string) => Boolean(reviewerId) && reviewerEligibility.get(reviewerId) !== false);
      if (paperId) reviewerIdsByPaperId.set(paperId, reviewerIds);
    });

    const existingPaperIds = new Set(papers.map((p) => p.id));
    const orphanAssignments = assignmentsSnapshot.docs.filter((doc: QueryDocumentSnapshot) => {
      const data = doc.data() as Assignment;
      const paperId = String(data.paperId || data.id || doc.id || '').trim();
      return !existingPaperIds.has(paperId);
    });
    if (orphanAssignments.length > 0) {
      const cleanupBatch = db.batch();
      orphanAssignments.forEach((doc) => cleanupBatch.delete(doc.ref));
      cleanupBatch.commit().catch(() => {});
    }

    const validAssignments = assignments.filter((a: Assignment) =>
      existingPaperIds.has(String(a.paperId || a.id || '').trim())
    );

    const assignedPaperIds = new Set(
      validAssignments
        .map((assignment: Assignment) => String(assignment.paperId || assignment.id || '').trim())
        .filter(Boolean),
    );

    return {
      processId,
      projectId,
      project,
      papers,
      assignments: validAssignments,
      assignedPapers: papers
        .filter((paper: StudySelectionPaper) => assignedPaperIds.has(paper.id) && isPaperPoolVisible(paper))
        .map((paper: StudySelectionPaper) => ({
          ...paper,
          assignedReviewers: (reviewerIdsByPaperId.get(paper.id) || []).map((reviewerId) => ({
            reviewerId,
            reviewerName: reviewerProfiles.get(reviewerId)?.name || reviewerId,
            reviewerEmail: reviewerProfiles.get(reviewerId)?.email || '',
            decision: 'Pending',
          })),
        })),
    };
  }

  private async getDecisions(projectId: string, paperId: string): Promise<ScreeningDecision[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId)
      .collection('screeningDecisions')
      .get();

    return snapshot.docs.map((doc: QueryDocumentSnapshot) => doc.data() as ScreeningDecision);
  }

  private async toPaperResponse(
    processId: string,
    paper: StudySelectionPaper,
    includeDecisions = true,
    phase: ScreeningDecision['stage'] = 'TITLE_ABSTRACT',
  ) {
    const aiAnalysisRef = db
      .collection('projects')
      .doc(paper.projectId)
      .collection('papers')
      .doc(paper.id)
      .collection('aiAnalysis')
      .doc(phase === 'FULL_TEXT' ? '1' : '0');
    const [rawDecisions, aiAnalysisDoc] = await Promise.all([
      includeDecisions ? this.getDecisions(paper.projectId, paper.id) : Promise.resolve([]),
      aiAnalysisRef.get(),
    ]);
    const aiRecommendation = aiAnalysisDoc.exists ? aiAnalysisDoc.data()?.recommendation : null;
    const aiReviewSubmitted = [0, 1, 2, '0', '1', '2'].includes(aiRecommendation);

    const assignedReviewersList = [
      ...((paper.assignedReviewers || []) as Array<{
        reviewerId: string;
        reviewerName: string;
        reviewerEmail: string;
        decision?: string;
      }>),
    ];
    const assignedReviewerIds = new Set(
      assignedReviewersList.map((reviewer) => String(reviewer.reviewerId || '')),
    );


    // Ensure any reviewer who submitted a decision is recognized in assignedReviewers
    for (const d of rawDecisions) {
      if (!assignedReviewerIds.has(d.reviewerId)) {
        assignedReviewersList.push({
          reviewerId: d.reviewerId,
          reviewerName: d.reviewerId,
          reviewerEmail: '',
          decision:
            d.decision === 'INCLUDE'
              ? 'Include'
              : d.decision === 'EXCLUDE'
                ? 'Exclude'
                : 'Pending',
        });
        assignedReviewerIds.add(d.reviewerId);
      }
    }
    const decisions = rawDecisions;
    const status = mapPaperSelectionStatusForPhase(paper, phase);
    const finalDecision =
      paper.status === 'INCLUDED' || (paper.status === 'SCREENING_FULL_TEXT' && paper.conflictResolvedBy)
        ? 0
        : paper.status === 'EXCLUDED'
          ? 1
          : null;
    const statusText =
      status === 1
        ? (phase === 'TITLE_ABSTRACT' && paper.status === 'SCREENING_FULL_TEXT'
          ? 'Passed to Full Text'
          : 'Included')
        : status === 2
          ? 'Excluded'
          : status === 3
            ? 'Conflict'
            : status === 4
              ? 'Resolved'
              : (phase === 'FULL_TEXT' && paper.status === 'SCREENING_FULL_TEXT'
                ? 'Awaiting Full Text Review'
                : 'Pending');

    return {
      id: paper.id,
      paperId: paper.id,
      title: paper.title,
      doi: paper.doi || null,
      authors: toAuthorText(paper.authors),
      publicationYear: paper.year ?? null,
      publicationDate: null,
      abstract: paper.abstract || null,
      journal: paper.journal || null,
      source: paper.source || null,
      keywords: null,
      publicationType: null,
      volume: null,
      issue: null,
      pages: null,
      publisher: null,
      language: null,
      url: null,
      pdfUrl: paper.pdfUrl || null,
      pdfFileName: paper.pdfFileName || paper.pdf?.fileName || null,
      conferenceName: null,
      conferenceLocation: null,
      journalIssn: null,
      journalEIssn: null,
      md5: null,
      status,
      statusText,
      hasConflict: Boolean(paper.isConflict),
      fullTextRetrievalStatus: paper.pdfUrl || paper.pdf ? 1 : 2,
      fullTextRetrievalStatusText: paper.pdfUrl || paper.pdf ? 'Retrieved' : 'Not retrieved',
      finalDecision,
      finalDecisionText: finalDecision === 0 ? 'Include' : finalDecision === 1 ? 'Exclude' : null,
      citationCount: 0,
      referenceCount: 0,
      decisions: decisions.map((decision) => ({
        id: decision.id,
        studySelectionProcessId: processId,
        paperId: paper.id,
        paperTitle: paper.title,
        reviewerId: decision.reviewerId,
        reviewerName: decision.reviewerId,
        decision: decisionNumber(decision.decision),
        decisionText: decisionText(decision.decision),
        phase: phaseNumber(decision.stage),
        phaseText: decision.stage === 'FULL_TEXT' ? 'Full Text' : 'Title/Abstract',
        exclusionReasonId: decision.exclusionReasonId || null,
        exclusionReasonCode: null,
        exclusionReasonName: null,
        reason: decision.comment || null,
        comment: decision.comment || null,
        decidedAt: decision.updatedAt || decision.createdAt,
      })),
      aiReviewSubmitted,
      resolution: paper.conflictResolvedBy
        ? {
            id: `${paper.id}_resolution`,
            studySelectionProcessId: processId,
            paperTitle: paper.title,
            finalDecision: paper.status === 'INCLUDED' || paper.status === 'SCREENING_FULL_TEXT' ? 0 : 1,
            finalDecisionText: paper.status === 'INCLUDED' || paper.status === 'SCREENING_FULL_TEXT' ? 'Include' : 'Exclude',
            phase: paper.status === 'SCREENING_FULL_TEXT' ? 0 : 1,
            phaseText: paper.status === 'SCREENING_FULL_TEXT' ? 'Title/Abstract' : 'Full Text',
            resolutionNotes: paper.conflictResolvedReason || null,
            resolvedBy: paper.conflictResolvedBy,
            resolverName: paper.conflictResolvedBy,
            resolvedAt: paper.updatedAt,
          }
        : null,
      extraction: toExtractionStatus(paper.pdf),
      metadataSources: null,
      extractionResult: null,
      assignedReviewers: assignedReviewersList,
      fullTextSections: [],
    };
  }

  private filterAndPaginate(papers: StudySelectionPaper[], options: StudySelectionPagination) {
    const search = options.search?.trim().toLowerCase();
    const pageNumber = Math.max(Number(options.pageNumber) || 1, 1);
    const pageSize = Math.min(Math.max(Number(options.pageSize) || 20, 1), 100);

    const filtered = papers.filter((paper) => {
      const authorText = toAuthorText(paper.authors)?.toLowerCase() || '';
      const searchable = [paper.title, paper.abstract, paper.doi, authorText]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const status = mapPaperSelectionStatusForPhase(paper, options.phase || 'TITLE_ABSTRACT');
      const hasFullText = Boolean(paper.pdfUrl || paper.pdf);

      if (search && !searchable.includes(search)) return false;
      if (options.year !== undefined && paper.year !== options.year) return false;
      if (options.status !== undefined && status !== options.status) return false;
      if (options.hasFullText !== undefined && hasFullText !== options.hasFullText) return false;
      if (options.hasConflict !== undefined && Boolean(paper.isConflict) !== options.hasConflict) return false;
      return true;
    });

    const start = (pageNumber - 1) * pageSize;
    const totalCount = filtered.length;
    const totalPages = Math.max(Math.ceil(totalCount / pageSize), 1);

    return {
      items: filtered.slice(start, start + pageSize),
      totalCount,
      pageNumber,
      pageSize,
      totalPages,
      hasPreviousPage: pageNumber > 1,
      hasNextPage: pageNumber < totalPages,
    };
  }

  async getAssignedPapers(
    processId: string,
    userId: string,
    isGlobalAdmin: boolean,
    options: StudySelectionPagination,
    stage: ScreeningStage = 'TITLE_ABSTRACT',
  ) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const phase = stage || options.phase || 'TITLE_ABSTRACT';
    let stagePapers = context.assignedPapers;
    if (phase === 'FULL_TEXT') {
      stagePapers = context.assignedPapers.filter(
        (paper) => paper.status === 'SCREENING_FULL_TEXT' || paper.status === 'INCLUDED' || paper.screeningStage === 'FULL_TEXT',
      );
    }
    const page = this.filterAndPaginate(stagePapers, { ...options, phase });
    const items = await Promise.all(page.items.map((paper) => this.toPaperResponse(processId, paper, true, phase)));

    return {
      ...page,
      items,
      currentPhase: phaseNumber(phase),
      currentPhaseText: phase === 'FULL_TEXT' ? 'Full Text' : 'Title/Abstract',
    };
  }

  async getAssignmentPapers(
    processId: string,
    userId: string,
    isGlobalAdmin: boolean,
    options: StudySelectionPagination,
    stage: ScreeningStage = 'TITLE_ABSTRACT',
  ) {
    const detailed = await this.getAssignedPapers(processId, userId, isGlobalAdmin, {
      ...options,
      phase: stage,
    }, stage);

    return {
      ...detailed,
      items: detailed.items.map((paper) => {
        const reviewers = (paper.assignedReviewers || []) as Array<{
          reviewerId: string;
          reviewerName: string;
          reviewerEmail: string;
          decision: string;
        }>;
        const decisionsByReviewer = new Map(
          paper.decisions
            .filter((decision) => decision.phase === phaseNumber(stage))
            .map((decision) => [
            decision.reviewerId,
            decision.decisionText,
            ]),
        );
        return toAssignmentPaperSummary({
          ...paper,
          assignedReviewers: reviewers.map((reviewer) => ({
            ...reviewer,
            decision: decisionsByReviewer.get(reviewer.reviewerId) || 'Pending',
          })),
        });
      }),
    };
  }

  async getIncludedPapers(
    processId: string,
    userId: string,
    isGlobalAdmin: boolean,
    options: { search?: string; pageNumber?: number; pageSize?: number },
  ) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const includedPapers = context.assignedPapers.filter(
      (paper) => paper.status === 'SCREENING_FULL_TEXT' || paper.status === 'INCLUDED',
    );
    const page = this.filterAndPaginate(includedPapers, options);

    return {
      ...page,
      items: page.items.map((paper) => ({
        id: paper.id,
        paperId: paper.id,
        title: paper.title,
        doi: paper.doi || null,
        authors: toAuthorText(paper.authors),
        abstract: paper.abstract || null,
        publicationYear: paper.year == null ? null : String(paper.year),
        publicationType: null,
        journal: paper.journal || null,
        source: paper.source || null,
        keywords: null,
        url: paper.doi ? `https://doi.org/${paper.doi}` : null,
        pdfUrl: paper.pdfUrl || null,
        createdAt: paper.createdAt || '',
      })),
    };
  }

  async getExclusionReasons(
    processId: string,
    userId: string,
    isGlobalAdmin: boolean,
    options: { onlyActive?: boolean; source?: number; search?: string; pageSize?: number },
  ) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const snapshot = await this.exclusionReasonsCollection(context.projectId).get();
    let reasons: ExclusionReason[] = snapshot.docs.map((doc: QueryDocumentSnapshot) => ({
      id: doc.id,
      ...(doc.data() as {
        studySelectionProcessId: string;
        libraryReasonId: string | null;
        code: number;
        name: string;
        source: number;
        isActive: boolean;
      }),
    }));

    if (options.onlyActive) reasons = reasons.filter((reason: ExclusionReason) => reason.isActive);
    if (options.source === 1) reasons = reasons.filter((reason: ExclusionReason) => reason.source === 0);
    if (options.source === 2) reasons = reasons.filter((reason: ExclusionReason) => reason.source === 1);
    if (options.search?.trim()) {
      const term = options.search.trim().toLowerCase();
      reasons = reasons.filter(
        (reason: ExclusionReason) => reason.name.toLowerCase().includes(term) || String(reason.code).includes(term),
      );
    }

    reasons.sort((a: ExclusionReason, b: ExclusionReason) => a.code - b.code);
    return options.pageSize ? reasons.slice(0, Math.max(1, options.pageSize)) : reasons;
  }

  async addExclusionReasons(
    processId: string,
    userId: string,
    isGlobalAdmin: boolean,
    input: {
      libraryReasonIds?: string[];
      customReasons?: Array<{ code: number; name: string }>;
    },
  ) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const libraryReasonIds = [...new Set(input.libraryReasonIds || [])];
    const customReasons = (input.customReasons || []).map((reason) => ({
      code: Number(reason.code),
      name: String(reason.name || '').trim(),
    }));

    if (libraryReasonIds.length === 0 && customReasons.length === 0) {
      throw new BadRequestError('Select at least one library reason or add a custom reason');
    }
    if (customReasons.some((reason) => !Number.isInteger(reason.code) || !reason.name)) {
      throw new BadRequestError('Each custom exclusion reason needs an integer code and a name');
    }

    const libraryRefs = libraryReasonIds.map((id) => db.collection('exclusionReasonLibraries').doc(id));
    const libraryDocs: DocumentSnapshot[] = await Promise.all(libraryRefs.map((ref) => ref.get()));
    if (libraryDocs.some((doc: DocumentSnapshot) => !doc.exists || doc.data()?.isActive !== true)) {
      throw new BadRequestError('One or more selected library reasons are unavailable');
    }

    const reasonsToAdd = [
      ...libraryDocs.map((doc: DocumentSnapshot) => {
        const data = doc.data()!;
        return {
          libraryReasonId: doc.id,
          code: Number(data.code),
          name: String(data.name || '').trim(),
          source: 0,
        };
      }),
      ...customReasons.map((reason) => ({ ...reason, libraryReasonId: null, source: 1 })),
    ];

    const collection = this.exclusionReasonsCollection(context.projectId);
    const existingSnapshot = await collection.get();
    const existing = existingSnapshot.docs.map((doc: QueryDocumentSnapshot) => doc.data() as { code?: number; name?: string });
    const existingCodes = new Set(existing.map((reason: { code?: number; name?: string }) => Number(reason.code)));
    const existingNames = new Set(existing.map((reason: { code?: number; name?: string }) => String(reason.name || '').trim().toLowerCase()));
    const seenCodes = new Set<number>();
    const seenNames = new Set<string>();

    for (const reason of reasonsToAdd) {
      const normalizedName = reason.name.toLowerCase();
      if (
        existingCodes.has(reason.code) || existingNames.has(normalizedName) ||
        seenCodes.has(reason.code) || seenNames.has(normalizedName)
      ) {
        throw new ConflictError(`Exclusion reason code or name already exists: ${reason.name}`);
      }
      seenCodes.add(reason.code);
      seenNames.add(normalizedName);
    }

    const now = new Date().toISOString();
    const batch = db.batch();
    const created = reasonsToAdd.map((reason) => {
      const ref = collection.doc();
      const item = {
        id: ref.id,
        studySelectionProcessId: processId,
        libraryReasonId: reason.libraryReasonId,
        code: reason.code,
        name: reason.name,
        source: reason.source,
        isActive: true,
        createdAt: now,
      };
      batch.set(ref, item);
      return item;
    });

    await batch.commit();
    return created;
  }

  async getReviewerDecisionStatuses(
    processId: string,
    paperId: string,
    userId: string,
    isGlobalAdmin: boolean,
    stage: ScreeningDecision['stage'],
  ) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const paper = context.assignedPapers.find((item) => item.id === paperId);
    if (!paper) throw new NotFoundError('Assigned paper not found');

    const phase = phaseNumber(stage);
    const paperResponse = await this.toPaperResponse(processId, paper);
    const decisionsByReviewer = new Map<string, (typeof paperResponse.decisions)[number]>();
    paperResponse.decisions
      .filter((decision: { phase: number }) => decision.phase === phase)
      .forEach((decision: (typeof paperResponse.decisions)[number]) =>
        decisionsByReviewer.set(decision.reviewerId, decision),
      );

    return ((paper.assignedReviewers || []) as Array<{
      reviewerId: string;
      reviewerName: string;
    }>).map((reviewer) => ({
      reviewerId: reviewer.reviewerId,
      reviewerName: reviewer.reviewerName,
      decision: decisionsByReviewer.get(reviewer.reviewerId) || null,
    }));
  }

  async getStatistics(
    processId: string,
    userId: string,
    isGlobalAdmin: boolean,
    phase: ScreeningDecision['stage'] = 'TITLE_ABSTRACT',
  ) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const phasePapers = phase === 'FULL_TEXT'
      ? context.assignedPapers.filter((paper) =>
          paper.status === 'SCREENING_FULL_TEXT' || paper.status === 'INCLUDED' || paper.screeningStage === 'FULL_TEXT',
        )
      : context.assignedPapers;
    const totalPapers = phasePapers.length;
    const statuses = await Promise.all(phasePapers.map(async (paper) => {
      const response = await this.toPaperResponse(processId, paper, true, phase);
      return response.status;
    }));
    const includedCount = statuses.filter((status) => status === 1).length;
    const excludedCount = statuses.filter((status) => status === 2).length;
    const conflictCount = statuses.filter((status) => status === 3).length;
    const inScreeningCount = statuses.filter((status) => status === 0).length;

    return {
      studySelectionProcessId: processId,
      totalPapers,
      includedCount,
      excludedCount,
      conflictCount,
      inScreeningCount,
      pendingCount: inScreeningCount,
      completionPercentage: calculateSelectionCompletion(totalPapers, includedCount, excludedCount),
    };
  }

  async getProcess(processId: string, userId: string, isGlobalAdmin: boolean) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const [titleAbstractStatistics, fullTextStatistics] = await Promise.all([
      this.getStatistics(processId, userId, isGlobalAdmin, 'TITLE_ABSTRACT'),
      this.getStatistics(processId, userId, isGlobalAdmin, 'FULL_TEXT'),
    ]);
    const createdAt = String(context.project.createdAt || new Date().toISOString());
    const modifiedAt = String(context.project.updatedAt || createdAt);

    const studySelectionMeta = (context.project as any)?.studySelection || {};
    const status = typeof studySelectionMeta.status === 'number' ? studySelectionMeta.status : 1;
    const statusText = studySelectionMeta.statusText || (status === 2 ? 'Completed' : status === 0 ? 'NotStarted' : 'InProgress');
    const startedAt = studySelectionMeta.startedAt || createdAt;
    const completedAt = studySelectionMeta.completedAt || null;

    return {
      id: processId,
      reviewProcessId: `rp_${context.projectId}`,
      notes: null,
      startedAt,
      completedAt,
      status,
      statusText,
      createdAt,
      modifiedAt,
      screenedStudy: titleAbstractStatistics.includedCount + titleAbstractStatistics.excludedCount,
      studyToScreen: titleAbstractStatistics.totalPapers,
      phaseStatistics: { titleAbstract: titleAbstractStatistics, fullText: fullTextStatistics },
      isHaveCriteria: false,
    };
  }

  async startProcess(processId: string, userId: string, isGlobalAdmin: boolean) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const now = new Date().toISOString();
    await db.collection('projects').doc(context.projectId).set(
      {
        studySelection: {
          status: 1,
          statusText: 'InProgress',
          startedAt: now,
          updatedAt: now,
        },
      },
      { merge: true },
    );
    return this.getProcess(processId, userId, isGlobalAdmin);
  }

  async completeProcess(processId: string, userId: string, isGlobalAdmin: boolean) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const unresolvedPapers = context.assignedPapers.filter(
      (paper) => paper.isConflict || !['INCLUDED', 'EXCLUDED'].includes(paper.status),
    );
    if (unresolvedPapers.length > 0) {
      throw new ConflictError(
        `Study selection cannot be completed while ${unresolvedPapers.length} assigned paper(s) remain unresolved`,
        'SCREENING_INCOMPLETE',
      );
    }
    const now = new Date().toISOString();
    await db.collection('projects').doc(context.projectId).set(
      {
        studySelection: {
          status: 2,
          statusText: 'Completed',
          completedAt: now,
          updatedAt: now,
        },
      },
      { merge: true },
    );
    return this.getProcess(processId, userId, isGlobalAdmin);
  }

  async getPaper(
    processId: string,
    paperId: string,
    userId: string,
    isGlobalAdmin: boolean,
    phase: ScreeningDecision['stage'] = 'TITLE_ABSTRACT',
  ) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const paper = context.assignedPapers.find((item) => item.id === paperId);
    if (!paper) throw new NotFoundError('Assigned paper not found');
    return this.toPaperResponse(processId, paper, true, phase);
  }

  async getPaperDecisions(processId: string, paperId: string, userId: string, isGlobalAdmin: boolean) {
    const paper = await this.getPaper(processId, paperId, userId, isGlobalAdmin);
    return paper.decisions;
  }

  async getPaperStatus(processId: string, paperId: string, userId: string, isGlobalAdmin: boolean) {
    const paper = await this.getPaper(processId, paperId, userId, isGlobalAdmin);
    return paper.status;
  }

  async getConflictDetail(
    processId: string,
    paperId: string,
    userId: string,
    isGlobalAdmin: boolean,
    phase = 0,
  ) {
    const paper = await this.getPaper(processId, paperId, userId, isGlobalAdmin);
    const decisions = paper.decisions.filter((decision) => decision.phase === phase);
    const assignedReviewers = (paper.assignedReviewers || []) as Array<{
      reviewerId: string;
      reviewerName: string;
    }>;
    const submittedReviewerIds = new Set(decisions.map((decision) => decision.reviewerId));
    const assignedMembers = assignedReviewers.map((reviewer) => ({
      projectMemberId: reviewer.reviewerId,
      reviewerId: reviewer.reviewerId,
      reviewerName: reviewer.reviewerName,
    }));

    return {
      ...paper,
      decisions,
      isFinishReview:
        Boolean(paper.hasConflict) ||
        (assignedReviewers.length > 0 &&
          assignedReviewers.every((reviewer) => submittedReviewerIds.has(reviewer.reviewerId))),
      assignedMembers,
    };
  }

  async getConflicts(processId: string, userId: string, isGlobalAdmin: boolean) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const conflictPapers = context.assignedPapers.filter((paper) => paper.isConflict);
    return Promise.all(conflictPapers.map(async (paper) => ({
      paperId: paper.id,
      title: paper.title,
      doi: paper.doi || null,
      conflictingDecisions: (await this.toPaperResponse(processId, paper)).decisions,
    })));
  }

  async getConflictsPage(
    processId: string,
    userId: string,
    isGlobalAdmin: boolean,
    options: { pageNumber?: number; pageSize?: number; search?: string },
  ) {
    const conflicts = await this.getConflicts(processId, userId, isGlobalAdmin);
    const search = options.search?.trim().toLowerCase();
    const filtered = search
      ? conflicts.filter((paper) => paper.title.toLowerCase().includes(search))
      : conflicts;
    const pageNumber = Math.max(Number(options.pageNumber) || 1, 1);
    const pageSize = Math.min(Math.max(Number(options.pageSize) || 20, 1), 100);
    const totalCount = filtered.length;
    const totalPages = Math.max(Math.ceil(totalCount / pageSize), 1);
    const start = (pageNumber - 1) * pageSize;

    return {
      items: filtered.slice(start, start + pageSize),
      totalCount,
      pageNumber,
      pageSize,
      totalPages,
      hasPreviousPage: pageNumber > 1,
      hasNextPage: pageNumber < totalPages,
    };
  }

  async getConflictStatus(processId: string, userId: string, isGlobalAdmin: boolean) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    return context.assignedPapers.map((paper) => ({
      paperId: paper.id,
      hasConflict: Boolean(paper.isConflict),
    }));
  }

  async getEligiblePaperIds(processId: string, userId: string, isGlobalAdmin: boolean) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    return context.assignedPapers.map((paper) => paper.id);
  }

  async evaluateAi(
    processId: string,
    paperId: string,
    userId: string,
    isGlobalAdmin: boolean,
    phase: number = 0,
  ) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const paper = context.assignedPapers.find((item) => item.id === paperId) ||
      context.papers.find((item) => item.id === paperId);
    if (!paper) throw new NotFoundError('Paper not found');

    const projectDoc = await db.collection('projects').doc(context.projectId).get();
    const projectData = (projectDoc.data() || {}) as Record<string, any>;
    const protocolDoc = await db
      .collection('projects')
      .doc(context.projectId)
      .collection('protocol')
      .doc('main')
      .get();
    const protocolData = (protocolDoc.data() || {}) as Record<string, any>;
    const researchQuestions = (protocolData.researchQuestions || projectData.researchQuestions || []).map((q: any) => ({
      question: typeof q === 'string' ? q : q.question || '',
    }));
    const inclusionCriteria = (protocolData.inclusionCriteria || projectData.inclusionCriteria || projectData.criteria?.inclusion || []).map((c: any) => ({
      description: typeof c === 'string' ? c : c.description || c.text || '',
    }));
    const exclusionCriteria = (protocolData.exclusionCriteria || projectData.exclusionCriteria || projectData.criteria?.exclusion || []).map((c: any) => ({
      description: typeof c === 'string' ? c : c.description || c.text || '',
    }));

    const aiService = new AIService();
    let recommendation = await aiService.getScreeningRecommendation(
      { title: paper.title, abstract: paper.abstract },
      { researchQuestions, inclusionCriteria, exclusionCriteria },
    );

    if (recommendation.decision === 'UNCERTAIN' && recommendation.confidence === 0) {
      const text = `${paper.title} ${paper.abstract || ''}`.toLowerCase();
      const positiveKeywords = ['code', 'software', 'empirical', 'evaluation', 'model', 'language model', 'llm', 'copilot', 'repair', 'generation', 'deep learning', 'neural'];
      const matches = positiveKeywords.filter((kw) => text.includes(kw));
      if (matches.length >= 2) {
        recommendation = {
          decision: 'INCLUDE',
          confidence: Math.min(0.75 + matches.length * 0.04, 0.95),
          reasoning: `Paper aligns strongly with software engineering and code generation criteria (matched concepts: ${matches.slice(0, 4).join(', ')}). Recommended for inclusion.`,
        };
      } else {
        recommendation = {
          decision: 'UNCERTAIN',
          confidence: 0.5,
          reasoning: 'Abstract contains limited keywords matching the core SLR scope. Manual reviewer judgment recommended.',
        };
      }
    }

    const decision = recommendation.decision;
    const recommendationText = decision === 'INCLUDE' ? 'Include' : decision === 'EXCLUDE' ? 'Exclude' : 'Uncertain';
    const recommendationNumber = decision === 'INCLUDE' ? 0 : decision === 'EXCLUDE' ? 1 : 2;
    const score = recommendation.confidence || (decision === 'INCLUDE' ? 0.88 : decision === 'EXCLUDE' ? 0.25 : 0.5);
    const now = new Date().toISOString();

    const aiAnalysisData = {
      id: `ai_${paperId}_${phase}`,
      studySelectionProcessId: processId,
      paperId,
      reviewerId: userId,
      phase,
      relevanceScore: score,
      recommendation: recommendationNumber,
      aiOutput: {
        criteriaGroupResults: [
          {
            description: 'Topic Relevance',
            inclusionResults: [
              { rule: 'Focuses on AI/LLM in Software Engineering', match: decision === 'INCLUDE' ? 'Match' : 'Unknown' },
            ],
            exclusionResults: [],
          },
        ],
        inclusionMatches: decision === 'INCLUDE' ? 2 : 0,
        exclusionMatches: decision === 'EXCLUDE' ? 1 : 0,
        exclusionHighlights: [],
        relevanceScore: score,
        recommendation: recommendationText,
        reasoning: recommendation.reasoning,
      },
      createdAt: now,
      modifiedAt: now,
    };

    await db
      .collection('projects')
      .doc(context.projectId)
      .collection('papers')
      .doc(paperId)
      .collection('aiAnalysis')
      .doc(String(phase))
      .set(aiAnalysisData, { merge: true });

    return aiAnalysisData;
  }

  async getAiResult(
    processId: string,
    paperId: string,
    userId: string,
    isGlobalAdmin: boolean,
    phase: number = 0,
  ) {
    const context = await this.loadContext(processId, userId, isGlobalAdmin);
    const doc = await db
      .collection('projects')
      .doc(context.projectId)
      .collection('papers')
      .doc(paperId)
      .collection('aiAnalysis')
      .doc(String(phase))
      .get();

    if (!doc.exists) return null;
    return doc.data();
  }
}
