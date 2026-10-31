import { db } from '../../config/firebase.js';
import { hydratePaper, hydratePapers, paperAssetBaseName, paperBibliography, paperRecord, uploadPaperMetadata } from './paper-assets.js';
import { findPaperById } from './paper-lookup.js';
import { isPaperPoolVisible } from './papers.service.js';
import { Paper } from './papers.types.js';
import {
  CandidatePaperDto,
  CandidateStatus,
  PaperWithCandidateDto,
} from './candidate-papers.types.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { resolveProjectRole } from '../../middleware/role.middleware.js';
import type { AuthenticatedUser } from '../../shared/types/common.types.js';
import { PdfProcessingError } from '../grobid/grobid.errors.js';
import { GrobidService } from '../grobid/grobid.service.js';
import { assertPdfBuffer } from '../grobid/pdf-validation.js';
import { parseTei } from '../grobid/tei-parser.js';
import { downloadPaperPdf } from '../pdf-processing/pdf-download.js';
import { buildCandidates, countDuplicateCandidates, normalizeDoi, normalizeTitle } from './candidate-references.js';
import { mapCrossrefWorkToPaper, PaperImportService } from '../paper-import/paper-import.service.js';
import { researchRepository } from '../research-repository/research-repository.service.js';
import { createLogger } from '../../config/logger.js';
import { enqueuePaperAiAnalysis } from '../paper-ai-analysis/paper-ai-analysis.queue.js';
import { enqueuePaperReferenceExtraction, referenceExtractionJobRef, toPaperReferenceExtractionJobStatus, type PaperReferenceExtractionJob, type PaperReferenceExtractionJobStatus } from './paper-reference-extraction.jobs.js';

import { papersForProject } from './paper-collection.js';
const logger = createLogger('CANDIDATE_PAPERS');

/** Candidates are read by any member of the project and changed by its owner or lecturers. */
const requireMember = (projectId: string, user: AuthenticatedUser) => resolveProjectRole(projectId, user);
const requireContributor = async (projectId: string, user: AuthenticatedUser): Promise<void> => {
  if ((await resolveProjectRole(projectId, user)) === 'REVIEWER') {
    throw new ForbiddenError('Reviewers cannot change snowballing candidates');
  }
};

const GROBID_UNAVAILABLE_STATUS = 503;
const PDF_UNPROCESSABLE_STATUS = 422;

export class CandidatePapersService {
  private grobid = new GrobidService();
  private paperImport = new PaperImportService();

  async getPapersWithCandidates(
    projectId: string,
    options: {
      pageNumber?: number;
      pageSize?: number;
      searchTerm?: string;
      year?: string;
    },
  ) {
    const pageNumber = Math.max(Number(options.pageNumber) || 1, 1);
    const pageSize = Math.min(Math.max(Number(options.pageSize) || 10, 1), 100);

    const snapshot = await papersForProject(db
      .collection('projects')
      .doc(projectId))
      .get();

    let papers = await hydratePapers(snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as Paper)));

    // Keep imported source papers in this overview; snowballed references are
    // reviewed from their source paper's candidate workspace instead.
    papers = papers.filter(
      (p) => isPaperPoolVisible(p) && p.source?.toUpperCase() !== 'SNOWBALLING',
    );

    if (options.searchTerm) {
      const search = options.searchTerm.trim().toLowerCase();
      papers = papers.filter((p) => {
        const title = (p.title || '').toLowerCase();
        const doi = (p.doi || '').toLowerCase();
        const authors = Array.isArray(p.authors)
          ? p.authors.join(' ').toLowerCase()
          : String(p.authors || '').toLowerCase();
        return title.includes(search) || doi.includes(search) || authors.includes(search);
      });
    }

    if (options.year) {
      const yearStr = String(options.year).trim();
      papers = papers.filter((p) => String(p.year || '') === yearStr);
    }

    const totalCount = papers.length;
    const totalPages = Math.ceil(totalCount / pageSize) || 0;
    const startIndex = (pageNumber - 1) * pageSize;
    const paginatedPapers = papers.slice(startIndex, startIndex + pageSize);

    const items: PaperWithCandidateDto[] = await Promise.all(
      paginatedPapers.map(async (paper) => {
        const subColSnapshot = await papersForProject(db
          .collection('projects')
          .doc(projectId))
          .doc(paper.id)
          .collection('candidates')
          .get();

        const topColSnapshot = await db
          .collection('candidate_papers')
          .where('originPaperId', '==', paper.id)
          .get();

        const combinedCandidates = [
          ...subColSnapshot.docs.map((d) => d.data() as CandidatePaperDto),
          ...topColSnapshot.docs.map((d) => d.data() as CandidatePaperDto),
        ];

        // Deduplicate by candidateId
        const uniqueMap = new Map<string, CandidatePaperDto>();
        for (const c of combinedCandidates) {
          if (c.candidateId) uniqueMap.set(c.candidateId, c);
        }
        const candidates = Array.from(uniqueMap.values());

        const candidateCount = (paper as any).candidateCount ?? candidates.length;
        const suggestedCount =
          (paper as any).suggestedCount ??
          candidates.filter((c) => c.status === CandidateStatus.Suggested).length;
        const duplicateCount = countDuplicateCandidates(candidates);

        const authorsText = Array.isArray(paper.authors)
          ? paper.authors.join(', ')
          : String(paper.authors || '');

        return {
          id: paper.id,
          title: paper.title || '',
          authors: authorsText,
          abstract: paper.abstract || '',
          publicationYear: String(paper.year || ''),
          doi: paper.doi || '',
          sourceType: paper.source || 'DatabaseSearch',
          source: paper.source || '',
          pdfUrl: paper.pdfUrl || paper.pdf?.storagePath || undefined,
          importedAt: paper.createdAt || new Date().toISOString(),
          candidateCount,
          suggestedCount,
          duplicateCount,
        };
      }),
    );

    return {
      items,
      pageNumber,
      pageSize,
      totalCount,
      totalPages,
    };
  }

  async findPaperLocation(paperId: string): Promise<{ projectId: string; paper: Paper }> {
    const { projectId, doc } = await findPaperById(paperId);
    return { projectId, paper: await hydratePaper({ ...doc.data(), id: doc.id } as Paper) };
  }

  async getCandidatesByPaperId(
    paperId: string,
    options: {
      pageNumber?: number;
      pageSize?: number;
      searchTerm?: string;
      status?: number;
      year?: string;
    },
    user: AuthenticatedUser,
  ) {
    const pageNumber = Math.max(Number(options.pageNumber) || 1, 1);
    const pageSize = Math.min(Math.max(Number(options.pageSize) || 10, 1), 100);

    const location = await this.findPaperLocation(paperId);
    const { projectId } = location;
    await requireMember(projectId, user);

    // Candidates are stored under the paper and mirrored in a root collection; the root copy wins.
    const [subSnapshot, topSnapshot] = await Promise.all([
      papersForProject(db.collection('projects').doc(projectId)).doc(paperId).collection('candidates').get(),
      db.collection('candidate_papers').where('originPaperId', '==', paperId).where('projectId', '==', projectId).get(),
    ]);
    const candidatesMap = new Map<string, CandidatePaperDto>();
    [...subSnapshot.docs, ...topSnapshot.docs].forEach((doc) => {
      const data = doc.data() as CandidatePaperDto;
      const candidateId = data.candidateId || doc.id;
      candidatesMap.set(candidateId, { ...data, candidateId });
    });

    let candidates = Array.from(candidatesMap.values());

    if (options.searchTerm) {
      const search = options.searchTerm.trim().toLowerCase();
      candidates = candidates.filter((c) => {
        const title = (c.title || '').toLowerCase();
        const authors = (c.authors || '').toLowerCase();
        const doi = (c.doi || '').toLowerCase();
        return title.includes(search) || authors.includes(search) || doi.includes(search);
      });
    }

    if (options.status !== undefined && options.status !== null) {
      const s = Number(options.status);
      candidates = candidates.filter((c) => Number(c.status) === s);
    }

    if (options.year) {
      const y = String(options.year).trim();
      candidates = candidates.filter((c) => String(c.publicationYear || '') === y);
    }

    const totalCount = candidates.length;
    const totalPages = Math.ceil(totalCount / pageSize) || 0;
    const startIndex = (pageNumber - 1) * pageSize;
    const items = candidates.slice(startIndex, startIndex + pageSize);

    return {
      items,
      pageNumber,
      pageSize,
      totalCount,
      totalPages,
    };
  }

  /**
   * Reads the reference list of the paper's PDF with GROBID and stores each reference as a candidate.
   * References found earlier are left as they are, so a decision made on them is never reset.
   */
  async startReferenceExtraction(paperId: string, user: AuthenticatedUser) {
    const { projectId, doc } = await findPaperById(paperId);
    await requireContributor(projectId, user);
    const paper = doc.data() as Paper;
    if (!paper.pdf?.storagePath) {
      throw new ConflictError('Upload the full text of this paper before extracting its references', 'PAPER_PDF_REQUIRED');
    }
    return enqueuePaperReferenceExtraction(paperId, projectId);
  }

  async getReferenceExtractionJob(paperId: string, jobId: string, user: AuthenticatedUser): Promise<PaperReferenceExtractionJobStatus> {
    const { projectId } = await findPaperById(paperId);
    await requireMember(projectId, user);
    const snapshot = await referenceExtractionJobRef(paperId).get();
    const job = snapshot.data() as PaperReferenceExtractionJob | undefined;
    if (!job || job.jobId !== jobId || job.projectId !== projectId) {
      throw new NotFoundError('Reference extraction job not found', 'REFERENCE_EXTRACTION_JOB_NOT_FOUND');
    }
    return toPaperReferenceExtractionJobStatus(job);
  }

  /** Called only by the background worker after the request has returned 202. */
  async processReferenceExtraction(paperId: string) {
    const { projectId, paper } = await this.findPaperLocation(paperId);
    if (!paper.pdf?.storagePath) {
      throw new ConflictError('Upload the full text of this paper before extracting its references', 'PAPER_PDF_REQUIRED');
    }
    return this.persistExtractedReferences(paperId, projectId, paper);
  }

  /** Retained as the synchronous domain operation for internal callers. */
  async extractReferences(paperId: string, user: AuthenticatedUser) {
    const { projectId, paper } = await this.findPaperLocation(paperId);
    await requireContributor(projectId, user);
    const pdfId = paper.pdf?.storagePath;
    if (!pdfId) {
      throw new ConflictError('Upload the full text of this paper before extracting its references', 'PAPER_PDF_REQUIRED');
    }

    return this.persistExtractedReferences(paperId, projectId, paper);
  }

  private async persistExtractedReferences(paperId: string, projectId: string, paper: Paper) {
    const pdfId = paper.pdf?.storagePath;
    if (!pdfId) throw new ConflictError('Upload the full text of this paper before extracting its references', 'PAPER_PDF_REQUIRED');
    const references = await this.readReferences(pdfId, paper.pdf?.deliveryType || 'upload');

    const paperRef = papersForProject(db.collection('projects').doc(projectId)).doc(paperId);
    const known = await this.knownPapers(projectId, paperId);
    const candidates = buildCandidates({ id: paperId, title: paper.title || '' }, references, known);

    const existing = await paperRef.collection('candidates').get();
    const existingIds = new Set(existing.docs.map((doc) => doc.id));
    const added = candidates.filter((candidate) => !existingIds.has(candidate.candidateId));

    const now = new Date().toISOString();
    const batch = db.batch();
    added.forEach((candidate) => {
      batch.set(paperRef.collection('candidates').doc(candidate.candidateId), { ...candidate, createdAt: now, updatedAt: now });
      // Root copy for queries across a project's papers.
      batch.set(db.collection('candidate_papers').doc(candidate.candidateId), { ...candidate, projectId, createdAt: now, updatedAt: now });
    });
    batch.set(paperRef, {
      candidateCount: existingIds.size + added.length,
      hasReferencesExtracted: true,
      referencesExtractedAt: now,
      updatedAt: now,
    }, { merge: true });
    await batch.commit();

    return { found: references.length, added: added.length, message: `${added.length} new reference(s) added to the candidate pool.` };
  }

  private async readReferences(pdfPublicId: string, deliveryType = 'upload') {
    try {
      if (!await this.grobid.isAlive()) {
        throw new PdfProcessingError('GROBID_UNAVAILABLE', 'GROBID service is unreachable', true);
      }
      const pdf = await downloadPaperPdf(pdfPublicId, deliveryType);
      assertPdfBuffer(pdf);
      return parseTei(await this.grobid.processFulltext(pdf)).references;
    } catch (error) {
      if (error instanceof PdfProcessingError) {
        throw new AppError(error.message, error.retryable ? GROBID_UNAVAILABLE_STATUS : PDF_UNPROCESSABLE_STATUS, error.code);
      }
      throw error;
    }
  }

  /** DOIs and titles of the project's other papers. */
  private async knownPapers(projectId: string, exceptPaperId: string) {
    const snapshot = await papersForProject(db.collection('projects').doc(projectId)).get();
    const papers = await hydratePapers(snapshot.docs
      .filter((doc) => doc.id !== exceptPaperId)
      .map((doc) => ({ ...doc.data(), id: doc.id }) as Paper));
    return {
      dois: new Set(papers.map((paper) => normalizeDoi(paper.doi)).filter(Boolean)),
      titles: new Set(papers.map((paper) => normalizeTitle(paper.title)).filter(Boolean)),
    };
  }

  async selectCandidates(input: { projectId: string; candidateIds: string[] }, user: AuthenticatedUser) {
    const { projectId, candidateIds } = input;
    const userId = user.uid;
    await requireContributor(projectId, user);
    if (!candidateIds || !candidateIds.length) {
      return { success: true, isSuccess: true, message: 'No candidates selected.' };
    }

    const now = new Date().toISOString();
    const batch = db.batch();
    const promotedPaperIds: string[] = [];
    const uploadedMetadata: NonNullable<Paper['metadataFile']>[] = [];

    try {
      for (const candidateId of candidateIds) {
        // Find candidate from top-level or subcollection
        const topRef = db.collection('candidate_papers').doc(candidateId);
        const topDoc = await topRef.get();
        const candData = topDoc.exists ? (topDoc.data() as CandidatePaperDto & { projectId?: string }) : null;
        if (!candData || candData.projectId !== projectId) {
          throw new NotFoundError(`Candidate ${candidateId} not found in this project`, 'CANDIDATE_NOT_FOUND');
        }
        if (candData.isSelectedInProjectRepository) continue;

        const metadataWork = await this.paperImport.findWorkWithAbstract({
          doi: candData.doi || undefined,
          title: candData.title || '',
          authors: candData.authors || undefined,
          year: candData.publicationYear ? Number(candData.publicationYear) : undefined,
        });
        const resolved = metadataWork ? mapCrossrefWorkToPaper(metadataWork) : null;

        if (topDoc.exists) {
          batch.set(
            topRef,
            {
              isSelectedInProjectRepository: true,
              status: CandidateStatus.Matched,
              statusText: 'Matched',
              selectedBy: userId,
              selectedAt: now,
              updatedAt: now,
            },
            { merge: true },
          );
        }

        if (candData.originPaperId) {
          const subRef = papersForProject(db
            .collection('projects')
            .doc(projectId))
            .doc(candData.originPaperId)
            .collection('candidates')
            .doc(candidateId);
          batch.set(
            subRef,
            {
              isSelectedInProjectRepository: true,
              status: CandidateStatus.Matched,
              statusText: 'Matched',
              selectedBy: userId,
              selectedAt: now,
              updatedAt: now,
            },
            { merge: true },
          );

          // Add as a new paper in the project repository
          const newPaperRef = papersForProject(db.collection('projects').doc(projectId)).doc();
          promotedPaperIds.push(newPaperRef.id);
          const paper: Paper = {
            id: newPaperRef.id,
            projectId,
            title: resolved?.title || candData.title,
            normalizedTitle: normalizeTitle(resolved?.title || candData.title),
            authors: resolved?.authors.length ? resolved.authors : (candData.authors ? candData.authors.split(', ') : []),
            doi: resolved?.doi || candData.doi || undefined,
            normalizedDoi: normalizeDoi(resolved?.doi || candData.doi || undefined) || undefined,
            year: resolved?.year || (candData.publicationYear ? Number(candData.publicationYear) : undefined),
            abstract: resolved?.abstract || '',
            journal: resolved?.journal || '',
            source: 'SNOWBALLING',
            status: 'IMPORTED',
            isDuplicate: false,
            createdAt: now,
            updatedAt: now,
          };
          const work = await researchRepository.resolveOrCreateWork({
            metadata: { title: paper.title, normalizedTitle: paper.normalizedTitle, abstract: paper.abstract, authors: paper.authors, doi: paper.doi, normalizedDoi: paper.normalizedDoi, publicationYear: paper.year, venue: paper.journal },
            identifier: { doi: paper.normalizedDoi },
            source: { provider: paper.source, externalId: candData.originPaperId, originalMetadata: candData },
            projectId,
            internalIdentity: `${projectId}:${paper.id}`,
          });
          paper.workId = work.workId;
          const storageLocation = await researchRepository.getStorageLocation(work.workId);
          paper.metadataFile = await uploadPaperMetadata(projectId, paperAssetBaseName(projectId, candData.title), paperBibliography(paper), paper.workId, storageLocation);
          await researchRepository.registerArtifact({ workId: paper.workId, kind: 'METADATA_SNAPSHOT', artifactId: paper.metadataFile.artifactId, publicId: paper.metadataFile.publicId, contentType: 'text/markdown', checksum: paper.metadataFile.checksum, sizeBytes: paper.metadataFile.sizeBytes, deliveryType: paper.metadataFile.deliveryType, projectId });
          uploadedMetadata.push(paper.metadataFile);
          batch.set(newPaperRef, { ...paperRecord(paper), originPaperId: candData.originPaperId });
        }
      }

      await batch.commit();
      await Promise.all(promotedPaperIds.map((paperId) => enqueuePaperAiAnalysis(projectId, paperId).catch((error) => {
        logger.warn({ err: error, projectId, paperId }, 'Could not queue paper AI analysis after candidate promotion');
      })));
    } catch (error) {
      throw error;
    }

    return {
      success: true,
      isSuccess: true,
      message: 'Candidate papers selected and promoted to project repository successfully.',
    };
  }

  async rejectCandidates(input: { candidateIds: string[] }, user: AuthenticatedUser) {
    const { candidateIds } = input;
    const userId = user.uid;
    if (!candidateIds || !candidateIds.length) {
      return { success: true, isSuccess: true, message: 'No candidates provided.' };
    }

    const now = new Date().toISOString();
    const batch = db.batch();

    const checkedProjects = new Set<string>();
    for (const candidateId of candidateIds) {
      const topRef = db.collection('candidate_papers').doc(candidateId);
      const topDoc = await topRef.get();
      if (!topDoc.exists) {
        throw new NotFoundError(`Candidate ${candidateId} not found`, 'CANDIDATE_NOT_FOUND');
      }
      {
        const candData = topDoc.data() as CandidatePaperDto & { projectId?: string };
        if (candData.projectId && !checkedProjects.has(candData.projectId)) {
          await requireContributor(candData.projectId, user);
          checkedProjects.add(candData.projectId);
        }
        batch.set(
          topRef,
          {
            status: CandidateStatus.Rejected,
            statusText: 'Rejected',
            rejectedBy: userId,
            rejectedAt: now,
            updatedAt: now,
          },
          { merge: true },
        );

        if (candData.projectId && candData.originPaperId) {
          const subRef = papersForProject(db
            .collection('projects')
            .doc(candData.projectId))
            .doc(candData.originPaperId)
            .collection('candidates')
            .doc(candidateId);
          batch.set(
            subRef,
            {
              status: CandidateStatus.Rejected,
              statusText: 'Rejected',
              rejectedBy: userId,
              rejectedAt: now,
              updatedAt: now,
            },
            { merge: true },
          );
        }
      }
    }

    await batch.commit();

    return {
      success: true,
      isSuccess: true,
      message: 'Candidate papers rejected successfully.',
    };
  }

  async getCandidatesByReviewProcess(
    processId: string,
    options: {
      pageNumber?: number;
      pageSize?: number;
      searchTerm?: string;
      status?: number;
      year?: string;
    },
    user: AuthenticatedUser,
  ) {
    const projectId = processId.replace(/^(?:rp_|sp_)/, '');
    await requireMember(projectId, user);
    const topSnapshot = await db
      .collection('candidate_papers')
      .where('projectId', '==', projectId)
      .get();

    let candidates = topSnapshot.docs.map((doc) => doc.data() as CandidatePaperDto);

    if (options.searchTerm) {
      const search = options.searchTerm.trim().toLowerCase();
      candidates = candidates.filter((c) => {
        const title = (c.title || '').toLowerCase();
        const authors = (c.authors || '').toLowerCase();
        const doi = (c.doi || '').toLowerCase();
        return title.includes(search) || authors.includes(search) || doi.includes(search);
      });
    }

    if (options.status !== undefined && options.status !== null) {
      const s = Number(options.status);
      candidates = candidates.filter((c) => Number(c.status) === s);
    }

    if (options.year) {
      const y = String(options.year).trim();
      candidates = candidates.filter((c) => String(c.publicationYear || '') === y);
    }

    const pageNumber = Math.max(Number(options.pageNumber) || 1, 1);
    const pageSize = Math.min(Math.max(Number(options.pageSize) || 10, 1), 100);
    const totalCount = candidates.length;
    const totalPages = Math.ceil(totalCount / pageSize) || 0;
    const startIndex = (pageNumber - 1) * pageSize;
    const items = candidates.slice(startIndex, startIndex + pageSize);

    return {
      items,
      pageNumber,
      pageSize,
      totalCount,
      totalPages,
    };
  }
}
