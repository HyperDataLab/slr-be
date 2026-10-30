import { db } from '../../config/firebase.js';
import { hydratePapers } from '../papers/paper-assets.js';
import { Paper } from '../papers/papers.types.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';

import { papersForProject } from '../papers/paper-collection.js';
export interface DeduplicationMatch {
  paperId: string;
  matchedWithPaperId: string;
  matchType: 'DOI' | 'TITLE_EXACT' | 'TITLE_YEAR';
  confidence: number;
}

export interface DuplicatePairListOptions {
  search?: string;
  status?: number;
  minConfidence?: number;
  method?: number;
  sortBy?: 'confidenceDesc' | 'confidenceAsc' | 'detectedAtDesc';
  pageNumber?: number;
  pageSize?: number;
}

export interface DuplicatePairPage {
  items: Array<Record<string, unknown>>;
  totalCount: number;
  pageNumber: number;
  pageSize: number;
  totalPages: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
}

export interface DuplicatePairResolution {
  id: string;
  reviewStatus: number;
  resolvedDecision?: number;
  reviewedAt?: string;
  reviewedBy?: string;
}

export class DeduplicationService {
  /**
   * Normalizes a DOI string (e.g., "https://doi.org/10.1016/j.jss.2020.110584" -> "10.1016/j.jss.2020.110584")
   */
  normalizeDoi(doi?: string): string | undefined {
    if (!doi) return undefined;
    return doi
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
      .replace(/^doi:/, '');
  }

  /**
   * Normalizes a paper title for deduplication comparison:
   * lowercased, punctuation stripped, whitespace collapsed.
   */
  normalizeTitle(title: string): string {
    return title
      .toLowerCase()
      .replace(/[\W_]+/g, ' ')
      .trim();
  }

  /**
   * Checks a candidate paper against existing project papers for duplicates.
   */
  findDuplicateInList(
    candidate: { title: string; doi?: string; year?: number },
    existingPapers: Paper[]
  ): { duplicateOfId: string; matchType: 'DOI' | 'TITLE_EXACT' | 'TITLE_YEAR'; confidence: number } | null {
    const candidateNormDoi = this.normalizeDoi(candidate.doi);
    const candidateNormTitle = this.normalizeTitle(candidate.title);

    for (const paper of existingPapers) {
      // 1. Exact DOI match
      const paperNormDoi = this.normalizeDoi(paper.doi || paper.normalizedDoi);
      const paperNormTitle = paper.normalizedTitle || this.normalizeTitle(paper.title);

      if (candidateNormDoi && paperNormDoi && candidateNormDoi === paperNormDoi) {
        return {
          duplicateOfId: paper.id,
          matchType: 'DOI',
          confidence: 1.0,
        };
      }

      // 2. Exact normalized title match
      if (candidateNormTitle && paperNormTitle && candidateNormTitle === paperNormTitle) {
        // If year matches or either has no year, very high confidence
        if (!candidate.year || !paper.year || candidate.year === paper.year) {
          return {
            duplicateOfId: paper.id,
            matchType: 'TITLE_EXACT',
            confidence: 0.95,
          };
        }
      }
    }

    return null;
  }

  private getPairId(originalPaperId: string, duplicatePaperId: string): string {
    return `${originalPaperId}__${duplicatePaperId}`;
  }

  private getPaperAuthors(paper: Paper): string {
    return (paper.authors || [])
      .map((author) => typeof author === 'string' ? author : author.name)
      .join(', ');
  }

  private getMatchMethod(matchType: DeduplicationMatch['matchType']): { method: number; methodText: string } {
    return matchType === 'DOI'
      ? { method: 0, methodText: 'DOI_MATCH' }
      : { method: 1, methodText: 'TITLE_FUZZY' };
  }

  private toPaperDto(paper: Paper): Record<string, unknown> {
    return {
      id: paper.id,
      title: paper.title,
      authors: this.getPaperAuthors(paper),
      abstract: paper.abstract || null,
      doi: paper.doi || null,
      publicationType: null,
      publicationYear: paper.year?.toString() || null,
      publicationYearInt: paper.year || null,
      source: paper.source || null,
      journal: paper.journal || null,
      keywords: null,
      url: paper.pdfUrl || null,
      importedAt: paper.createdAt || null,
    };
  }

  detectDuplicatePairs(papers: Paper[]) {
    const orderedPapers = [...papers].sort((left, right) => {
      const createdAtDelta = Date.parse(left.createdAt || '') - Date.parse(right.createdAt || '');
      return Number.isFinite(createdAtDelta) && createdAtDelta !== 0
        ? createdAtDelta
        : left.id.localeCompare(right.id);
    });

    const uniquePapers: Paper[] = [];
    const pairs: Array<{ originalPaper: Paper; duplicatePaper: Paper; match: DeduplicationMatch; detectedAt: string }> = [];

    for (const candidate of orderedPapers) {
      const match = this.findDuplicateInList(candidate, uniquePapers);
      if (match) {
        const originalPaper = uniquePapers.find((paper) => paper.id === match.duplicateOfId);
        if (originalPaper) {
          pairs.push({
            originalPaper,
            duplicatePaper: candidate,
            match: {
              paperId: candidate.id,
              matchedWithPaperId: originalPaper.id,
              matchType: match.matchType,
              confidence: match.confidence,
            },
            detectedAt: candidate.createdAt || new Date().toISOString(),
          });
        }
      } else if (!candidate.isDuplicate && candidate.status !== 'DUPLICATE') {
        uniquePapers.push(candidate);
      }
    }

    return pairs;
  }

  async listDuplicatePairs(projectId: string, options: DuplicatePairListOptions = {}): Promise<DuplicatePairPage> {
    const projectRef = db.collection('projects').doc(projectId);
    const [papersSnapshot, resolutionsSnapshot] = await Promise.all([
      papersForProject(projectRef).get(),
      projectRef.collection('duplicatePairs').get(),
    ]);

    const resolutions = new Map(resolutionsSnapshot.docs.map((doc) => [doc.id, doc.data()]));
    const records = this.detectDuplicatePairs(await hydratePapers(papersSnapshot.docs.map((doc) => doc.data() as Paper)))
      .map(({ originalPaper, duplicatePaper, match, detectedAt }) => {
        const pairId = this.getPairId(originalPaper.id, duplicatePaper.id);
        const storedResolution = resolutions.get(pairId);
        const inferredResolution = duplicatePaper.status === 'DUPLICATE' && duplicatePaper.duplicateOfPaperId === originalPaper.id
          ? { reviewStatus: 1, resolvedDecision: 1 }
          : { reviewStatus: 0 };
        const resolution = storedResolution || inferredResolution;
        const method = this.getMatchMethod(match.matchType);

        return {
          id: pairId,
          originalPaper: this.toPaperDto(originalPaper),
          duplicatePaper: this.toPaperDto(duplicatePaper),
          method: storedResolution?.method ?? method.method,
          methodText: storedResolution?.methodText ?? method.methodText,
          confidenceScore: storedResolution?.confidenceScore ?? match.confidence,
          deduplicationNotes: storedResolution?.deduplicationNotes,
          resolvedDecision: resolution.resolvedDecision,
          reviewStatus: resolution.reviewStatus,
          reviewStatusText: resolution.reviewStatus === 0 ? 'Pending' : resolution.reviewStatus === 1 ? 'Confirmed' : 'Rejected',
          reviewedBy: storedResolution?.reviewedBy,
          reviewedAt: storedResolution?.reviewedAt,
          detectedAt: storedResolution?.detectedAt || detectedAt,
        };
      })
      .filter((pair) => {
        const search = options.search?.trim().toLowerCase();
        const searchableText = [
          pair.originalPaper.title,
          pair.duplicatePaper.title,
          pair.originalPaper.authors,
          pair.duplicatePaper.authors,
          pair.originalPaper.doi,
          pair.duplicatePaper.doi,
        ].filter(Boolean).join(' ').toLowerCase();

        if (search && !searchableText.includes(search)) return false;
        if (options.status !== undefined && pair.reviewStatus !== options.status) return false;
        if (options.minConfidence !== undefined && Number(pair.confidenceScore) < options.minConfidence) return false;
        if (options.method !== undefined && pair.method !== options.method) return false;
        return true;
      });

    records.sort((left, right) => {
      if (options.sortBy === 'confidenceAsc') return Number(left.confidenceScore) - Number(right.confidenceScore);
      if (options.sortBy === 'detectedAtDesc') return String(right.detectedAt).localeCompare(String(left.detectedAt));
      return Number(right.confidenceScore) - Number(left.confidenceScore);
    });

    const pageNumber = Math.max(options.pageNumber || 1, 1);
    const pageSize = Math.min(Math.max(options.pageSize || 100, 1), 100);
    const totalCount = records.length;
    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / pageSize);
    const start = (pageNumber - 1) * pageSize;

    return {
      items: records.slice(start, start + pageSize),
      totalCount,
      pageNumber,
      pageSize,
      totalPages,
      hasPreviousPage: pageNumber > 1 && totalCount > 0,
      hasNextPage: pageNumber < totalPages,
    };
  }

  async resolveDuplicatePair(
    projectId: string,
    pairId: string,
    decision: number,
    notes: string | null | undefined,
    reviewedBy: string,
  ): Promise<DuplicatePairResolution> {
    const projectRef = db.collection('projects').doc(projectId);
    const papersRef = papersForProject(projectRef);
    const papersSnapshot = await papersRef.get();
    const pair = this.detectDuplicatePairs(await hydratePapers(papersSnapshot.docs.map((doc) => doc.data() as Paper)))
      .find(({ originalPaper, duplicatePaper }) => this.getPairId(originalPaper.id, duplicatePaper.id) === pairId);

    if (!pair) throw new NotFoundError('Duplicate pair not found');
    if (decision !== 0 && decision !== 1) {
      throw new BadRequestError('Unsupported duplicate resolution decision', 'INVALID_DUPLICATE_DECISION');
    }

    const now = new Date().toISOString();
    const batch = db.batch();
    const originalRef = papersRef.doc(pair.originalPaper.id);
    const duplicateRef = papersRef.doc(pair.duplicatePaper.id);

    batch.update(originalRef, {
      status: 'SCREENING_TITLE_ABSTRACT',
      isDuplicate: false,
      updatedAt: now,
    });

    if (decision === 1) {
      batch.update(duplicateRef, {
        status: 'DUPLICATE',
        isDuplicate: true,
        duplicateOfPaperId: pair.originalPaper.id,
        updatedAt: now,
      });
    } else {
      batch.update(duplicateRef, {
        status: 'SCREENING_TITLE_ABSTRACT',
        isDuplicate: false,
        duplicateOfPaperId: null,
        updatedAt: now,
      });
    }

    await batch.commit();

    const pairRef = projectRef.collection('duplicatePairs').doc(pairId);
    const method = this.getMatchMethod(pair.match.matchType);
    await pairRef.set({
      id: pairId,
      projectId,
      originalPaperId: pair.originalPaper.id,
      duplicatePaperId: pair.duplicatePaper.id,
      method: method.method,
      methodText: method.methodText,
      confidenceScore: pair.match.confidence,
      deduplicationNotes: notes || null,
      reviewStatus: decision === 1 ? 1 : 2,
      resolvedDecision: decision,
      reviewedBy,
      reviewedAt: now,
      detectedAt: pair.detectedAt,
      updatedAt: now,
    }, { merge: true });

    return {
      id: pairId,
      reviewStatus: decision === 1 ? 1 : 2,
      resolvedDecision: decision,
      reviewedAt: now,
      reviewedBy,
    };
  }

  /**
   * Runs batch deduplication on all papers currently marked as IMPORTED in a project.
   */
  async runProjectDeduplication(projectId: string): Promise<{ duplicatesFound: number; totalScreenable: number; message?: string }> {
    const projectRef = db.collection('projects').doc(projectId);
    const papersRef = papersForProject(projectRef);
    const snapshot = await papersRef.get();

    if (snapshot.empty) {
      return {
        duplicatesFound: 0,
        totalScreenable: 0,
        message: 'No papers found in project repository',
      };
    }

    const papers = await hydratePapers(snapshot.docs.map((doc) => doc.data() as Paper));

    const nonDuplicates = papers.filter((p) => !p.isDuplicate && p.status !== 'IMPORTED');
    const importedPapers = papers.filter((p) => !p.status || p.status === 'IMPORTED');

    if (importedPapers.length === 0) {
      return {
        duplicatesFound: 0,
        totalScreenable: nonDuplicates.length,
        message: 'No new imported papers to deduplicate',
      };
    }

    let duplicatesCount = 0;
    const currentUniquePool = [...nonDuplicates];
    const now = new Date().toISOString();

    let batch = db.batch();
    let opCount = 0;

    const commitBatchIfNeeded = async (force = false) => {
      if (opCount >= 400 || (force && opCount > 0)) {
        await batch.commit();
        batch = db.batch();
        opCount = 0;
      }
    };

    for (const candidate of importedPapers) {
      const match = this.findDuplicateInList(candidate, currentUniquePool);
      const candidateRef = papersRef.doc(candidate.id);

      if (match) {
        batch.update(candidateRef, {
          status: 'DUPLICATE',
          isDuplicate: true,
          duplicateOfPaperId: match.duplicateOfId,
          updatedAt: now,
        });
        opCount++;

        const pairId = this.getPairId(match.duplicateOfId, candidate.id);
        const pairRef = projectRef.collection('duplicatePairs').doc(pairId);
        const method = this.getMatchMethod(match.matchType);

        batch.set(pairRef, {
          id: pairId,
          projectId,
          originalPaperId: match.duplicateOfId,
          duplicatePaperId: candidate.id,
          method: method.method,
          methodText: method.methodText,
          confidenceScore: match.confidence,
          deduplicationNotes: 'Automatically resolved via batch deduplication',
          reviewStatus: 1,
          resolvedDecision: 1,
          reviewedBy: 'system',
          reviewedAt: now,
          detectedAt: candidate.createdAt || now,
          updatedAt: now,
        }, { merge: true });
        opCount++;

        duplicatesCount++;
      } else {
        // Not a duplicate, advances to TITLE_ABSTRACT screening
        batch.update(candidateRef, {
          status: 'SCREENING_TITLE_ABSTRACT',
          isDuplicate: false,
          updatedAt: now,
        });
        opCount++;
        currentUniquePool.push(candidate);
      }

      await commitBatchIfNeeded();
    }

    await commitBatchIfNeeded(true);

    return {
      duplicatesFound: duplicatesCount,
      totalScreenable: currentUniquePool.length,
    };
  }
}
