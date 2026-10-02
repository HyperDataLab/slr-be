import { normalizeProjectRole } from '../../middleware/role.middleware.js';
import { db } from '../../config/firebase.js';
import type { Query } from 'firebase-admin/firestore';
import { uploadToFirebaseStorage } from '../../config/firebase-storage.js';
import { Paper, PaperStatus } from './papers.types.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { DeduplicationService } from '../deduplication/deduplication.service.js';
import type { DocumentSnapshot, Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';

export function hasSelectedPoolFilter(value?: string): boolean {
  const normalized = value?.trim().toLowerCase();
  return Boolean(normalized && normalized !== 'all');
}

export function isPaperPoolVisible(paper: Pick<Paper, 'status' | 'isDuplicate'>): boolean {
  return paper.status !== 'DUPLICATE' && paper.isDuplicate !== true;
}
import { PaginatedResult } from '../../shared/types/common.types.js';

export class PapersService {
  private deduplicationService = new DeduplicationService();

  async assignPapers(
    userId: string,
    isGlobalAdmin: boolean,
    input: {
      paperIds: string[];
      memberIds: string[];
      studySelectionProcessId: string;
      phase: number;
    },
  ) {
    const normalizedProcessId = input.studySelectionProcessId.trim();
    const projectId = normalizedProcessId.replace(/^(?:sp_|rp_)/, '');
    if (!projectId) {
      throw new BadRequestError('A valid study selection process is required', 'INVALID_STUDY_SELECTION_PROCESS');
    }

    const projectRef = db.collection('projects').doc(projectId);
    const projectDoc = await projectRef.get();
    if (!projectDoc.exists) {
      throw new NotFoundError('Project not found');
    }

    const project = projectDoc.data() as { ownerId?: unknown };
    if (!isGlobalAdmin) {
      const memberDoc = await projectRef.collection('members').doc(userId).get();
      const rawRole = memberDoc.exists ? memberDoc.data()?.role : (project.ownerId === userId ? 'OWNER' : null);
      const role = normalizeProjectRole(rawRole);
      if (role !== 'OWNER') {
        throw new ForbiddenError('Only project owners and admins can assign reviewers');
      }
    }

    const paperIds = Array.from(new Set(input.paperIds.map((paperId) => paperId.trim()).filter(Boolean)));
    const memberIds = Array.from(new Set(input.memberIds.map((memberId) => memberId.trim()).filter(Boolean)));
    if (!paperIds.length) {
      throw new BadRequestError('At least one paper is required', 'EMPTY_PAPER_SELECTION');
    }
    if (memberIds.length !== 2) {
      throw new BadRequestError('Exactly two project contributors are required', 'TWO_REVIEWERS_REQUIRED');
    }

    const papersRef = projectRef.collection('papers');
    const assignmentsRef = projectRef.collection('reviewProcessPapers');
    const [paperSnapshots, memberSnapshots, userSnapshots, assignmentSnapshots] = await Promise.all([
      Promise.all(paperIds.map((paperId) => papersRef.doc(paperId).get())),
      Promise.all(memberIds.map((memberId) => projectRef.collection('members').doc(memberId).get())),
      Promise.all(memberIds.map((memberId) => db.collection('users').doc(memberId).get())),
      Promise.all(paperIds.map((paperId) => assignmentsRef.doc(paperId).get())),
    ]);

    const missingPaperIds = paperSnapshots
      .map((snapshot: DocumentSnapshot, index: number) => snapshot.exists ? null : paperIds[index])
      .filter((paperId: string | null): paperId is string => Boolean(paperId));
    if (missingPaperIds.length) {
      throw new NotFoundError(`Paper not found: ${missingPaperIds.join(', ')}`);
    }

    const missingMemberIds = memberSnapshots
      .map((snapshot: DocumentSnapshot, index: number) => (snapshot.exists || project.ownerId === memberIds[index] ? null : memberIds[index]))
      .filter((memberId: string | null): memberId is string => Boolean(memberId));
    if (missingMemberIds.length) {
      throw new NotFoundError(`Project member not found: ${missingMemberIds.join(', ')}`);
    }

    const projectOwnerId = String(projectDoc.data()?.ownerId || '');
    const assignedRoles = memberSnapshots.map((snapshot: DocumentSnapshot, index: number) => {
      const rawRole = snapshot.exists
        ? snapshot.data()?.role
        : projectOwnerId === memberIds[index]
          ? 'OWNER'
          : null;
      return normalizeProjectRole(rawRole);
    });
    const targetRole = assignedRoles[0];
    const invalidReviewerIds = memberSnapshots
      .map((snapshot: DocumentSnapshot, index: number) => {
        const role = assignedRoles[index];
        const globalRole = String(userSnapshots[index].data()?.globalRole || '').toUpperCase();
        return role !== null &&
          ['LECTURER', 'REVIEWER'].includes(role) &&
          role === targetRole &&
          globalRole !== 'ADMIN' &&
          memberIds[index] !== projectOwnerId
          ? null
          : memberIds[index];
      })
      .filter((memberId: string | null): memberId is string => Boolean(memberId));
    if (invalidReviewerIds.length) {
      throw new BadRequestError(
        `Assignments must use two members with the same LECTURER or REVIEWER role: ${invalidReviewerIds.join(', ')}`,
        'INVALID_REVIEWER_ROLE',
      );
    }

    const missingAssignments = assignmentSnapshots
      .map((snapshot: DocumentSnapshot, index: number) => snapshot.exists ? null : paperIds[index])
      .filter((paperId: string | null): paperId is string => Boolean(paperId));
    if (missingAssignments.length) {
      throw new BadRequestError(
        `Paper is not assigned to this review process: ${missingAssignments.join(', ')}`,
        'PAPER_NOT_IN_REVIEW_PROCESS',
      );
    }

    const now = new Date().toISOString();
    const batch = db.batch();
    assignmentSnapshots.forEach((snapshot: DocumentSnapshot) => {
      batch.update(snapshot.ref, {
        reviewerIds: memberIds,
        memberIds,
        phase: input.phase,
        reviewersAssignedBy: userId,
        reviewersAssignedAt: now,
        updatedAt: now,
      });
    });
    await batch.commit();

    return {
      paperIds,
      memberIds,
      phase: input.phase,
      assignedCount: paperIds.length,
    };
  }

  async createPaper(
    projectId: string,
    data: {
      title: string;
      abstract?: string;
      authors?: any[];
      doi?: string;
      year?: number;
      journal?: string;
      source?: string;
      sourceId?: string;
    }
  ): Promise<Paper> {
    const papersRef = db.collection('projects').doc(projectId).collection('papers');
    const paperDoc = papersRef.doc();
    const now = new Date().toISOString();

    const normalizedTitle = this.deduplicationService.normalizeTitle(data.title);
    const normalizedDoi = this.deduplicationService.normalizeDoi(data.doi);

    const paper: Paper = {
      id: paperDoc.id,
      projectId,
      title: data.title,
      normalizedTitle,
      abstract: data.abstract || '',
      authors: data.authors || [],
      doi: data.doi,
      normalizedDoi,
      year: data.year,
      journal: data.journal || '',
      source: data.source || 'MANUAL',
      sourceId: data.sourceId,
      status: 'IMPORTED',
      isDuplicate: false,
      createdAt: now,
      updatedAt: now,
    };

    await paperDoc.set(paper);
    return paper;
  }

  async importBatch(
    projectId: string,
    source: string,
    papersList: Array<{
      title: string;
      abstract?: string;
      authors?: any[];
      doi?: string;
      year?: number;
        journal?: string;
        sourceId?: string;
      }>
  ): Promise<{ importedCount: number; batchId: string; importedPaperIds: string[] }> {
    const projectRef = db.collection('projects').doc(projectId);
    const batchDoc = projectRef.collection('importBatches').doc();
    const now = new Date().toISOString();

    const batch = db.batch();

    batch.set(batchDoc, {
      id: batchDoc.id,
      source,
      count: papersList.length,
      createdAt: now,
    });

    const papersRef = projectRef.collection('papers');

    const importedPaperIds: string[] = [];

    for (const item of papersList) {
      const doc = papersRef.doc();
      importedPaperIds.push(doc.id);
      const paper: Paper = {
        id: doc.id,
        projectId,
        title: item.title,
        normalizedTitle: this.deduplicationService.normalizeTitle(item.title),
        abstract: item.abstract || '',
        authors: item.authors || [],
        doi: item.doi,
        normalizedDoi: this.deduplicationService.normalizeDoi(item.doi),
        year: item.year,
        journal: item.journal || '',
        source,
        sourceId: item.sourceId,
        importBatchId: batchDoc.id,
        status: 'IMPORTED',
        isDuplicate: false,
        createdAt: now,
        updatedAt: now,
      };
      batch.set(doc, paper);
    }

    await batch.commit();

    return {
      importedCount: papersList.length,
      batchId: batchDoc.id,
      importedPaperIds,
    };
  }

  async listPapers(
    projectId: string,
    options: { status?: PaperStatus; limit?: number; cursor?: string }
  ): Promise<PaginatedResult<Paper>> {
    let query: Query = db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .orderBy('createdAt', 'desc');

    if (options.status) {
      query = query.where('status', '==', options.status);
    }

    const pageSize = options.limit || 50;
    query = query.limit(pageSize + 1);

    if (options.cursor) {
      const cursorDoc = await db
        .collection('projects')
        .doc(projectId)
        .collection('papers')
        .doc(options.cursor)
        .get();

      if (cursorDoc.exists) {
        query = query.startAfter(cursorDoc);
      }
    }

    const snapshot = await query.get();
    const hasMore = snapshot.docs.length > pageSize;
    const docs = hasMore ? snapshot.docs.slice(0, pageSize) : snapshot.docs;

    const items = docs.map((doc: QueryDocumentSnapshot) => doc.data() as Paper);
    const nextCursor = hasMore && docs.length > 0 ? docs[docs.length - 1].id : undefined;

    return {
      items,
      nextCursor,
      hasMore,
    };
  }

  async listPaperPool(projectId: string, options: {
    searchText?: string;
    keyword?: string;
    yearFrom?: number;
    yearTo?: number;
    searchSourceId?: string;
    importBatchId?: string;
    doiState?: 'all' | 'has' | 'missing';
    fullTextState?: 'all' | 'has' | 'missing';
    onlyUnused?: boolean;
    recentlyImported?: boolean;
    pageNumber?: number;
    pageSize?: number;
  }) {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .orderBy('createdAt', 'desc')
      .get();

    const searchText = options.searchText?.trim().toLowerCase();
    const keyword = options.keyword?.trim().toLowerCase();
    const pageNumber = Math.max(options.pageNumber || 1, 1);
    const pageSize = Math.min(Math.max(options.pageSize || 25, 1), 100);
    const recentlyImportedCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;

    const filtered = snapshot.docs
      .map((doc: QueryDocumentSnapshot) => doc.data() as Paper)
      .filter((paper: Paper) => {
        if (!isPaperPoolVisible(paper)) return false;

        const authors = (paper.authors || [])
          .map((author: Paper['authors'][number]) => typeof author === 'string' ? author : author.name)
          .join(' ')
          .toLowerCase();
        const searchableText = [paper.title, paper.abstract, paper.doi, authors]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        const hasFullText = Boolean(paper.pdfUrl || paper.pdf?.storagePath);
        const createdAt = Date.parse(paper.createdAt);

        if (searchText && !searchableText.includes(searchText)) return false;
        if (keyword && !searchableText.includes(keyword)) return false;
        if (options.yearFrom !== undefined && (paper.year === undefined || paper.year < options.yearFrom)) return false;
        if (options.yearTo !== undefined && (paper.year === undefined || paper.year > options.yearTo)) return false;
        if (hasSelectedPoolFilter(options.searchSourceId) && paper.sourceId !== options.searchSourceId) return false;
        if (hasSelectedPoolFilter(options.importBatchId) && paper.importBatchId !== options.importBatchId) return false;
        if (options.doiState === 'has' && !paper.doi) return false;
        if (options.doiState === 'missing' && paper.doi) return false;
        if (options.fullTextState === 'has' && !hasFullText) return false;
        if (options.fullTextState === 'missing' && hasFullText) return false;
        if (options.recentlyImported && (!Number.isFinite(createdAt) || createdAt < recentlyImportedCutoff)) return false;
        // Review-process assignment is stored outside the paper document in the current model.
        // Keep this flag reserved until that relation is available rather than hiding imported papers.
        if (options.onlyUnused) return true;
        return true;
      });

    const totalCount = filtered.length;
    const totalPages = Math.max(Math.ceil(totalCount / pageSize), 1);
    const start = (pageNumber - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize).map((paper: Paper) => ({
      id: paper.id,
      title: paper.title,
      authors: (paper.authors || []).map((author: Paper['authors'][number]) => typeof author === 'string' ? author : author.name).join(', '),
      abstract: paper.abstract || '',
      doi: paper.doi,
      publicationYear: paper.year?.toString(),
      publicationYearInt: paper.year,
      source: paper.source,
      searchSourceId: paper.sourceId,
      importBatchId: paper.importBatchId,
      fullTextAvailable: Boolean(paper.pdfUrl || paper.pdf?.storagePath),
      pdfUrl: paper.pdfUrl,
      fullTextRetrievalStatus: null,
      fullTextRetrievalStatusText: null,
      keywords: '',
    }));

    return {
      items,
      pageNumber,
      pageSize,
      totalCount,
      totalPages,
    };
  }

  async getPaper(projectId: string, paperId: string): Promise<Paper> {
    const doc = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId)
      .get();

    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    return doc.data() as Paper;
  }

  async getPaperByIdGlobal(paperId: string, userId: string, isGlobalAdmin = false): Promise<Paper> {
    // This compatibility endpoint receives only paperId, so the project path is
    // unavailable for a direct nested-document read. Avoid requiring a new
    // collection-group index here; the project-scoped endpoints remain indexed.
    const snapshot = await db.collectionGroup('papers').get();

    const paperDoc = snapshot.docs.find((doc: QueryDocumentSnapshot) => doc.id === paperId || doc.data().id === paperId);
    const projectId = paperDoc?.ref.parent.parent?.id;
    if (!paperDoc || !projectId) {
      throw new NotFoundError('Paper not found');
    }

    if (!isGlobalAdmin) {
      const projectDoc = await db.collection('projects').doc(projectId).get();
      const memberDoc = await db.collection('projects').doc(projectId).collection('members').doc(userId).get();
      if (!projectDoc.exists || (projectDoc.data()?.ownerId !== userId && !memberDoc.exists)) {
        throw new ForbiddenError('You are not a member of this project');
      }
    }

    return paperDoc.data() as Paper;
  }

  async updatePaperStatus(projectId: string, paperId: string, status: PaperStatus): Promise<void> {
    const paperRef = db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId);

    const doc = await paperRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    await paperRef.update({
      status,
      updatedAt: new Date().toISOString(),
    });
  }

  async uploadPaperPdf(
    projectId: string,
    paperId: string,
    fileBuffer: Buffer,
    fileName: string,
    fileSize: number
  ): Promise<Paper> {
    const paperRef = db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId);

    const doc = await paperRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    const fileNameOnStorage = `${paperId}-${Date.now()}.pdf`;
    const uploadResult = await uploadToFirebaseStorage(
      fileBuffer,
      `slr-system/projects/${projectId}/papers`,
      fileNameOnStorage,
      'application/pdf'
    );

    const now = new Date().toISOString();
    const pdfMetadata = {
      storagePath: uploadResult.public_id,
      url: uploadResult.secure_url,
      fileName,
      sizeBytes: fileSize,
      uploadedAt: now,
      processingStatus: 'COMPLETED' as const,
      grobidExtracted: false,
    };

    await paperRef.update({
      pdf: pdfMetadata,
      pdfUrl: uploadResult.secure_url,
      pdfFileName: fileName,
      updatedAt: now,
    });

    const updatedDoc = await paperRef.get();
    return updatedDoc.data() as Paper;
  }

  async deletePaper(projectId: string, paperId: string): Promise<void> {
    const paperRef = db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId);

    const doc = await paperRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    await paperRef.delete();
  }
}
