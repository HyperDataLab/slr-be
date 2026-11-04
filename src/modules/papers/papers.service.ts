
export interface DirectPdfAssetInput {
  publicId: string;
  secureUrl: string;
  originalName: string;
  sizeBytes: number;
  baseName: string;
  deliveryType?: string;
  artifactId?: string;
  checksum?: string;
  grobidExtracted?: boolean;
  /** The title came from the file name; background GROBID processing may replace it. */
  provisionalTitle?: boolean;
  /** Defaults to PENDING: attached PDFs are processed in the background. */
  processingStatus?: 'PENDING' | 'COMPLETED';
}

import { createLogger } from '../../config/logger.js';
import { normalizeProjectRole } from '../../middleware/role.middleware.js';
import { db } from '../../config/firebase.js';
import {
  bibliographyPatch, hydratePaper, hydratePapers, paperArtifactDeliveryUrl, paperAssetBaseName, paperBibliography, paperRecord,
  uploadPaperMetadata, uploadPaperPair, removePaperAsset,
} from './paper-assets.js';
import { Paper, PaperStatus } from './papers.types.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { DeduplicationService } from '../deduplication/deduplication.service.js';
import { findPaperById } from './paper-lookup.js';
import type { DocumentSnapshot, Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import type { ParsedGrobidHeader } from '../grobid/grobid.service.js';
import { researchRepository } from '../research-repository/research-repository.service.js';
import { createHash } from 'node:crypto';
import { downloadPaperPdf } from '../pdf-processing/pdf-download.js';
import { enqueuePaperAiAnalysis } from '../paper-ai-analysis/paper-ai-analysis.queue.js';
import { cacheService } from '../../shared/cache/cache.service.js';

const logger = createLogger('PAPERS');
const createSha256 = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');

type PaperPoolListResult = {
  items: Array<Record<string, unknown> & { id: string }>;
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
};

async function queuePaperAiAnalysis(projectId: string, paperId: string, context: string): Promise<void> {
  await enqueuePaperAiAnalysis(projectId, paperId).catch((error) => {
    logger.warn({ err: error, projectId, paperId }, `Could not queue paper AI analysis after ${context}`);
  });
}

export function hasSelectedPoolFilter(value?: string): boolean {
  const normalized = value?.trim().toLowerCase();
  return Boolean(normalized && normalized !== 'all');
}

export function isPaperPoolVisible(paper: Pick<Paper, 'status' | 'isDuplicate'>): boolean {
  return paper.status !== 'DUPLICATE' && paper.isDuplicate !== true;
}
import { PaginatedResult } from '../../shared/types/common.types.js';

import { papersForProject } from './paper-collection.js';
export class PapersService {
  private deduplicationService = new DeduplicationService();

  private async ensurePaperWork(projectId: string, paper: Paper): Promise<string> {
    if (paper.workId) return paper.workId;
    const work = await researchRepository.resolveOrCreateWork({
      metadata: { title: paper.title, normalizedTitle: paper.normalizedTitle || this.deduplicationService.normalizeTitle(paper.title), abstract: paper.abstract, authors: paper.authors, doi: paper.doi, normalizedDoi: paper.normalizedDoi, publicationYear: paper.year, venue: paper.journal },
      identifier: { doi: paper.normalizedDoi || paper.doi },
      source: { provider: paper.source || 'LEGACY', externalId: paper.sourceId, originalMetadata: paperBibliography(paper) },
      projectId,
      internalIdentity: `${projectId}:${paper.id}`,
    });
    return work.workId;
  }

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

    const papersRef = papersForProject(projectRef);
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
      openAlexId?: string;
      year?: number;
      journal?: string;
      journalIssn?: string;
      volume?: string;
      issue?: string;
      pages?: string;
      publicationDate?: string;
      publisher?: string;
      language?: string;
      publicationType?: string;
      keywords?: string[];
      externalIdentifiers?: Record<string, string>;
      sourceUrl?: string;
      originalMetadata?: Record<string, unknown>;
      classification?: { primaryTopicId?: string; topicIds?: string[]; subfieldIds?: string[]; fieldIds?: string[]; domainIds?: string[]; taxonomyVersion?: string };
      source?: string;
      sourceId?: string;
      importBatchId?: string;
      /** Optional stable id for idempotent external intake. */
      paperId?: string;
      sourcePriority?: number;
    },
    pdfFile?: { buffer: Buffer; originalName: string; size: number; grobidExtracted?: boolean; provisionalTitle?: boolean },
    directPdfAsset?: DirectPdfAssetInput,
  ): Promise<Paper> {
    const papersRef = papersForProject(db.collection('projects').doc(projectId));
    const paperDoc = data.paperId ? papersRef.doc(data.paperId) : papersRef.doc();
    if (data.paperId) {
      const existing = await paperDoc.get();
      if (existing.exists) {
        const current = await hydratePaper(existing.data() as Paper);
        if (this.deduplicationService.normalizeDoi(current.doi) !== this.deduplicationService.normalizeDoi(data.doi)) {
          throw new ConflictError('The deterministic paper ID is already used by a different paper', 'PAPER_ID_CONFLICT');
        }
        return current;
      }
    }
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

    const work = await researchRepository.resolveOrCreateWork({
      metadata: { title: paper.title, normalizedTitle: paper.normalizedTitle, abstract: paper.abstract, authors: paper.authors, doi: paper.doi, normalizedDoi: paper.normalizedDoi, openAlexId: data.openAlexId, publicationYear: paper.year, publicationDate: data.publicationDate, venue: paper.journal, journal: paper.journal, journalIssn: data.journalIssn, volume: data.volume, issue: data.issue, pages: data.pages, publisher: data.publisher, language: data.language, publicationType: data.publicationType, keywords: data.keywords, externalIdentifiers: data.externalIdentifiers },
      identifier: { doi: paper.normalizedDoi, openAlexId: data.openAlexId, external: data.externalIdentifiers },
      source: { provider: paper.source, externalId: data.sourceId || paper.sourceId, sourceUrl: data.sourceUrl, originalMetadata: data.originalMetadata || paperBibliography(paper), priority: data.sourcePriority },
      projectId,
      internalIdentity: `${projectId}:${paper.id}`,
      classification: data.classification,
    });
    paper.workId = work.workId;
    const storageLocation = await researchRepository.getStorageLocation(work.workId);

    const baseName = directPdfAsset?.baseName || paperAssetBaseName(projectId, pdfFile?.originalName || data.title, new Date(now));
    const pdfChecksum = pdfFile ? createSha256(pdfFile.buffer) : undefined;
    const reusablePdf = pdfChecksum
      ? await researchRepository.findReadyArtifactByChecksum(work.workId, 'SOURCE_PDF', pdfChecksum, projectId)
      : null;
    const assets = pdfFile && reusablePdf
      ? {
          markdown: await uploadPaperMetadata(projectId, baseName, paperBibliography(paper), paper.workId, storageLocation),
          pdf: {
            publicId: reusablePdf.publicId,
            url: paperArtifactDeliveryUrl({ publicId: reusablePdf.publicId, deliveryType: reusablePdf.deliveryType, fileName: pdfFile.originalName }),
            fileName: pdfFile.originalName,
            artifactId: reusablePdf.artifactId,
            deliveryType: reusablePdf.deliveryType,
            checksum: reusablePdf.checksum || undefined,
            sizeBytes: reusablePdf.sizeBytes || undefined,
          },
        }
      : pdfFile
      ? await uploadPaperPair(projectId, baseName, pdfFile.buffer, paperBibliography(paper), paper.workId, storageLocation)
      : directPdfAsset
      ? { markdown: await uploadPaperMetadata(projectId, baseName, paperBibliography(paper), paper.workId, storageLocation), pdf: { publicId: directPdfAsset.publicId, url: directPdfAsset.secureUrl, fileName: directPdfAsset.originalName, artifactId: directPdfAsset.artifactId, deliveryType: directPdfAsset.deliveryType, checksum: directPdfAsset.checksum, sizeBytes: directPdfAsset.sizeBytes } }
      : { markdown: await uploadPaperMetadata(projectId, baseName, paperBibliography(paper), paper.workId, storageLocation), pdf: undefined };
    paper.metadataFile = assets.markdown;
    if (assets.pdf) {
      paper.pdf = {
        artifactId: assets.pdf.artifactId,
        storagePath: assets.pdf.publicId,
        ...(assets.pdf.deliveryType ? { deliveryType: assets.pdf.deliveryType } : {}),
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
      await researchRepository.registerArtifact({ workId: paper.workId, kind: 'METADATA_SNAPSHOT', artifactId: assets.markdown.artifactId, publicId: assets.markdown.publicId, contentType: 'text/markdown', checksum: assets.markdown.checksum, sizeBytes: assets.markdown.sizeBytes, deliveryType: assets.markdown.deliveryType, projectId });
      if (assets.pdf) await researchRepository.registerArtifact({ workId: paper.workId, kind: 'SOURCE_PDF', artifactId: assets.pdf.artifactId, publicId: assets.pdf.publicId, contentType: 'application/pdf', checksum: assets.pdf.checksum, sizeBytes: directPdfAsset?.sizeBytes ?? assets.pdf.sizeBytes ?? pdfFile?.size, deliveryType: assets.pdf.deliveryType, projectId });
      await paperDoc.set(paperRecord(paper));
    } catch (error) {
      // Retain uploaded bytes for reconciliation; a failed Firestore write is not permission to delete an artifact.
      throw error;
    }
    await queuePaperAiAnalysis(projectId, paper.id, 'paper creation or import');
    return hydratePaper(paper);
  }

  async attachDirectPdfAsset(
    projectId: string,
    paperId: string,
    directAsset: DirectPdfAssetInput,
    extracted?: ParsedGrobidHeader | null,
  ): Promise<Paper> {
    return this.finalizeDirectPaperPdfUpload(projectId, paperId, directAsset, extracted);
  }

  async importBatch(
    projectId: string,
    source: string,
    papersList: Array<{
      title: string;
      abstract?: string;
      authors?: any[];
      doi?: string;
      openAlexId?: string;
      year?: number;
      journal?: string;
      journalIssn?: string;
      volume?: string;
      issue?: string;
      pages?: string;
      classification?: { primaryTopicId?: string; topicIds?: string[]; subfieldIds?: string[]; fieldIds?: string[]; domainIds?: string[]; taxonomyVersion?: string };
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
    const papersRef = papersForProject(projectRef);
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
        const work = await researchRepository.resolveOrCreateWork({
          metadata: { title: paper.title, normalizedTitle: paper.normalizedTitle, abstract: paper.abstract, authors: paper.authors, doi: paper.doi, normalizedDoi: paper.normalizedDoi, openAlexId: item.openAlexId, publicationYear: paper.year, venue: paper.journal, journal: item.journal, journalIssn: item.journalIssn, volume: item.volume, issue: item.issue, pages: item.pages },
          identifier: { doi: paper.normalizedDoi, openAlexId: item.openAlexId },
          source: { provider: paper.source, externalId: paper.sourceId, originalMetadata: paperBibliography(paper) },
          projectId,
          internalIdentity: `${projectId}:${paper.id}`,
          classification: item.classification,
        });
        paper.workId = work.workId;
        const storageLocation = await researchRepository.getStorageLocation(work.workId);
        paper.metadataFile = await uploadPaperMetadata(
          projectId,
          paperAssetBaseName(projectId, item.title),
          paperBibliography(paper),
          paper.workId,
          storageLocation,
        );
        uploadedMetadata.push(paper.metadataFile);
        await researchRepository.registerArtifact({ workId: paper.workId, kind: 'METADATA_SNAPSHOT', artifactId: paper.metadataFile.artifactId, publicId: paper.metadataFile.publicId, contentType: 'text/markdown', checksum: paper.metadataFile.checksum, sizeBytes: paper.metadataFile.sizeBytes, deliveryType: paper.metadataFile.deliveryType, projectId });
        batch.set(doc, paperRecord(paper));
      }

      await batch.commit();
      await Promise.all(importedPaperIds.map((paperId) => queuePaperAiAnalysis(projectId, paperId, 'bibliography import')));
    } catch (error) {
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
    let query: Query = papersForProject(db
      .collection('projects')
      .doc(projectId))
      .orderBy('createdAt', 'desc');

    if (options.status) {
      query = query.where('status', '==', options.status);
    }

    const pageSize = options.limit || 50;
    query = query.limit(pageSize + 1);

    if (options.cursor) {
      const cursorDoc = await papersForProject(db
        .collection('projects')
        .doc(projectId))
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
  }): Promise<PaperPoolListResult> {
    const cacheDimensions = [
      projectId,
      options.searchText?.trim().toLocaleLowerCase() || '',
      options.keyword?.trim().toLocaleLowerCase() || '',
      options.yearFrom ?? null,
      options.yearTo ?? null,
      options.paperSource?.trim().toLocaleLowerCase() || '',
      options.searchSourceId || '',
      options.importBatchId || '',
      options.doiState || 'all',
      options.fullTextState || 'all',
      options.onlyUnused === true,
      options.recentlyImported === true,
      options.pageNumber ?? 1,
      options.pageSize ?? 25,
    ];
    const cacheKey = `paper-pool:list:${createHash('sha256').update(JSON.stringify(cacheDimensions)).digest('hex')}`;
    const cached = await cacheService.get<Awaited<ReturnType<PapersService['listPaperPool']>>>(cacheKey);
    if (cached !== null) return cached;

    const snapshot = await papersForProject(db
      .collection('projects')
      .doc(projectId))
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
      workId: paper.workId,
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

    const result = {
      items,
      pageNumber,
      pageSize,
      totalCount,
      totalPages,
    };
    await cacheService.set(cacheKey, result, 2_000);
    return result;
  }

  async getPaper(projectId: string, paperId: string): Promise<Paper> {
    const doc = await papersForProject(db
      .collection('projects')
      .doc(projectId))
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
    const paperRef = papersForProject(db
      .collection('projects')
      .doc(projectId))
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
    const paperRef = papersForProject(db
      .collection('projects')
      .doc(projectId))
      .doc(paperId);

    const doc = await paperRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    const previous = await hydratePaper(doc.data() as Paper);
    const updated: Paper = { ...previous, authors: paperBibliography(previous).authors };
    updated.workId = await this.ensurePaperWork(projectId, updated);
    const storageLocation = await researchRepository.getStorageLocation(updated.workId);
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
      updated.workId,
      storageLocation,
    );
    const now = new Date().toISOString();
    const pdfMetadata = {
      artifactId: assets.pdf.artifactId,
      storagePath: assets.pdf.publicId,
      deliveryType: assets.pdf.deliveryType || 'upload',
      url: assets.pdf.url,
      fileName,
      sizeBytes: fileSize,
      uploadedAt: uploadTime.toISOString(),
      processingStatus: 'PENDING' as const,
      grobidExtracted: Boolean(extracted),
    };

    try {
      await researchRepository.registerArtifact({ workId: updated.workId, kind: 'METADATA_SNAPSHOT', artifactId: assets.markdown.artifactId, publicId: assets.markdown.publicId, contentType: 'text/markdown', checksum: assets.markdown.checksum, sizeBytes: assets.markdown.sizeBytes, deliveryType: assets.markdown.deliveryType, projectId });
      await researchRepository.registerArtifact({ workId: updated.workId, kind: 'SOURCE_PDF', artifactId: assets.pdf.artifactId, publicId: assets.pdf.publicId, contentType: 'application/pdf', checksum: assets.pdf.checksum || createSha256(fileBuffer), sizeBytes: fileSize, deliveryType: assets.pdf.deliveryType, projectId });
      await paperRef.update({
        workId: updated.workId,
        metadataFile: assets.markdown,
        pdf: pdfMetadata,
        pdfUrl: assets.pdf.url,
        pdfFileName: fileName,
        updatedAt: now,
        ...bibliographyPatch(paperBibliography(updated)),
      });
    } catch (error) {
      throw error;
    }
    await queuePaperAiAnalysis(projectId, paperId, 'PDF upload');
    // Previous artifact versions remain immutable and available for lineage/reconciliation.
    return hydratePaper({ ...updated, metadataFile: assets.markdown, pdf: pdfMetadata, pdfUrl: assets.pdf.url, pdfFileName: fileName, updatedAt: now });
  }

  async finalizeDirectPaperPdfUpload(
    projectId: string,
    paperId: string,
    directAsset: DirectPdfAssetInput,
    extracted?: ParsedGrobidHeader | null,
  ): Promise<Paper> {
    const paperRef = papersForProject(db
      .collection('projects')
      .doc(projectId))
      .doc(paperId);

    const doc = await paperRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    const previous = await hydratePaper(doc.data() as Paper);
    const updated: Paper = { ...previous, authors: paperBibliography(previous).authors };
    updated.workId = await this.ensurePaperWork(projectId, updated);
    const storageLocation = await researchRepository.getStorageLocation(updated.workId);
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
    const pdfBuffer = await downloadPaperPdf(directAsset.publicId, directAsset.deliveryType || 'upload');
    const checksum = createSha256(pdfBuffer);
    const reusablePdf = await researchRepository.findReadyArtifactByChecksum(updated.workId, 'SOURCE_PDF', checksum, projectId);
    const assets = reusablePdf
      ? {
          markdown: await uploadPaperMetadata(projectId, directAsset.baseName, paperBibliography(updated), updated.workId, storageLocation),
          pdf: {
            publicId: reusablePdf.publicId,
            url: paperArtifactDeliveryUrl({ publicId: reusablePdf.publicId, deliveryType: reusablePdf.deliveryType, fileName: directAsset.originalName }),
            fileName: directAsset.originalName,
            artifactId: reusablePdf.artifactId,
            deliveryType: reusablePdf.deliveryType,
            checksum: reusablePdf.checksum || undefined,
            sizeBytes: reusablePdf.sizeBytes || undefined,
          },
        }
      : await uploadPaperPair(projectId, directAsset.baseName, pdfBuffer, paperBibliography(updated), updated.workId, storageLocation);

    const pdfMetadata = {
      artifactId: assets.pdf.artifactId,
      storagePath: assets.pdf.publicId,
      deliveryType: assets.pdf.deliveryType || 'authenticated',
      url: assets.pdf.url,
      fileName: directAsset.originalName,
      sizeBytes: pdfBuffer.byteLength,
      uploadedAt: now,
      processingStatus: directAsset.processingStatus ?? 'PENDING' as const,
      grobidExtracted: Boolean(extracted || directAsset.grobidExtracted),
      ...(directAsset.provisionalTitle ? { provisionalTitle: true } : {}),
    };

    try {
      await researchRepository.registerArtifact({ workId: updated.workId, kind: 'METADATA_SNAPSHOT', artifactId: assets.markdown.artifactId, publicId: assets.markdown.publicId, contentType: 'text/markdown', checksum: assets.markdown.checksum, sizeBytes: assets.markdown.sizeBytes, deliveryType: assets.markdown.deliveryType, projectId });
      await researchRepository.registerArtifact({ workId: updated.workId, kind: 'SOURCE_PDF', artifactId: assets.pdf.artifactId, publicId: assets.pdf.publicId, contentType: 'application/pdf', checksum: assets.pdf.checksum, sizeBytes: pdfBuffer.byteLength, deliveryType: assets.pdf.deliveryType, projectId });
      await paperRef.update({
        workId: updated.workId,
        metadataFile: assets.markdown,
        pdf: pdfMetadata,
        pdfUrl: assets.pdf.url,
        pdfFileName: directAsset.originalName,
        updatedAt: now,
        ...bibliographyPatch(paperBibliography(updated)),
      });
    } catch (error) {
      throw error;
    }

    await queuePaperAiAnalysis(projectId, paperId, 'direct PDF upload');
    // The Work artifact is verified and persisted, so remove the temporary project upload copy.
    if (assets.pdf.publicId !== directAsset.publicId) await removePaperAsset({ publicId: directAsset.publicId });

    return hydratePaper({
      ...updated,
      metadataFile: assets.markdown,
      pdf: pdfMetadata,
      pdfUrl: assets.pdf.url,
      pdfFileName: directAsset.originalName,
      updatedAt: now,
    });
  }

  async deletePaper(projectId: string, paperId: string): Promise<void> {
    const projectRef = db.collection('projects').doc(projectId);
    const paperRef = papersForProject(projectRef).doc(paperId);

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

    // Cloudinary artifacts belong to the canonical Work and are not deleted with a project membership.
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
