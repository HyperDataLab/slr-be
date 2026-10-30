import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { db } from '../../config/firebase.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { resolveProjectId } from '../../middleware/project-resolver.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { stripPhaseProcessPrefix } from '../../shared/utils/process-id.js';
import { hydratePapers } from '../papers/paper-assets.js';
import { isPaperPoolVisible, PapersService } from '../papers/papers.service.js';
import type { Paper } from '../papers/papers.types.js';
import { ReviewProcessesService } from '../review-processes/review-processes.service.js';
import { z } from 'zod';
import { validate } from '../../middleware/validation.middleware.js';

import { papersForProject } from '../papers/paper-collection.js';
export { stripPhaseProcessPrefix };

const IN_PROGRESS = { status: 1, statusText: 'InProgress' } as const;
const COMPLETED = { status: 2, statusText: 'Completed' } as const;

const success = <T>(data: T, message = '') => ({
  isSuccess: true,
  success: true,
  data,
  message,
  errors: null,
});

const router = Router();
router.use('/identification-processes', requireAuth);
const papersService = new PapersService();

// The current frontend still uses process-centric endpoints while the backend canonical modules
// are project-scoped. Keep these lifecycle contracts available until the frontend migrates.
// The project owner runs the phase, as in every other phase.
const owner = [
  resolveProjectId((req) => stripPhaseProcessPrefix(req.params.processId)),
  requireProjectRole('OWNER'),
];

const identificationReader = [
  resolveProjectId((req) => stripPhaseProcessPrefix(req.params.processId)),
  requireProjectRole('MEMBER'),
];

const hasIdentificationWork = async (projectId: string): Promise<boolean> => {
  const projectRef = db.collection('projects').doc(projectId);
  const [searchesSnapshot, papersSnapshot] = await Promise.all([
    projectRef.collection('searchExecutions').limit(1).get(),
    papersForProject(projectRef).limit(1).get(),
  ]);
  return !searchesSnapshot.empty || !papersSnapshot.empty;
};

const getIdentificationProcess = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectSnapshot = await db.collection('projects').doc(req.params.projectId).get();
    const project = projectSnapshot.data() || {};
    const identification = (project.identification || {}) as Record<string, unknown>;
    const hasWork = await hasIdentificationWork(req.params.projectId);
    let status = typeof identification.status === 'number' ? identification.status : 0;
    let statusText = String(identification.statusText || (
      status === 2 ? 'Completed' : status === 1 ? 'InProgress' : 'NotStarted'
    ));
    if (!hasWork && statusText === 'Completed') {
      status = identification.startedAt ? 1 : 0;
      statusText = identification.startedAt ? 'InProgress' : 'NotStarted';
    }
    const createdAt = identification.createdAt || project.createdAt || new Date().toISOString();

    res.status(200).json(success({
      ...identification,
      id: req.params.processId,
      reviewProcessId: identification.reviewProcessId || `rp_${req.params.projectId}`,
      notes: identification.notes ?? null,
      startedAt: identification.startedAt ?? null,
      completedAt: statusText === 'Completed' ? identification.completedAt ?? null : null,
      status,
      statusText,
      createdAt,
      modifiedAt: identification.updatedAt || project.updatedAt || createdAt,
    }, 'Identification process retrieved successfully.'));
  } catch (error) {
    next(error);
  }
};

const listSearchExecutions = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectRef = db.collection('projects').doc(req.params.projectId);
    const [executionsSnapshot, sourcesSnapshot, batchesSnapshot] = await Promise.all([
      projectRef.collection('searchExecutions').get(),
      projectRef.collection('searchSources').get(),
      projectRef.collection('importBatches').get(),
    ]);

    const sourceNames = new Map<string, string>(sourcesSnapshot.docs.map((doc): [string, string] => {
      const source = doc.data();
      return [doc.id, String(source.name || source.sourceName || source.source || doc.id)];
    }));
    const batchCounts = new Map<string, number>();
    const batchResultCounts = new Map<string, number>();
    for (const batchDoc of batchesSnapshot.docs) {
      const batch = batchDoc.data();
      const executionId = typeof batch.searchExecutionId === 'string' ? batch.searchExecutionId : undefined;
      if (!executionId) continue;
      batchCounts.set(executionId, (batchCounts.get(executionId) || 0) + 1);
      batchResultCounts.set(
        executionId,
        (batchResultCounts.get(executionId) || 0) + Number(batch.totalRecords ?? batch.count ?? 0),
      );
    }

    const data = executionsSnapshot.docs
      .map((doc) => {
        const execution = doc.data();
        const sourceId = String(execution.searchSourceId || execution.sourceId || '');
        const storedSource = execution.searchSource;
        const sourceName = typeof storedSource === 'string' && storedSource
          ? storedSource
          : sourceNames.get(sourceId) || sourceId;
        const type = execution.type === 1 || execution.type === 'ManualImport' ? 1 : 0;
        const importBatchCount = batchCounts.get(doc.id) || Number(execution.importBatchCount || 0);

        return {
          ...execution,
          id: doc.id,
          identificationProcessId: execution.identificationProcessId || req.params.processId,
          searchSource: sourceName,
          searchQuery: String(execution.searchQuery || execution.query || ''),
          executedAt: execution.executedAt || execution.createdAt || null,
          resultCount: batchResultCounts.get(doc.id)
            ?? Number(execution.resultCount ?? execution.resultsCount ?? 0),
          importBatchCount,
          type,
          typeText: type === 1 ? 'ManualImport' : 'DatabaseSearch',
          notes: execution.notes ?? null,
          createdAt: execution.createdAt || execution.executedAt || null,
          modifiedAt: execution.modifiedAt || execution.updatedAt || execution.createdAt || execution.executedAt || null,
        };
      })
      .sort((left, right) => String(right.executedAt || '').localeCompare(String(left.executedAt || '')));

    res.status(200).json(success(data, 'Search executions retrieved successfully.'));
  } catch (error) {
    next(error);
  }
};

const createSearchExecutionSchema = z.object({
  params: z.object({ processId: z.string().trim().min(1) }),
  body: z.object({
    identificationProcessId: z.string().trim().min(1),
    searchSourceId: z.string().trim().min(1).max(200),
    searchQuery: z.string().trim().max(50_000).optional().default(''),
    type: z.union([z.literal(0), z.literal(1)]).optional().default(0),
    notes: z.string().trim().max(5_000).nullable().optional(),
  }),
});

const createSearchExecution = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { identificationProcessId, searchSourceId, searchQuery, type, notes } = req.body as {
      identificationProcessId: string;
      searchSourceId: string;
      searchQuery: string;
      type: 0 | 1;
      notes?: string | null;
    };
    if (identificationProcessId !== req.params.processId) {
      throw new BadRequestError(
        'identificationProcessId must match the process id in the route',
        'VALIDATION_ERROR',
      );
    }
    // Authorization resolves the canonical project ID before this handler. Use that
    // context rather than a transient route-param mutation when constructing Firestore refs.
    const projectId = (req as AuthenticatedRequest).projectContext?.projectId;
    if (!projectId) {
      throw new BadRequestError('Project context is missing for this identification process', 'PROJECT_CONTEXT_MISSING');
    }
    const now = new Date().toISOString();
    const executionRef = db.collection('projects').doc(projectId)
      .collection('searchExecutions').doc();

    const execution = {
      id: executionRef.id,
      projectId,
      identificationProcessId,
      searchSourceId,
      // The current form accepts a source name while protocol source IDs are not used.
      // Persist it as the display value too, so list responses do not show an opaque ID.
      searchSource: searchSourceId,
      searchQuery,
      executedAt: now,
      resultCount: 0,
      importBatchCount: 0,
      type,
      typeText: type === 1 ? 'ManualImport' : 'DatabaseSearch',
      notes: notes?.trim() || null,
      createdBy: (req as AuthenticatedRequest).user?.uid || null,
      createdAt: now,
      modifiedAt: now,
    };

    await executionRef.create(execution);
    res.status(201).json(success(execution, 'Search execution created successfully.'));
  } catch (error) {
    next(error);
  }
};

const deleteSearchExecution = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectRef = db.collection('projects').doc(req.params.projectId);
    const executionRef = projectRef.collection('searchExecutions').doc(req.params.executionId);
    const executionSnapshot = await executionRef.get();
    if (!executionSnapshot.exists) {
      throw new NotFoundError('Search strategy not found', 'SEARCH_EXECUTION_NOT_FOUND');
    }

    const batchesSnapshot = await projectRef.collection('importBatches')
      .where('searchExecutionId', '==', executionSnapshot.id)
      .get();
    const paperIdsToDelete = new Set<string>();

    for (const batchSnapshot of batchesSnapshot.docs) {
      const importedPapers = await papersForProject(projectRef)
        .where('importBatchId', '==', batchSnapshot.id)
        .get();
      for (const paperSnapshot of importedPapers.docs) {
        paperIdsToDelete.add(paperSnapshot.id);
      }
    }

    for (const paperId of paperIdsToDelete) {
      const paperRef = papersForProject(projectRef).doc(paperId);
      await papersService.deletePaper(req.params.projectId, paperId);
      await db.recursiveDelete(paperRef);
    }

    for (let index = 0; index < batchesSnapshot.docs.length; index += 450) {
      const deletionBatch = db.batch();
      batchesSnapshot.docs.slice(index, index + 450).forEach((batchSnapshot) => {
        deletionBatch.delete(batchSnapshot.ref);
      });
      await deletionBatch.commit();
    }

    await executionRef.delete();
    res.status(200).json(success(null, 'Search strategy and related imported data deleted successfully.'));
  } catch (error) {
    next(error);
  }
};

const listImportBatches = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const snapshot = await db.collection('projects').doc(req.params.projectId)
      .collection('importBatches').get();

    const data = snapshot.docs
      .map((doc) => {
        const batch = doc.data();
        const createdAt = batch.createdAt || batch.importedAt || null;
        const importedAt = batch.importedAt || createdAt;

        return {
          ...batch,
          id: doc.id,
          fileName: batch.fileName ?? null,
          fileType: batch.fileType ?? (batch.source === 'PDF' ? 'PDF' : null),
          source: batch.searchSource || batch.source || null,
          totalRecords: Number(batch.totalRecords ?? batch.count ?? 0),
          importedBy: batch.importedBy ?? null,
          importedAt,
          searchExecutionId: batch.searchExecutionId ?? null,
          createdAt,
          modifiedAt: batch.modifiedAt || batch.updatedAt || createdAt,
        };
      })
      .sort((left, right) => String(right.importedAt || '').localeCompare(String(left.importedAt || '')));

    res.status(200).json(success(data, 'Import batches retrieved successfully.'));
  } catch (error) {
    next(error);
  }
};

const getIdentificationStatistics = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectRef = db.collection('projects').doc(req.params.projectId);
    const [batchesSnapshot, papersSnapshot, assignmentsSnapshot] = await Promise.all([
      projectRef.collection('importBatches').get(),
      papersForProject(projectRef).get(),
      projectRef.collection('reviewProcessPapers').get(),
    ]);

    const assignedPaperIds = new Set(assignmentsSnapshot.docs.map((doc) => {
      const assignment = doc.data();
      return String(assignment.paperId || doc.id);
    }));
    const papers = papersSnapshot.docs.map((doc) => ({
      ...doc.data(),
      id: doc.id,
    }) as Paper);
    const uniquePapers = papers.filter((paper) =>
      isPaperPoolVisible(paper) && paper.status !== 'IMPORTED',
    );
    const pendingPapers = uniquePapers.filter((paper) => !assignedPaperIds.has(paper.id));

    const totalRecordsImported = batchesSnapshot.docs.reduce((total, doc) => {
      const batch = doc.data();
      const count = Number(batch.totalRecords ?? batch.count ?? 0);
      return total + (Number.isFinite(count) ? Math.max(0, count) : 0);
    }, 0);
    const duplicatesFromImports = batchesSnapshot.docs.reduce((total, doc) => {
      const count = Number(doc.data().duplicateRecords ?? 0);
      return total + (Number.isFinite(count) ? Math.max(0, count) : 0);
    }, 0);
    const duplicatesFromDeduplication = papers.filter((paper) =>
      paper.status === 'DUPLICATE' || paper.isDuplicate === true,
    ).length;

    res.status(200).json(success({
      totalRecordsImported,
      duplicateRecords: duplicatesFromImports + duplicatesFromDeduplication,
      uniqueRecords: uniquePapers.length,
      importBatchCount: batchesSnapshot.size,
      pendingSelectionCount: pendingPapers.length,
    }, 'Identification statistics retrieved successfully.'));
  } catch (error) {
    next(error);
  }
};

const listImportBatchPapers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectRef = db.collection('projects').doc(req.params.projectId);
    const batchRef = projectRef.collection('importBatches').doc(req.params.batchId);
    const [batchSnapshot, papersSnapshot] = await Promise.all([
      batchRef.get(),
      papersForProject(projectRef).where('importBatchId', '==', req.params.batchId).get(),
    ]);
    const rawPaperIds: unknown = batchSnapshot.data()?.paperIds;
    const paperIds = Array.isArray(rawPaperIds)
      ? Array.from(new Set(rawPaperIds.filter((id): id is string => typeof id === 'string')))
      : [];
    const linkedPaperSnapshots = [];
    for (let index = 0; index < paperIds.length; index += 25) {
      linkedPaperSnapshots.push(...await Promise.all(
        paperIds.slice(index, index + 25)
          .map((paperId) => papersForProject(projectRef).doc(paperId).get()),
      ));
    }
    const paperRecords = new Map<string, Paper>();
    for (const doc of [...papersSnapshot.docs, ...linkedPaperSnapshots]) {
      if (doc.exists) paperRecords.set(doc.id, { ...doc.data(), id: doc.id } as Paper);
    }
    const hydratedPapers = await hydratePapers(
      Array.from(paperRecords.values()),
    );
    const data = hydratedPapers.map((paper) => ({
      id: paper.id,
      title: paper.title || '',
      authors: (paper.authors || [])
        .map((author) => typeof author === 'string' ? author : author.name)
        .join(', '),
      abstract: paper.abstract || null,
      doi: paper.doi || null,
      publicationYear: paper.year?.toString() || null,
      publicationYearInt: paper.year ?? null,
      journal: paper.journal || null,
      keywords: Array.isArray(paper.keywords) ? paper.keywords.join(', ') : paper.keywords || '',
      source: paper.source || null,
      pdfUrl: paper.pdfUrl || paper.pdf?.url || null,
      fullTextAvailable: Boolean(paper.pdfUrl || paper.pdf?.storagePath),
      createdAt: paper.createdAt || '',
      modifiedAt: paper.updatedAt || paper.createdAt || '',
    }));

    res.status(200).json(success(data, 'Import batch papers retrieved successfully.'));
  } catch (error) {
    next(error);
  }
};

const deleteImportBatch = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectRef = db.collection('projects').doc(req.params.projectId);
    const batchRef = projectRef.collection('importBatches').doc(req.params.batchId);
    const batchSnapshot = await batchRef.get();
    if (!batchSnapshot.exists) {
      throw new NotFoundError('Import batch not found', 'IMPORT_BATCH_NOT_FOUND');
    }

    const importedPapers = await papersForProject(projectRef)
      .where('importBatchId', '==', req.params.batchId)
      .get();
    for (const paperSnapshot of importedPapers.docs) {
      const paperRef = paperSnapshot.ref;
      await papersService.deletePaper(req.params.projectId, paperSnapshot.id);
      await db.recursiveDelete(paperRef);
    }

    await batchRef.delete();
    res.status(200).json(success(null, 'Import batch and its imported papers deleted successfully.'));
  } catch (error) {
    next(error);
  }
};

const listReadyPapers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pageNumber = Math.max(1, Number.parseInt(String(req.query.pageNumber || '1'), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(req.query.pageSize || '20'), 10) || 20));
    const search = String(req.query.search || '').trim().toLocaleLowerCase();
    const year = Number.parseInt(String(req.query.year || ''), 10);
    const searchSourceId = String(req.query.searchSourceId || '').trim();
    const projectRef = db.collection('projects').doc(req.params.projectId);
    const [papersSnapshot, assignmentsSnapshot] = await Promise.all([
      papersForProject(projectRef).get(),
      projectRef.collection('reviewProcessPapers').get(),
    ]);
    const assignedPaperIds = new Set(assignmentsSnapshot.docs.map((doc) => {
      const assignment = doc.data();
      return String(assignment.paperId || doc.id);
    }));

    const papers = papersSnapshot.docs
      .map((doc) => ({ ...doc.data(), id: doc.id } as Paper))
      .filter((paper) => isPaperPoolVisible(paper) && paper.status !== 'IMPORTED' && !assignedPaperIds.has(paper.id));
    const hydratedPapers = await hydratePapers(papers);
    const filtered = hydratedPapers.filter((paper) => {
      if (Number.isInteger(year) && paper.year !== year) return false;
      if (searchSourceId && searchSourceId.toLowerCase() !== 'all' && paper.sourceId !== searchSourceId) return false;
      if (search) {
        const authors = (paper.authors || [])
          .map((author) => typeof author === 'string' ? author : author.name)
          .join(' ');
        const searchable = [paper.title, paper.doi, authors].filter(Boolean).join(' ').toLocaleLowerCase();
        if (!searchable.includes(search)) return false;
      }
      return true;
    }).sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));

    const totalCount = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const start = (pageNumber - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize).map((paper) => ({
      id: paper.id,
      title: paper.title || '',
      authors: (paper.authors || [])
        .map((author) => typeof author === 'string' ? author : author.name)
        .join(', '),
      abstract: paper.abstract || '',
      doi: paper.doi || null,
      publicationYear: paper.year?.toString() || null,
      publicationYearInt: paper.year ?? null,
      journal: paper.journal || null,
      keywords: Array.isArray(paper.keywords) ? paper.keywords.join(', ') : paper.keywords || '',
      source: paper.source || null,
      searchSourceId: paper.sourceId || null,
      importBatchId: paper.importBatchId || null,
      pdfUrl: paper.pdfUrl || paper.pdf?.url || null,
      pdfFileName: paper.pdfFileName || paper.pdf?.fileName || null,
      fullTextAvailable: Boolean(paper.pdfUrl || paper.pdf?.storagePath),
      createdAt: paper.createdAt || null,
      modifiedAt: paper.updatedAt || paper.createdAt || null,
    }));

    res.status(200).json(success({
      items,
      totalCount,
      pageNumber,
      pageSize,
      totalPages,
      hasPreviousPage: pageNumber > 1,
      hasNextPage: pageNumber < totalPages,
      currentPhase: 1,
      currentPhaseText: 'TitleAbstractScreening',
    }, 'Ready papers retrieved successfully.'));
  } catch (error) {
    next(error);
  }
};

const listSnapshotPapers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pageNumber = Math.max(1, Number.parseInt(String(req.query.pageNumber || '1'), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(req.query.pageSize || '20'), 10) || 20));
    const search = String(req.query.search || '').trim().toLocaleLowerCase();
    const year = Number.parseInt(String(req.query.year || ''), 10);
    const searchSourceId = String(req.query.searchSourceId || '').trim();
    const projectRef = db.collection('projects').doc(req.params.projectId);
    const [papersSnapshot, assignmentsSnapshot] = await Promise.all([
      papersForProject(projectRef).get(),
      projectRef.collection('reviewProcessPapers').get(),
    ]);
    const snapshotPaperIds = new Set(assignmentsSnapshot.docs.map((doc) => {
      const assignment = doc.data();
      return String(assignment.paperId || assignment.id || doc.id);
    }));
    const assignedPapers = papersSnapshot.docs
      .filter((doc) => snapshotPaperIds.has(doc.id))
      .map((doc) => ({ ...doc.data(), id: doc.id } as Paper));
    const hydratedPapers = await hydratePapers(assignedPapers);
    const filtered = hydratedPapers.filter((paper) => {
      if (Number.isInteger(year) && paper.year !== year) return false;
      if (searchSourceId && searchSourceId.toLowerCase() !== 'all' && paper.sourceId !== searchSourceId) return false;
      if (search) {
        const authors = (paper.authors || [])
          .map((author) => typeof author === 'string' ? author : author.name)
          .join(' ');
        const searchable = [paper.title, paper.doi, authors].filter(Boolean).join(' ').toLocaleLowerCase();
        if (!searchable.includes(search)) return false;
      }
      return true;
    }).sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));

    const totalCount = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const start = (pageNumber - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize).map((paper) => ({
      id: paper.id,
      title: paper.title || '',
      authors: (paper.authors || [])
        .map((author) => typeof author === 'string' ? author : author.name)
        .join(', '),
      abstract: paper.abstract || '',
      doi: paper.doi || null,
      publicationYear: paper.year?.toString() || null,
      publicationYearInt: paper.year ?? null,
      journal: paper.journal || null,
      keywords: Array.isArray(paper.keywords) ? paper.keywords.join(', ') : paper.keywords || '',
      source: paper.source || null,
      searchSourceId: paper.sourceId || null,
      importBatchId: paper.importBatchId || null,
      pdfUrl: paper.pdfUrl || paper.pdf?.url || null,
      pdfFileName: paper.pdfFileName || paper.pdf?.fileName || null,
      fullTextAvailable: Boolean(paper.pdfUrl || paper.pdf?.storagePath),
      createdAt: paper.createdAt || null,
      modifiedAt: paper.updatedAt || paper.createdAt || null,
    }));

    res.status(200).json(success({
      items,
      totalCount,
      pageNumber,
      pageSize,
      totalPages,
      hasPreviousPage: pageNumber > 1,
      hasNextPage: pageNumber < totalPages,
      currentPhase: 1,
      currentPhaseText: 'TitleAbstractScreening',
    }, 'Snapshot papers retrieved successfully.'));
  } catch (error) {
    next(error);
  }
};

const addPapersToSnapshot = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const paperIds = req.body?.paperIds;
    if (!Array.isArray(paperIds) || paperIds.some((id: unknown) => typeof id !== 'string')) {
      res.status(400).json({
        isSuccess: false,
        success: false,
        data: null,
        message: 'paperIds must be an array of strings.',
        errors: null,
      });
      return;
    }

    const service = new ReviewProcessesService();
    await service.addSelectedPapers(
      `rp_${req.params.projectId}`,
      paperIds,
      req.user!.uid,
      req.user!.roles?.includes('ADMIN') ?? false,
    );
    res.status(200).json(success(null, 'Papers added to snapshot successfully.'));
  } catch (error) {
    next(error);
  }
};

/** Moves the Identification phase to a new state; `stamps` says which dates that sets, given the time of the request. */
const identificationTransition = (
  state: typeof IN_PROGRESS | typeof COMPLETED,
  stamps: (now: string) => Record<string, string | null>,
) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const now = new Date().toISOString();
      await db.collection('projects').doc(req.params.projectId).set({
        identification: { ...state, ...stamps(now), updatedAt: now },
      }, { merge: true });
      res.status(200).json(success({ id: req.params.processId, ...state }));
    } catch (error) {
      next(error);
    }
  };

const completeIdentificationProcess = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!(await hasIdentificationWork(req.params.projectId))) {
      throw new ConflictError(
        'Add a search strategy or import at least one paper before completing the Identification phase',
        'IDENTIFICATION_NOT_CONFIGURED',
      );
    }
    const now = new Date().toISOString();
    await db.collection('projects').doc(req.params.projectId).set({
      identification: { ...COMPLETED, completedAt: now, updatedAt: now },
    }, { merge: true });
    res.status(200).json(success({ id: req.params.processId, ...COMPLETED }));
  } catch (error) {
    next(error);
  }
};

router.post('/identification-processes/:processId/start', owner, identificationTransition(IN_PROGRESS, (now) => ({ startedAt: now })));
router.post('/identification-processes/:processId/complete', owner, completeIdentificationProcess);
router.post('/identification-processes/:processId/reopen', owner, identificationTransition(IN_PROGRESS, () => ({ completedAt: null })));
router.get('/identification-processes/:processId', identificationReader, getIdentificationProcess);
router.get('/identification-processes/:processId/statistics', identificationReader, getIdentificationStatistics);
router.post('/identification-processes/:processId/search-executions', owner, validate(createSearchExecutionSchema), createSearchExecution);
router.delete('/identification-processes/:processId/search-executions/:executionId', owner, deleteSearchExecution);
router.get('/identification-processes/:processId/search-executions', identificationReader, listSearchExecutions);
router.get('/identification-processes/:processId/import-batches', identificationReader, listImportBatches);
router.get('/identification-processes/:processId/import-batches/:batchId/papers', identificationReader, listImportBatchPapers);
router.delete('/identification-processes/:processId/import-batches/:batchId', owner, deleteImportBatch);
router.get('/identification-processes/:processId/ready-papers', identificationReader, listReadyPapers);
router.get('/identification-processes/:processId/snapshot', identificationReader, listSnapshotPapers);
router.post('/identification-processes/:processId/snapshot', identificationReader, addPapersToSnapshot);

export default router;
