
export interface DirectPdfAssetInput {
  publicId: string;
  secureUrl: string;
  originalName: string;
  sizeBytes: number;
  baseName: string;
  grobidExtracted?: boolean;
  /** The title came from the file name; background GROBID processing may replace it. */
  provisionalTitle?: boolean;
  /** Defaults to PENDING: attached PDFs are processed in the background. */
  processingStatus?: 'PENDING' | 'COMPLETED';
}

import { createLogger } from '../../config/logger.js';
import { normalizeProjectRole } from '../../middleware/role.middleware.js';
import { db } from '../../config/firebase.js';
import { FieldValue } from 'firebase-admin/firestore';
import {
  hydratePaper, hydratePapers, paperAssetBaseName, paperBibliography, paperRecord,
  removePaperAsset, uploadPaperMetadata, uploadPaperPair,
} from './paper-assets.js';
import { Paper, PaperStatus } from './papers.types.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { DeduplicationService } from '../deduplication/deduplication.service.js';
import { findPaperById } from './paper-lookup.js';
import type { DocumentSnapshot, Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import type { ParsedGrobidHeader } from '../grobid/grobid.service.js';

const logger = createLogger('PAPERS');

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
          role === 'REVIEWER' &&
          role === targetRole &&
          globalRole !== 'ADMIN' &&
          memberIds[index] !== projectOwnerId
          ? null
          : memberIds[index];
      })
      .filter((memberId: string | null): memberId is string => Boolean(memberId));
    if (invalidReviewerIds.length) {
      throw new BadRequestError(
        `Assignments must use two project reviewers: ${invalidReviewerIds.join(', ')}`,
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
      importBatchId?: string;
    },
    pdfFile?: { buffer: Buffer; originalName: string; size: number; grobidExtracted?: boolean; provisionalTitle?: boolean },
    directPdfAsset?: DirectPdfAssetInput,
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
      ...(data.importBatchId ? { importBatchId: data.importBatchId } : {}),
      status: 'IMPORTED',
      isDuplicate: false,
      createdAt: now,
      updatedAt: now,
    };

    const baseName = directPdfAsset?.baseName || paperAssetBaseName(projectId, pdfFile?.originalName || data.title, new Date(now));
    const assets = pdfFile
      ? await uploadPaperPair(projectId, baseName, pdfFile.buffer, paperBibliography(paper))
      : directPdfAsset
      ? { markdown: await uploadPaperMetadata(projectId, baseName, paperBibliography(paper)), pdf: { publicId: directPdfAsset.publicId, url: directPdfAsset.secureUrl, fileName: directPdfAsset.originalName } }
      : { markdown: await uploadPaperMetadata(projectId, baseName, paperBibliography(paper)), pdf: undefined };
    paper.metadataFile = assets.markdown;
    if (assets.pdf) {
      paper.pdf = {
        storagePath: assets.pdf.publicId,
        url: assets.pdf.url,
        fileName: directPdfAsset ? directPdfAsset.originalName : pdfFile!.originalName,
        sizeBytes: directPdfAsset ? directPdfAsset.sizeBytes : pdfFile!.size,
        uploadedAt: now,
        processingStatus: directPdfAsset?.processingStatus ?? 'PENDING',
        grobidExtracted: Boolean(directPdfAsset?.grobidExtracted ?? pdfFile?.grobidExtracted),
        ...((directPdfAsset?.provisionalTitle ?? pdfFile?.provisionalTitle) ? { provisionalTitle: true } : {}),
      };
      paper.pdfUrl = assets.pdf.url;
      paper.pdfFileName = assets.pdf.fileName;
    }
    try {
      await paperDoc.set(paperRecord(paper));
    } catch (error) {
      await Promise.all([removePaperAsset(assets.markdown), removePaperAsset(assets.pdf)]);
      throw error;
    }
    return paper;
  }

  async attachDirectPdfAsset(
    projectId: string,
    paperId: string,
    directAsset: DirectPdfAssetInput,
    extracted?: ParsedGrobidHeader | null,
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

    const previous = await hydratePaper(doc.data() as Paper);
    const updated: Paper = { ...previous, authors: paperBibliography(previous).authors };
    if (extracted) {
      if (!updated.title && extracted.title) updated.title = extracted.title;
      if (!updated.abstract && extracted.abstract) updated.abstract = extracted.abstract;
      if (!updated.doi && extracted.doi) updated.doi = extracted.doi;
      if (!updated.authors.length && extracted.authors?.length) {
        updated.authors = extracted.authors.map((name) => ({ name }));
      }
      updated.normalizedTitle = this.deduplicationService.normalizeTitle(updated.title);
      updated.normalizedDoi = this.deduplicationService.normalizeDoi(updated.doi);
    }
    const uploadTime = new Date();
    const markdown = await uploadPaperMetadata(
      projectId,
      directAsset.baseName,
      paperBibliography(updated),
    );
    const now = new Date().toISOString();
    const pdfMetadata = {
      storagePath: directAsset.publicId,
      url: directAsset.secureUrl,
      fileName: directAsset.originalName,
      sizeBytes: directAsset.sizeBytes,
      uploadedAt: uploadTime.toISOString(),
      processingStatus: directAsset.processingStatus ?? 'PENDING' as const,
      grobidExtracted: Boolean(extracted || directAsset.grobidExtracted),
      ...(directAsset.provisionalTitle ? { provisionalTitle: true } : {}),
    };

    try {
      await paperRef.update({
        metadataFile: markdown,
        pdf: pdfMetadata,
        pdfUrl: directAsset.secureUrl,
        pdfFileName: directAsset.originalName,
        updatedAt: now,
        title: FieldValue.delete(),
        normalizedTitle: FieldValue.delete(),
        abstract: FieldValue.delete(),
        authors: FieldValue.delete(),
        doi: FieldValue.delete(),
        normalizedDoi: FieldValue.delete(),
        year: FieldValue.delete(),
        journal: FieldValue.delete(),
        source: FieldValue.delete(),
      });
    } catch (error) {
      await removePaperAsset(markdown);
      throw error;
    }
    await Promise.all([
      removePaperAsset(previous.metadataFile),
      previous.pdf?.storagePath && previous.pdf.storagePath !== directAsset.publicId && removePaperAsset({ publicId: previous.pdf.storagePath, url: previous.pdfUrl || '', fileName: previous.pdfFileName || '' }),
    ]);

    return {
      ...updated,
      metadataFile: markdown,
      pdf: pdfMetadata,
      pdfUrl: directAsset.secureUrl,
      pdfFileName: directAsset.originalName,
      updatedAt: now,
    };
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
      }>,
    metadata: {
      searchExecutionId?: string;
      searchSource?: string;
      fileType?: string;
      totalRecords?: number;
      duplicateRecords?: number;
      skippedRecords?: number;
      duplicatePaperIds?: string[];
      duplicateImportedPaperIndexes?: number[];
    } = {},
  ): Promise<{ importedCount: number; batchId: string; importedPaperIds: string[] }> {
    const projectRef = db.collection('projects').doc(projectId);
    const batchDoc = projectRef.collection('importBatches').doc();
    const now = new Date().toISOString();

    const batch = db.batch();
    const papersRef = projectRef.collection('papers');
    const paperRefs = papersList.map(() => papersRef.doc());
    const linkedPaperIds = Array.from(new Set([
      ...paperRefs.map((paperRef) => paperRef.id),
      ...(metadata.duplicatePaperIds || []),
      ...(metadata.duplicateImportedPaperIndexes || [])
        .map((index) => paperRefs[index]?.id)
        .filter((id): id is string => Boolean(id)),
    ]));

    batch.set(batchDoc, {
      id: batchDoc.id,
      source: metadata.searchSource || source,
      fileType: metadata.fileType || source,
      count: papersList.length,
      totalRecords: metadata.totalRecords ?? papersList.length,
      importedRecords: papersList.length,
      duplicateRecords: metadata.duplicateRecords ?? 0,
      skippedRecords: metadata.skippedRecords ?? 0,
      ...(metadata.searchExecutionId ? { searchExecutionId: metadata.searchExecutionId } : {}),
      ...(metadata.searchSource ? { searchSource: metadata.searchSource } : {}),
      paperIds: linkedPaperIds,
      createdAt: now,
    });

    const importedPaperIds: string[] = [];

    const uploadedMetadata: NonNullable<Paper['metadataFile']>[] = [];
    try {
      for (const [index, item] of papersList.entries()) {
        const doc = paperRefs[index];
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
        paper.metadataFile = await uploadPaperMetadata(
          projectId,
          paperAssetBaseName(projectId, item.title),
          paperBibliography(paper),
        );
        uploadedMetadata.push(paper.metadataFile);
        batch.set(doc, paperRecord(paper));
      }

      await batch.commit();
    } catch (error) {
      await Promise.all(uploadedMetadata.map(removePaperAsset));
      throw error;
    }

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

    const items = await hydratePapers(docs.map((doc: QueryDocumentSnapshot) => doc.data() as Paper));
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
    paperSource?: string;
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

    const operational = snapshot.docs
      .map((doc: QueryDocumentSnapshot) => doc.data() as Paper)
      .filter((paper: Paper) => {
        if (!isPaperPoolVisible(paper)) return false;
        const hasFullText = Boolean(paper.pdfUrl || paper.pdf?.storagePath);
        const createdAt = Date.parse(paper.createdAt);
        if (
          hasSelectedPoolFilter(options.paperSource) &&
          (paper.source?.trim() || 'Unknown source').toLowerCase() !==
            options.paperSource?.trim().toLowerCase()
        ) return false;
        if (hasSelectedPoolFilter(options.searchSourceId) && paper.sourceId !== options.searchSourceId) return false;
        if (hasSelectedPoolFilter(options.importBatchId) && paper.importBatchId !== options.importBatchId) return false;
        if (options.fullTextState === 'has' && !hasFullText) return false;
        if (options.fullTextState === 'missing' && hasFullText) return false;
        if (options.recentlyImported && (!Number.isFinite(createdAt) || createdAt < recentlyImportedCutoff)) return false;
        // Review-process assignment is stored outside the paper document in the current model.
        // Keep this flag reserved until that relation is available rather than hiding imported papers.
        if (options.onlyUnused) return true;
        return true;
      });
    const needsMetadataFilter = Boolean(searchText || keyword || options.yearFrom !== undefined ||
      options.yearTo !== undefined || (options.doiState && options.doiState !== 'all'));
    const filtered = needsMetadataFilter
      ? (await hydratePapers(operational)).filter((paper: Paper) => {
          const authors = (paper.authors || [])
            .map((author: Paper['authors'][number]) => typeof author === 'string' ? author : author.name)
            .join(' ')
            .toLowerCase();
          const searchableText = [paper.title, paper.abstract, paper.doi, authors]
            .filter(Boolean).join(' ').toLowerCase();
          if (searchText && !searchableText.includes(searchText)) return false;
          if (keyword && !searchableText.includes(keyword)) return false;
          if (options.yearFrom !== undefined && (paper.year === undefined || paper.year < options.yearFrom)) return false;
          if (options.yearTo !== undefined && (paper.year === undefined || paper.year > options.yearTo)) return false;
          if (options.doiState === 'has' && !paper.doi) return false;
          if (options.doiState === 'missing' && paper.doi) return false;
          return true;
        })
      : operational;

    const totalCount = filtered.length;
    const totalPages = Math.max(Math.ceil(totalCount / pageSize), 1);
    const start = (pageNumber - 1) * pageSize;
    const page = filtered.slice(start, start + pageSize);
    const loadedPage = needsMetadataFilter ? page : await hydratePapers(page);
    const items = loadedPage.map((paper: Paper) => ({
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
      metadataFile: paper.metadataFile,
      metadataUrl: paper.metadataFile?.url,
      fullTextRetrievalStatus: null,
      fullTextRetrievalStatusText: null,
      pdfProcessingStatus: paper.pdf?.processingStatus ?? null,
      pdfFullTextStatus: paper.pdf?.fullText?.status ?? null,
      pdfProcessingError: paper.pdf?.processingError?.message ?? null,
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

    return hydratePaper(doc.data() as Paper);
  }

  async getPaperByIdGlobal(paperId: string, userId: string, isGlobalAdmin = false): Promise<Paper> {
    // This compatibility endpoint receives only paperId, so the project is found from the paper.
    const { projectId, doc: paperDoc } = await findPaperById(paperId);

    if (!isGlobalAdmin) {
      const projectDoc = await db.collection('projects').doc(projectId).get();
      const memberDoc = await db.collection('projects').doc(projectId).collection('members').doc(userId).get();
      if (!projectDoc.exists || (projectDoc.data()?.ownerId !== userId && !memberDoc.exists)) {
        throw new ForbiddenError('You are not a member of this project');
      }
    }

    return hydratePaper(paperDoc.data() as Paper);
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
    fileSize: number,
    extracted?: ParsedGrobidHeader | null,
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

    const previous = await hydratePaper(doc.data() as Paper);
    const updated: Paper = { ...previous, authors: paperBibliography(previous).authors };
    if (extracted) {
      if (!updated.title && extracted.title) updated.title = extracted.title;
      if (!updated.abstract && extracted.abstract) updated.abstract = extracted.abstract;
      if (!updated.doi && extracted.doi) updated.doi = extracted.doi;
      if (!updated.authors.length && extracted.authors?.length) {
        updated.authors = extracted.authors.map((name) => ({ name }));
      }
      updated.normalizedTitle = this.deduplicationService.normalizeTitle(updated.title);
      updated.normalizedDoi = this.deduplicationService.normalizeDoi(updated.doi);
    }
    const uploadTime = new Date();
    const assets = await uploadPaperPair(
      projectId,
      paperAssetBaseName(projectId, fileName, uploadTime),
      fileBuffer,
      paperBibliography(updated),
    );
    const now = new Date().toISOString();
    const pdfMetadata = {
      storagePath: assets.pdf.publicId,
      url: assets.pdf.url,
      fileName,
      sizeBytes: fileSize,
      uploadedAt: uploadTime.toISOString(),
      processingStatus: 'PENDING' as const,
      grobidExtracted: Boolean(extracted),
    };

    try {
      await paperRef.update({
        metadataFile: assets.markdown,
        pdf: pdfMetadata,
        pdfUrl: assets.pdf.url,
        pdfFileName: fileName,
        updatedAt: now,
        title: FieldValue.delete(),
        normalizedTitle: FieldValue.delete(),
        abstract: FieldValue.delete(),
        authors: FieldValue.delete(),
        doi: FieldValue.delete(),
        normalizedDoi: FieldValue.delete(),
        year: FieldValue.delete(),
        journal: FieldValue.delete(),
        source: FieldValue.delete(),
      });
    } catch (error) {
      await Promise.all([removePaperAsset(assets.pdf), removePaperAsset(assets.markdown)]);
      throw error;
    }
    await Promise.all([
      removePaperAsset(previous.metadataFile),
      previous.metadataFile && previous.pdf?.storagePath
        ? removePaperAsset({ publicId: previous.pdf.storagePath, url: previous.pdf.url || '', fileName: previous.pdfFileName || '' })
        : Promise.resolve(),
    ]);
    return { ...updated, metadataFile: assets.markdown, pdf: pdfMetadata, pdfUrl: assets.pdf.url, pdfFileName: fileName, updatedAt: now };
  }

  async finalizeDirectPaperPdfUpload(
    projectId: string,
    paperId: string,
    directAsset: DirectPdfAssetInput,
    extracted?: ParsedGrobidHeader | null,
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

    const previous = await hydratePaper(doc.data() as Paper);
    const updated: Paper = { ...previous, authors: paperBibliography(previous).authors };
    if (extracted) {
      if (!updated.title && extracted.title) updated.title = extracted.title;
      if (!updated.abstract && extracted.abstract) updated.abstract = extracted.abstract;
      if (!updated.doi && extracted.doi) updated.doi = extracted.doi;
      if (!updated.authors.length && extracted.authors?.length) {
        updated.authors = extracted.authors.map((name) => ({ name }));
      }
      updated.normalizedTitle = this.deduplicationService.normalizeTitle(updated.title);
      updated.normalizedDoi = this.deduplicationService.normalizeDoi(updated.doi);
    }

    const now = new Date().toISOString();
    const markdownAsset = await uploadPaperMetadata(
      projectId,
      directAsset.baseName,
      paperBibliography(updated),
    );

    const pdfMetadata = {
      storagePath: directAsset.publicId,
      url: directAsset.secureUrl,
      fileName: directAsset.originalName,
      sizeBytes: directAsset.sizeBytes,
      uploadedAt: now,
      processingStatus: directAsset.processingStatus ?? 'PENDING' as const,
      grobidExtracted: Boolean(extracted || directAsset.grobidExtracted),
      ...(directAsset.provisionalTitle ? { provisionalTitle: true } : {}),
    };

    try {
      await paperRef.update({
        metadataFile: markdownAsset,
        pdf: pdfMetadata,
        pdfUrl: directAsset.secureUrl,
        pdfFileName: directAsset.originalName,
        updatedAt: now,
        title: FieldValue.delete(),
        normalizedTitle: FieldValue.delete(),
        abstract: FieldValue.delete(),
        authors: FieldValue.delete(),
        doi: FieldValue.delete(),
        normalizedDoi: FieldValue.delete(),
        year: FieldValue.delete(),
        journal: FieldValue.delete(),
        source: FieldValue.delete(),
      });
    } catch (error) {
      await removePaperAsset(markdownAsset);
      throw error;
    }

    await Promise.all([
      removePaperAsset(previous.metadataFile),
      previous.metadataFile && previous.pdf?.storagePath && previous.pdf.storagePath !== directAsset.publicId
        ? removePaperAsset({ publicId: previous.pdf.storagePath, url: previous.pdf.url || '', fileName: previous.pdfFileName || '' })
        : Promise.resolve(),
    ]);

    return {
      ...updated,
      metadataFile: markdownAsset,
      pdf: pdfMetadata,
      pdfUrl: directAsset.secureUrl,
      pdfFileName: directAsset.originalName,
      updatedAt: now,
    };
  }

  async deletePaper(projectId: string, paperId: string): Promise<void> {
    const projectRef = db.collection('projects').doc(projectId);
    const paperRef = projectRef.collection('papers').doc(paperId);

    const doc = await paperRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    const paper = doc.data() as Paper;

    // 1. Delete paper document
    await paperRef.delete();

    // 2. Cascade delete from reviewProcessPapers (assignments)
    try {
      const assignmentsRef = projectRef.collection('reviewProcessPapers');
      const [directAssignment, assignedByField] = await Promise.all([
        assignmentsRef.doc(paperId).get(),
        assignmentsRef.where('paperId', '==', paperId).get(),
      ]);

      const batch = db.batch();
      if (directAssignment.exists) {
        batch.delete(directAssignment.ref);
      }
      assignedByField.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    } catch (err) {
      logger.warn({ projectId, paperId, err }, 'Failed to cascade delete reviewProcessPapers for paper');
    }

    // 3. Cascade delete from duplicatePairs
    try {
      const duplicatePairsRef = projectRef.collection('duplicatePairs');
      const [primaryDocs, secondaryDocs] = await Promise.all([
        duplicatePairsRef.where('primaryPaperId', '==', paperId).get(),
        duplicatePairsRef.where('secondaryPaperId', '==', paperId).get(),
      ]);
      const dupBatch = db.batch();
      primaryDocs.docs.forEach((d) => dupBatch.delete(d.ref));
      secondaryDocs.docs.forEach((d) => dupBatch.delete(d.ref));
      await dupBatch.commit();
    } catch (err) {
      logger.warn({ projectId, paperId, err }, 'Failed to cascade delete duplicatePairs for paper');
    }

    // 4. Clean up Cloudinary assets
    await Promise.all([
      removePaperAsset(paper.metadataFile),
      paper.pdf?.storagePath
        ? removePaperAsset({ publicId: paper.pdf.storagePath, url: paper.pdf.url || '', fileName: paper.pdfFileName || '' })
        : Promise.resolve(),
    ]);
  }

  async deletePaperByIdGlobal(paperId: string, userId: string, isGlobalAdmin = false): Promise<void> {
    const { projectId, doc: paperDoc } = await findPaperById(paperId);

    if (!isGlobalAdmin) {
      const projectDoc = await db.collection('projects').doc(projectId).get();
      const memberDoc = await db.collection('projects').doc(projectId).collection('members').doc(userId).get();
      const isOwner = projectDoc.exists && projectDoc.data()?.ownerId === userId;
      const memberRole = memberDoc.exists ? memberDoc.data()?.role : null;
      const isLead = normalizeProjectRole(memberRole) === 'OWNER';
      if (!isOwner && !isLead) {
        throw new ForbiddenError('You do not have permission to delete this paper');
      }
    }

    await this.deletePaper(projectId, paperDoc.id);
  }
}
