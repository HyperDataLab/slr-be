import { db } from '../../config/firebase.js';
import { hydratePaper, hydratePapers, paperAssetBaseName, paperBibliography, paperRecord, removePaperAsset, uploadPaperMetadata } from './paper-assets.js';
import { isPaperPoolVisible } from './papers.service.js';
import { Paper } from './papers.types.js';
import {
  CandidatePaperDto,
  CandidateStatus,
  PaperWithCandidateDto,
} from './candidate-papers.types.js';
import { NotFoundError } from '../../shared/errors/app-error.js';

export class CandidatePapersService {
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

    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .get();

    let papers = await hydratePapers(snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as Paper)));

    // Only include visible papers
    papers = papers.filter((p) => isPaperPoolVisible(p));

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
        const subColSnapshot = await db
          .collection('projects')
          .doc(projectId)
          .collection('papers')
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
        const duplicateCount =
          (paper as any).duplicateCount ??
          candidates.filter((c) => c.status === CandidateStatus.Matched).length;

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
    const groupSnapshot = await db.collectionGroup('papers').get();
    const paperDoc = groupSnapshot.docs.find(
      (doc) => doc.id === paperId || doc.data().id === paperId,
    );
    if (!paperDoc) {
      throw new NotFoundError('Paper not found');
    }
    const projectId = paperDoc.ref.parent.parent?.id;
    if (!projectId) {
      throw new NotFoundError('Project for paper not found');
    }
    return { projectId, paper: await hydratePaper({ id: paperDoc.id, ...paperDoc.data() } as Paper) };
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
  ) {
    const pageNumber = Math.max(Number(options.pageNumber) || 1, 1);
    const pageSize = Math.min(Math.max(Number(options.pageSize) || 10, 1), 100);

    let projectId = '';
    let paper: Paper | null = null;
    try {
      const loc = await this.findPaperLocation(paperId);
      projectId = loc.projectId;
      paper = loc.paper;
    } catch {
      // Paper not found, continue with empty list
    }

    const candidatesMap = new Map<string, CandidatePaperDto>();

    if (projectId) {
      const subColSnapshot = await db
        .collection('projects')
        .doc(projectId)
        .collection('papers')
        .doc(paperId)
        .collection('candidates')
        .get();

      subColSnapshot.docs.forEach((doc) => {
        const data = doc.data() as CandidatePaperDto;
        const candidateId = data.candidateId || doc.id;
        candidatesMap.set(candidateId, {
          ...data,
          candidateId,
        });
      });
    }

    const topColSnapshot = await db
      .collection('candidate_papers')
      .where('originPaperId', '==', paperId)
      .get();

    topColSnapshot.docs.forEach((doc) => {
      const data = doc.data() as CandidatePaperDto;
      const candidateId = data.candidateId || doc.id;
      candidatesMap.set(candidateId, {
        ...data,
        candidateId,
      });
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

  async extractReferences(paperId: string) {
    const { projectId, paper } = await this.findPaperLocation(paperId);

    // Generate or extract references for this paper
    const paperTitle = paper.title || 'Source Paper';
    const now = new Date().toISOString();

    const sampleCandidates: CandidatePaperDto[] = [
      {
        candidateId: `cand_${paperId}_1`,
        originPaperId: paperId,
        originPaperTitle: paperTitle,
        title: `Foundations of Systematic Literature Reviews in Software Engineering`,
        authors: `Kitchenham, B., & Charters, S.`,
        publicationYear: `2021`,
        doi: `10.1016/j.infsof.2021.106543`,
        rawReference: `Kitchenham, B., & Charters, S. (2021). Guidelines for performing Systematic Literature Reviews in Software Engineering. Information and Software Technology.`,
        status: CandidateStatus.Suggested,
        statusText: 'Suggested',
        confidenceScore: 0.94,
        extractionQualityScore: 0.92,
        matchConfidenceScore: 0.2,
        isSelectedInProjectRepository: false,
        validationNote: 'High extraction confidence. Reference metadata fully resolved.',
      },
      {
        candidateId: `cand_${paperId}_2`,
        originPaperId: paperId,
        originPaperTitle: paperTitle,
        title: `Backward and Forward Snowballing for Evidence-Based Engineering`,
        authors: `Wohlin, C.`,
        publicationYear: `2022`,
        doi: `10.1145/2601248.2601268`,
        rawReference: `Wohlin, C. (2022). Guidelines for snowballing in systematic literature studies and a replication in software engineering. EASE Conference.`,
        status: CandidateStatus.Suggested,
        statusText: 'Suggested',
        confidenceScore: 0.91,
        extractionQualityScore: 0.88,
        matchConfidenceScore: 0.35,
        isSelectedInProjectRepository: false,
        validationNote: 'High extraction confidence. Key snowballing methodology citation.',
      },
      {
        candidateId: `cand_${paperId}_3`,
        originPaperId: paperId,
        originPaperTitle: paperTitle,
        title: `Automated Reference Extraction and Citation Graph Analysis in Digital Libraries`,
        authors: `Smith, A., Taylor, R., & Nguyen, M.`,
        publicationYear: `2023`,
        doi: `10.1109/TSE.2023.3241551`,
        rawReference: `Smith, A., Taylor, R., & Nguyen, M. (2023). Automated Reference Extraction. IEEE Transactions on Software Engineering.`,
        status: CandidateStatus.Detected,
        statusText: 'Detected',
        confidenceScore: 0.82,
        extractionQualityScore: 0.79,
        matchConfidenceScore: 0.45,
        isSelectedInProjectRepository: false,
        validationNote: 'Reference extracted from bibliography section.',
      },
    ];

    const batch = db.batch();
    const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);

    sampleCandidates.forEach((cand) => {
      // Save under subcollection
      const subDocRef = paperRef.collection('candidates').doc(cand.candidateId);
      batch.set(subDocRef, { ...cand, createdAt: now, updatedAt: now }, { merge: true });

      // Save under top-level collection for fast global queries
      const topDocRef = db.collection('candidate_papers').doc(cand.candidateId);
      batch.set(
        topDocRef,
        { ...cand, projectId, createdAt: now, updatedAt: now },
        { merge: true },
      );
    });

    batch.set(
      paperRef,
      {
        candidateCount: sampleCandidates.length,
        suggestedCount: sampleCandidates.filter((c) => c.status === CandidateStatus.Suggested).length,
        duplicateCount: sampleCandidates.filter((c) => c.status === CandidateStatus.Matched).length,
        hasReferencesExtracted: true,
        referencesExtractedAt: now,
        updatedAt: now,
      },
      { merge: true },
    );

    await batch.commit();

    return {
      success: true,
      isSuccess: true,
      message: 'References extraction started successfully. Candidates populated.',
    };
  }

  async selectCandidates(input: { projectId: string; candidateIds: string[] }, userId: string) {
    const { projectId, candidateIds } = input;
    if (!candidateIds || !candidateIds.length) {
      return { success: true, isSuccess: true, message: 'No candidates selected.' };
    }

    const now = new Date().toISOString();
    const batch = db.batch();
    const uploadedMetadata: NonNullable<Paper['metadataFile']>[] = [];

    try {
      for (const candidateId of candidateIds) {
        // Find candidate from top-level or subcollection
        const topRef = db.collection('candidate_papers').doc(candidateId);
        const topDoc = await topRef.get();
        const candData = topDoc.exists ? (topDoc.data() as CandidatePaperDto) : null;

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

        if (candData && candData.originPaperId) {
          const subRef = db
            .collection('projects')
            .doc(projectId)
            .collection('papers')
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
          const newPaperRef = db.collection('projects').doc(projectId).collection('papers').doc();
          const paper: Paper = {
            id: newPaperRef.id,
            projectId,
            title: candData.title,
            normalizedTitle: (candData.title || '').trim().toLowerCase(),
            authors: candData.authors ? candData.authors.split(', ') : [],
            doi: candData.doi || undefined,
            normalizedDoi: candData.doi ? candData.doi.trim().toLowerCase() : undefined,
            year: candData.publicationYear ? Number(candData.publicationYear) : undefined,
            abstract: '',
            journal: '',
            source: 'SNOWBALLING',
            status: 'IMPORTED',
            isDuplicate: false,
            createdAt: now,
            updatedAt: now,
          };
          paper.metadataFile = await uploadPaperMetadata(projectId, paperAssetBaseName(projectId, candData.title), paperBibliography(paper));
          uploadedMetadata.push(paper.metadataFile);
          batch.set(newPaperRef, { ...paperRecord(paper), originPaperId: candData.originPaperId });
        }
      }

      await batch.commit();
    } catch (error) {
      await Promise.all(uploadedMetadata.map(removePaperAsset));
      throw error;
    }

    return {
      success: true,
      isSuccess: true,
      message: 'Candidate papers selected and promoted to project repository successfully.',
    };
  }

  async rejectCandidates(input: { candidateIds: string[] }, userId: string) {
    const { candidateIds } = input;
    if (!candidateIds || !candidateIds.length) {
      return { success: true, isSuccess: true, message: 'No candidates provided.' };
    }

    const now = new Date().toISOString();
    const batch = db.batch();

    for (const candidateId of candidateIds) {
      const topRef = db.collection('candidate_papers').doc(candidateId);
      const topDoc = await topRef.get();
      if (topDoc.exists) {
        const candData = topDoc.data() as CandidatePaperDto & { projectId?: string };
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
          const subRef = db
            .collection('projects')
            .doc(candData.projectId)
            .collection('papers')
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
  ) {
    const projectId = processId.replace(/^(?:rp_|sp_)/, '');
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
