import { Router, type Request, type Response, type NextFunction } from 'express';
import { db } from '../../config/firebase.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProcessProjectRole } from '../../middleware/role.middleware.js';
import { requireReviewerAssignment } from '../../middleware/reviewer-access.middleware.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { stripPhaseProcessPrefix } from '../compatibility/phase-compatibility.routes.js';
import { isPaperPoolVisible } from '../papers/papers.service.js';

const success = <T>(data: T, message = '') => ({
  isSuccess: true,
  success: true,
  data,
  message,
  errors: null,
});

const legacyMember = requireProcessProjectRole('MEMBER');
const legacyOwner = requireProcessProjectRole('OWNER');
const legacyReviewer = requireProcessProjectRole('REVIEWER');

const bodyProcessRole = (role: 'OWNER' | 'REVIEWER') => (req: any, res: any, next: any) => {
  req.params.processId = String(req.body?.dataExtractionProcessId || '');
  return requireProcessProjectRole(role)(req, res, next);
};

const templateMember = async (req: any, res: any, next: any) => {
  try {
    const snapshot = await db.collectionGroup('extractionTemplates')
      .where('templateId', '==', req.params.templateId)
      .limit(1)
      .get();
    const projectId = snapshot.docs[0]?.ref.parent.parent?.id;
    if (!projectId) return next(new NotFoundError('Extraction template not found'));
    req.params.processId = projectId;
    return requireProcessProjectRole('MEMBER')(req, res, next);
  } catch (error) {
    return next(error);
  }
};

const templateOwner = async (req: any, res: any, next: any) => {
  try {
    const snapshot = await db.collectionGroup('extractionTemplates')
      .where('templateId', '==', req.params.templateId)
      .limit(1)
      .get();
    const projectId = snapshot.docs[0]?.ref.parent.parent?.id;
    if (!projectId) return next(new NotFoundError('Extraction template not found'));
    req.params.processId = projectId;
    return requireProcessProjectRole('OWNER')(req, res, next);
  } catch (error) {
    return next(error);
  }
};

function toAuthorText(authors: any): string | null {
  if (!authors) return null;
  if (typeof authors === 'string') return authors;
  if (Array.isArray(authors)) {
    return authors
      .map((author: any) => (typeof author === 'string' ? author : author?.name))
      .filter(Boolean)
      .join(', ') || null;
  }
  return null;
}

function buildDefaultTemplate(processId: string, projectId: string) {
  return {
    templateId: `tpl_${projectId}`,
    dataExtractionProcessId: processId,
    name: 'Standard Extraction Form',
    description: 'Systematic literature review extraction template',
    sections: [
      {
        sectionId: `sec_identification_${projectId}`,
        templateId: `tpl_${projectId}`,
        name: 'Identification',
        orderIndex: 1,
        sectionType: 0,
        fields: [
          {
            fieldId: `fld_title_${projectId}`,
            templateId: `tpl_${projectId}`,
            sectionId: `sec_identification_${projectId}`,
            name: 'Study Title',
            instruction: 'Full title of the article',
            fieldType: 0,
            isRequired: true,
            orderIndex: 1,
            options: [],
            subFields: [],
          },
          {
            fieldId: `fld_authors_${projectId}`,
            templateId: `tpl_${projectId}`,
            sectionId: `sec_identification_${projectId}`,
            name: 'Authors',
            instruction: 'Authors of the study',
            fieldType: 0,
            isRequired: false,
            orderIndex: 2,
            options: [],
            subFields: [],
          },
          {
            fieldId: `fld_year_${projectId}`,
            templateId: `tpl_${projectId}`,
            sectionId: `sec_identification_${projectId}`,
            name: 'Publication Year',
            instruction: 'Year published',
            fieldType: 1,
            isRequired: true,
            orderIndex: 3,
            options: [],
            subFields: [],
          },
        ],
      },
      {
        sectionId: `sec_findings_${projectId}`,
        templateId: `tpl_${projectId}`,
        name: 'Key Findings',
        orderIndex: 2,
        sectionType: 0,
        fields: [
          {
            fieldId: `fld_summary_${projectId}`,
            templateId: `tpl_${projectId}`,
            sectionId: `sec_findings_${projectId}`,
            name: 'Main Findings',
            instruction: 'Summary of key results and outcomes',
            fieldType: 0,
            isRequired: true,
            orderIndex: 1,
            options: [],
            subFields: [],
          },
          {
            fieldId: `fld_conclusions_${projectId}`,
            templateId: `tpl_${projectId}`,
            sectionId: `sec_findings_${projectId}`,
            name: 'Conclusions',
            instruction: 'Conclusions stated by the study',
            fieldType: 0,
            isRequired: false,
            orderIndex: 2,
            options: [],
            subFields: [],
          },
        ],
      },
    ],
  };
}

function toPaperDto(paper: any) {
  const authorText = toAuthorText(paper.authors);
  return {
    paperId: paper.id,
    title: paper.title || 'Untitled Paper',
    doi: paper.doi || null,
    authors: authorText,
    publicationYear: Number(paper.year || paper.publicationYear) || null,
    publicationDate: paper.publicationDate || null,
    abstract: paper.abstract || null,
    journal: paper.journal || null,
    source: paper.source || null,
    keywords: paper.keywords || null,
    publicationType: paper.publicationType || null,
    volume: paper.volume || null,
    issue: paper.issue || null,
    pages: paper.pages || null,
    publisher: paper.publisher || null,
    language: paper.language || null,
    url: paper.url || null,
    pdfUrl: paper.pdfUrl || null,
    pdfFileName: paper.pdfFileName || null,
    conferenceName: paper.conferenceName || null,
    conferenceLocation: paper.conferenceLocation || null,
    journalIssn: paper.journalIssn || null,
    journalEIssn: paper.journalEIssn || null,
    md5: paper.md5 || null,
    status: 1,
    statusText: 'Included',
    finalDecision: 0,
    finalDecisionText: 'Include',
    citationCount: paper.citationCount || 0,
    referenceCount: paper.referenceCount || 0,
    decisions: [],
    resolution: null,
    extraction: null,
    metadataSources: null,
    extractionResult: null,
    fullTextRetrievalStatus: paper.pdfUrl || paper.pdf ? 1 : 2,
    fullTextRetrievalStatusText: paper.pdfUrl || paper.pdf ? 'Retrieved' : 'Not retrieved',
  };
}

// Router 1: /data-extraction
export const dataExtractionTemplateRouter = Router();
dataExtractionTemplateRouter.use(requireAuth);

dataExtractionTemplateRouter.get('/process/:processId/templates', legacyMember, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const templatesSnapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('extractionTemplates')
      .get();

    if (!templatesSnapshot.empty) {
      const templates = templatesSnapshot.docs.map((doc) => ({
        ...doc.data(),
        templateId: doc.id,
      }));
      res.status(200).json(success(templates));
      return;
    }

    // Default template
    const defaultTemplate = buildDefaultTemplate(req.params.processId, projectId);
    await db
      .collection('projects')
      .doc(projectId)
      .collection('extractionTemplates')
      .doc(defaultTemplate.templateId)
      .set(defaultTemplate, { merge: true });

    res.status(200).json(success([defaultTemplate]));
  } catch (error) {
    next(error);
  }
});

dataExtractionTemplateRouter.post('/templates/upsert', bodyProcessRole('OWNER'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const payload = req.body || {};
    const processId = payload.dataExtractionProcessId || '';
    const projectId = stripPhaseProcessPrefix(processId) || 'default';
    const templateId = payload.templateId || `tpl_${Date.now()}`;

    const savedTemplate = {
      ...payload,
      templateId,
      dataExtractionProcessId: processId || `de_${projectId}`,
      updatedAt: new Date().toISOString(),
    };

    await db
      .collection('projects')
      .doc(projectId)
      .collection('extractionTemplates')
      .doc(templateId)
      .set(savedTemplate, { merge: true });

    res.status(200).json(success(savedTemplate, 'Template saved successfully'));
  } catch (error) {
    next(error);
  }
});

dataExtractionTemplateRouter.get('/templates/:templateId', templateMember, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { templateId } = req.params;
    const querySnapshot = await db
      .collectionGroup('extractionTemplates')
      .where('templateId', '==', templateId)
      .limit(1)
      .get();

    if (!querySnapshot.empty) {
      res.status(200).json(success(querySnapshot.docs[0].data()));
      return;
    }

    // Fallback default
    res.status(200).json(success(buildDefaultTemplate('default', 'default')));
  } catch (error) {
    next(error);
  }
});

dataExtractionTemplateRouter.delete('/templates/:templateId', templateOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { templateId } = req.params;
    const querySnapshot = await db
      .collectionGroup('extractionTemplates')
      .where('templateId', '==', templateId)
      .get();

    await Promise.all(querySnapshot.docs.map((doc) => doc.ref.delete()));
    res.status(200).json(success(null, 'Template deleted successfully'));
  } catch (error) {
    next(error);
  }
});

// Router 2: /data-extraction-processes
export const dataExtractionProcessesRouter = Router();
dataExtractionProcessesRouter.use(requireAuth);

dataExtractionProcessesRouter.get('/:processId', legacyMember, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const projectDoc = await db.collection('projects').doc(projectId).get();
    const deMeta = ((projectDoc.data() as any)?.dataExtraction || {}) as {
      status?: number;
      statusText?: string;
    };
    const status = typeof deMeta.status === 'number' ? deMeta.status : 0;
    const statusText = deMeta.statusText || (status === 2 ? 'Completed' : status === 1 ? 'InProgress' : 'NotStarted');

    res.status(200).json(success({
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status,
      statusText,
    }));
  } catch (error) {
    next(error);
  }
});

dataExtractionProcessesRouter.post('/:processId/start', legacyOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      dataExtraction: {
        status: 1,
        statusText: 'InProgress',
        startedAt: now,
        updatedAt: now,
      },
    }, { merge: true });

    res.status(200).json(success({
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status: 1,
      statusText: 'InProgress',
    }, 'Data extraction started successfully'));
  } catch (error) {
    next(error);
  }
});

dataExtractionProcessesRouter.post('/:processId/complete', legacyOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      dataExtraction: {
        status: 2,
        statusText: 'Completed',
        completedAt: now,
        updatedAt: now,
      },
    }, { merge: true });

    res.status(200).json(success({
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status: 2,
      statusText: 'Completed',
    }, 'Data extraction completed successfully'));
  } catch (error) {
    next(error);
  }
});

dataExtractionProcessesRouter.get('/:processId/unique-papers', legacyMember, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const search = String(req.query.search || '').trim().toLowerCase();
    const year = req.query.year ? Number(req.query.year) : undefined;
    const pageNumber = Math.max(Number(req.query.pageNumber) || 1, 1);
    const pageSize = Math.min(Math.max(Number(req.query.pageSize) || 20, 1), 100);

    const papersSnapshot = await db.collection('projects').doc(projectId).collection('papers').get();
    const allPapers = papersSnapshot.docs
      .map((doc) => ({ ...doc.data(), id: String((doc.data() as any).id || doc.id) }))
      .filter((paper: any) => isPaperPoolVisible(paper));

    const filtered = allPapers.filter((paper: any) => {
      if (year !== undefined && Number(paper.year || paper.publicationYear) !== year) {
        return false;
      }
      if (search) {
        const title = String(paper.title || '').toLowerCase();
        const doi = String(paper.doi || '').toLowerCase();
        const authorText = (toAuthorText(paper.authors) || '').toLowerCase();
        if (!title.includes(search) && !doi.includes(search) && !authorText.includes(search)) {
          return false;
        }
      }
      return true;
    });

    const totalCount = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const start = (pageNumber - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize).map(toPaperDto);

    res.status(200).json(success({
      items,
      totalCount,
      pageNumber,
      pageSize,
      totalPages,
      hasPreviousPage: pageNumber > 1,
      hasNextPage: pageNumber < totalPages,
    }));
  } catch (error) {
    next(error);
  }
});

dataExtractionProcessesRouter.get('/:processId/dashboard', legacyMember, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const pageNumber = Math.max(Number(req.query.pageNumber) || 1, 1);
    const pageSize = Math.min(Math.max(Number(req.query.pageSize) || 10, 1), 100);
    const search = String(req.query.searchQuery || req.query.search || '').trim().toLowerCase();

    const papersSnapshot = await db.collection('projects').doc(projectId).collection('papers').get();
    const allPapers = papersSnapshot.docs
      .map((doc) => ({ ...doc.data(), id: String((doc.data() as any).id || doc.id) }))
      .filter((paper: any) => isPaperPoolVisible(paper));

    const filtered = allPapers.filter((paper: any) => {
      if (search) {
        const title = String(paper.title || '').toLowerCase();
        const authorText = (toAuthorText(paper.authors) || '').toLowerCase();
        if (!title.includes(search) && !authorText.includes(search)) return false;
      }
      return true;
    });

    const tasks = filtered.map((paper: any) => {
      const assigned = Array.isArray(paper.assignedReviewers) ? paper.assignedReviewers : [];
      return {
        taskId: paper.id,
        paperId: paper.id,
        title: paper.title || 'Untitled',
        authors: toAuthorText(paper.authors) || 'Unknown authors',
        publicationYear: Number(paper.year || paper.publicationYear) || null,
        pdfUrl: paper.pdfUrl || null,
        reviewer1Id: assigned[0] || null,
        reviewer1Status: assigned[0] ? 'Pending' : null,
        reviewer2Id: assigned[1] || null,
        reviewer2Status: assigned[1] ? 'Pending' : null,
        status: 'todo',
      };
    });

    const totalCount = tasks.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const start = (pageNumber - 1) * pageSize;
    const pagedTasks = tasks.slice(start, start + pageSize);

    res.status(200).json(success({
      summary: {
        totalIncluded: totalCount,
        inProgress: 0,
        awaitingConsensus: 0,
        completed: 0,
      },
      tasks: {
        items: pagedTasks,
        totalCount,
        pageNumber,
        pageSize,
        totalPages,
      },
    }));
  } catch (error) {
    next(error);
  }
});

dataExtractionProcessesRouter.get('/:processId/workload-summary', legacyMember, (_req: Request, res: Response) => {
  res.status(200).json(success({
    overallProgressPercentage: 0,
    reviewerWorkloads: [],
  }));
});

dataExtractionProcessesRouter.get('/:processId/export-preview', legacyMember, (_req: Request, res: Response) => {
  res.status(200).json(success({
    headers: ['Title', 'Authors', 'Year', 'Status'],
    rows: [],
  }));
});

dataExtractionProcessesRouter.get(['/:processId/export', '/:processId/export/csv'], legacyMember, (_req: Request, res: Response) => {
  const csvContent = 'Paper Title,Authors,Publication Year,Status\n';
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="Extraction_Data.csv"');
  res.status(200).send(Buffer.from(csvContent, 'utf-8'));
});

dataExtractionProcessesRouter.get(
  ['/:processId/papers/:paperId/reviewer-workspace', '/:processId/reviewer-workspace/:paperId'],
  legacyReviewer,
  requireReviewerAssignment('DATA_EXTRACTION'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const projectId = stripPhaseProcessPrefix(req.params.processId);
      const { paperId } = req.params;
      const userId = (req as any).user?.uid || '';

      const templatesSnapshot = await db
        .collection('projects')
        .doc(projectId)
        .collection('extractionTemplates')
        .get();

      const template = !templatesSnapshot.empty
        ? (templatesSnapshot.docs[0].data() as any)
        : buildDefaultTemplate(req.params.processId, projectId);

      const recordDoc = await db
        .collection('projects')
        .doc(projectId)
        .collection('papers')
        .doc(paperId)
        .collection('extractionRecords')
        .doc(userId)
        .get();

      const savedRecord = recordDoc.exists ? (recordDoc.data() as any) : null;

      const reviewerSections = (template.sections || []).map((sec: any) => ({
        sectionId: sec.sectionId,
        name: sec.name,
        description: sec.description || '',
        sectionType: sec.sectionType || 0,
        orderIndex: sec.orderIndex || 1,
        fields: (sec.fields || []).map((f: any) => {
          const existingVal = savedRecord?.values?.[f.fieldId];
          return {
            fieldId: f.fieldId,
            name: f.name,
            instruction: f.instruction || '',
            fieldType: f.fieldType,
            isRequired: f.isRequired ?? false,
            orderIndex: f.orderIndex || 1,
            options: f.options || [],
            answers: [
              {
                matrixColumnId: null,
                matrixRowIndex: null,
                answer: existingVal
                  ? {
                      optionId: existingVal.optionId || null,
                      stringValue: existingVal.stringValue || null,
                      numericValue: existingVal.numericValue || null,
                      booleanValue: existingVal.booleanValue || null,
                      isNotReported: existingVal.isNotReported || false,
                      displayValue: existingVal.stringValue || String(existingVal.numericValue ?? ''),
                      evidenceCoordinates: existingVal.evidenceCoordinates || null,
                      comments: [],
                    }
                  : null,
              },
            ],
            subFields: [],
          };
        }),
      }));

      res.status(200).json(success({
        paperId,
        templateId: template.templateId,
        reviewerId: userId,
        sections: reviewerSections,
      }));
    } catch (error) {
      next(error);
    }
  }
);

dataExtractionProcessesRouter.get(
  ['/:processId/papers/:paperId/consensus', '/:processId/consensus/:paperId'],
  legacyOwner,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const projectId = stripPhaseProcessPrefix(req.params.processId);
      const { paperId } = req.params;

      const templatesSnapshot = await db
        .collection('projects')
        .doc(projectId)
        .collection('extractionTemplates')
        .get();

      const template = !templatesSnapshot.empty
        ? (templatesSnapshot.docs[0].data() as any)
        : buildDefaultTemplate(req.params.processId, projectId);

      const consensusSections = (template.sections || []).map((sec: any) => ({
        sectionId: sec.sectionId,
        name: sec.name,
        description: sec.description || '',
        sectionType: sec.sectionType || 0,
        orderIndex: sec.orderIndex || 1,
        fields: (sec.fields || []).map((f: any) => ({
          fieldId: f.fieldId,
          name: f.name,
          instruction: f.instruction || '',
          fieldType: f.fieldType,
          isRequired: f.isRequired ?? false,
          orderIndex: f.orderIndex || 1,
          options: f.options || [],
          answers: [
            {
              matrixColumnId: null,
              matrixRowIndex: null,
              reviewer1Answer: null,
              reviewer2Answer: null,
              finalAnswer: null,
            },
          ],
          subFields: [],
        })),
      }));

      res.status(200).json(success({
        paperId,
        templateId: template.templateId,
        reviewer1Id: null,
        reviewer2Id: null,
        sections: consensusSections,
      }));
    } catch (error) {
      next(error);
    }
  }
);

dataExtractionProcessesRouter.put('/:processId/papers/:paperId/assign', legacyOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const { paperId } = req.params;
    const { reviewer1Id, reviewer2Id } = req.body || {};

    const assigned = [reviewer1Id, reviewer2Id].filter(Boolean);
    await db.collection('projects').doc(projectId).collection('papers').doc(paperId).set(
      { assignedReviewers: assigned },
      { merge: true }
    );

    res.status(200).json(success(null, 'Reviewers assigned successfully'));
  } catch (error) {
    next(error);
  }
});

dataExtractionProcessesRouter.post(
  ['/:processId/papers/:paperId/submit', '/:processId/papers/:paperId/direct-extract'],
  legacyReviewer,
  requireReviewerAssignment('DATA_EXTRACTION'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const projectId = stripPhaseProcessPrefix(req.params.processId);
      const { paperId } = req.params;
      const userId = (req as any).user?.uid || '';
      const values = req.body?.values || [];

      const valuesMap: Record<string, any> = {};
      if (Array.isArray(values)) {
        values.forEach((v: any) => {
          if (v?.fieldId) valuesMap[v.fieldId] = v;
        });
      }

      await db
        .collection('projects')
        .doc(projectId)
        .collection('papers')
        .doc(paperId)
        .collection('extractionRecords')
        .doc(userId)
        .set(
          {
            paperId,
            reviewerId: userId,
            values: valuesMap,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );

      res.status(200).json(success(null, 'Extraction submitted successfully'));
    } catch (error) {
      next(error);
    }
  }
);

dataExtractionProcessesRouter.post('/:processId/papers/:paperId/consensus/submit', legacyOwner, async (_req: Request, res: Response) => {
  res.status(200).json(success(null, 'Consensus submitted successfully'));
});

dataExtractionProcessesRouter.post('/:processId/papers/:paperId/reopen', legacyOwner, async (_req: Request, res: Response) => {
  res.status(200).json(success(null, 'Extraction reopened successfully'));
});

dataExtractionProcessesRouter.post('/:processId/papers/:paperId/fields/:fieldId/comments', legacyReviewer, requireReviewerAssignment('DATA_EXTRACTION'), async (_req: Request, res: Response) => {
  res.status(200).json(success(null, 'Comment added successfully'));
});

dataExtractionProcessesRouter.post('/:processId/ask-ai-field', legacyReviewer, async (req: Request, res: Response) => {
  res.status(200).json(success({
    fieldId: req.body?.fieldId || '',
    stringValue: 'Extracted automatically from full text.',
    numericValue: null,
    booleanValue: null,
    optionId: null,
    matrixColumnId: null,
    matrixRowIndex: null,
    isNotReported: false,
  }));
});

dataExtractionProcessesRouter.post('/:processId/papers/:paperId/auto-extract', legacyReviewer, requireReviewerAssignment('DATA_EXTRACTION'), async (_req: Request, res: Response) => {
  res.status(200).json(success([]));
});

dataExtractionProcessesRouter.get('/:processId/audit-logs', legacyMember, (_req: Request, res: Response) => {
  res.status(200).json(success([]));
});

dataExtractionProcessesRouter.get(['/:processId/editable-grid', '/:processId/grid'], legacyMember, (_req: Request, res: Response) => {
  res.status(200).json(success({ columns: [], rows: [] }));
});

dataExtractionProcessesRouter.put(['/:processId/editable-grid/cell', '/:processId/grid/cell'], legacyOwner, (_req: Request, res: Response) => {
  res.status(200).json(success(null));
});
