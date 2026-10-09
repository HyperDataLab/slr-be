import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';

export const stripPhaseProcessPrefix = (processId: string): string =>
  processId.replace(/^(?:qa_|de_|sy_|rp_|sp_)/, '');

const success = <T>(data: T, message = '') => ({
  isSuccess: true,
  success: true,
  data,
  message,
  errors: null,
});

const emptyPagination = (pageNumber: number, pageSize: number) => ({
  items: [],
  pageNumber,
  pageSize,
  totalCount: 0,
  totalPages: 1,
});

const getPagination = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const router = Router();
router.use([
  '/quality-assessment',
  '/identification-processes',
  '/synthesis-execution',
  '/synthesis',
], requireAuth);

import { db } from '../../config/firebase.js';
import { hydratePaper, hydratePapers } from '../papers/paper-assets.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';

const escapeCsvCell = (value: unknown): string => {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return `"${text.replace(/"/g, '""')}"`;
};

const getAuthorizedProject = async (req: AuthenticatedRequest, projectId: string) => {
  const projectRef = db.collection('projects').doc(projectId);
  const projectDoc = await projectRef.get();
  if (!projectDoc.exists) {
    throw new NotFoundError(`Project with ID ${projectId} not found`);
  }

  const user = req.user!;
  const project = projectDoc.data() || {};
  if (user.roles?.includes('ADMIN') || project.ownerId === user.uid) {
    return { projectRef, project };
  }

  const memberDoc = await projectRef.collection('members').doc(user.uid).get();
  if (!memberDoc.exists) {
    throw new ForbiddenError('You are not a member of this project');
  }

  return { projectRef, project };
};

// The current frontend still uses process-centric endpoints while the backend
// canonical modules are project-scoped. Keep these read & lifecycle contracts available
// until the frontend finishes migrating to the project-scoped API.
router.get('/quality-assessment/:processId', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const projectDoc = await db.collection('projects').doc(projectId).get();
    const qaMeta = ((projectDoc.data() as any)?.qualityAssessment || {}) as {
      status?: number;
      statusText?: string;
    };
    const status = typeof qaMeta.status === 'number' ? qaMeta.status : 0;
    const statusText = qaMeta.statusText || (status === 2 ? 'Completed' : status === 1 ? 'InProgress' : 'NotStarted');

    res.status(200).json(success({
      id: req.params.processId,
      reviewProcessId: `rp_${projectId}`,
      status,
      statusText,
      isHaveCriteria: true,
    }));
  } catch (error) {
    next(error);
  }
});

router.post('/quality-assessment/:processId/start', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      qualityAssessment: {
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
      isHaveCriteria: true,
    }, 'Quality assessment started successfully'));
  } catch (error) {
    next(error);
  }
});

router.post('/quality-assessment/:processId/complete', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      qualityAssessment: {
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
      isHaveCriteria: true,
    }, 'Quality assessment completed successfully'));
  } catch (error) {
    next(error);
  }
});



router.post('/identification-processes/:processId/start', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    await db.collection('projects').doc(projectId).set({
      identification: { status: 1, statusText: 'InProgress' },
    }, { merge: true });
    res.status(200).json(success({ id: req.params.processId, status: 1, statusText: 'InProgress' }));
  } catch (error) {
    next(error);
  }
});

router.post('/identification-processes/:processId/complete', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    await db.collection('projects').doc(projectId).set({
      identification: { status: 2, statusText: 'Completed' },
    }, { merge: true });
    res.status(200).json(success({ id: req.params.processId, status: 2, statusText: 'Completed' }));
  } catch (error) {
    next(error);
  }
});

router.post('/identification-processes/:processId/reopen', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    await db.collection('projects').doc(projectId).set({
      identification: { status: 1, statusText: 'InProgress' },
    }, { merge: true });
    res.status(200).json(success({ id: req.params.processId, status: 1, statusText: 'InProgress' }));
  } catch (error) {
    next(error);
  }
});

router.post('/synthesis-execution/:processId/start', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      synthesis: { status: 1, statusText: 'InProgress', startedAt: now, updatedAt: now },
    }, { merge: true });
    res.status(200).json(success({ id: req.params.processId, status: 'InProgress' }));
  } catch (error) {
    next(error);
  }
});

router.post('/synthesis-execution/:processId/complete', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const now = new Date().toISOString();
    await db.collection('projects').doc(projectId).set({
      synthesis: { status: 2, statusText: 'Completed', completedAt: now, updatedAt: now },
    }, { merge: true });
    res.status(200).json(success(null, 'Synthesis completed successfully'));
  } catch (error) {
    next(error);
  }
});

router.get('/quality-assessment/:processId/leader', async (req: AuthenticatedRequest, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const { projectRef } = await getAuthorizedProject(req, projectId);
    const pageNumber = getPagination(req.query.pageNumber, 1);
    const pageSize = Math.min(getPagination(req.query.pageSize, 20), 100);
    const search = String(req.query.search || '').trim().toLowerCase();

    const [papersSnapshot, assignmentsSnapshot] = await Promise.all([
      projectRef.collection('papers').get(),
      projectRef.collection('reviewProcessPapers').get(),
    ]);
    const processPaperIds = new Set(
      assignmentsSnapshot.docs
        .map((doc) => {
          const assignment = doc.data();
          return String(assignment.paperId || assignment.id || '').trim();
        })
        .filter(Boolean),
    );
    const includedPapers = (await hydratePapers(papersSnapshot.docs
      .map((doc) => ({ ...doc.data(), id: String(doc.data().id || doc.id) }))))
      .filter((paper: any) =>
        processPaperIds.has(paper.id) &&
        String(paper.status || '').trim().toUpperCase() === 'INCLUDED' &&
        paper.isDuplicate !== true,
      )
      .filter((paper: any) => !search || String(paper.title || '').toLowerCase().includes(search));

    const assessmentsByPaper = await Promise.all(includedPapers.map(async (paper: any) => {
      const snapshot = await projectRef
        .collection('papers')
        .doc(paper.id)
        .collection('qualityAssessments')
        .get();
      const decisions = snapshot.docs.map((doc) => {
        const assessment = doc.data();
        const scores = assessment.scores && typeof assessment.scores === 'object'
          ? assessment.scores as Record<string, { score?: number; comment?: string }>
          : {};
        return {
          id: doc.id,
          reviewerId: String(assessment.reviewerId || doc.id),
          reviewerName: String(assessment.reviewerName || assessment.reviewerId || doc.id),
          paperId: paper.id,
          score: Number(assessment.totalScore) || 0,
          decisionItems: Object.entries(scores).map(([criterionId, value]) => ({
            id: null,
            qualityCriterionId: criterionId,
            criterionQuestion: null,
            value: Number(value.score) || 0,
            comment: value.comment || null,
          })),
        };
      });

      const reviewers = decisions.map((decision) => ({
        id: decision.reviewerId,
        username: decision.reviewerName,
        fullname: decision.reviewerName,
      }));
      const resolution = paper.qualityResolution || null;
      const finalDecision = resolution?.finalDecision;
      const isResolved = finalDecision === 0 || finalDecision === 1 || finalDecision === '0' || finalDecision === '1';

      return {
        paper: {
          paperId: paper.id,
          title: String(paper.title || 'Untitled'),
          authors: Array.isArray(paper.authors)
            ? paper.authors.map((author: any) => typeof author === 'string' ? author : author.name).filter(Boolean).join(', ')
            : String(paper.authors || ''),
          abstract: paper.abstract || null,
          doi: paper.doi || null,
          publicationType: null,
          publicationYear: paper.year == null ? null : String(paper.year),
          publicationYearInt: Number(paper.year) || null,
          publicationDate: null,
          volume: null,
          issue: null,
          pages: null,
          publisher: null,
          language: null,
          keywords: null,
          url: paper.url || null,
          conferenceName: null,
          conferenceLocation: null,
          conferenceCountry: null,
          conferenceYear: null,
          journal: paper.journal || null,
          journalIssn: null,
          source: paper.source || null,
          importedAt: String(paper.createdAt || ''),
          importedBy: String(paper.importedBy || ''),
          selectionStatus: 1,
          selectionStatusText: 'Included',
          pdfUrl: paper.pdfUrl || null,
          fullTextAvailable: Boolean(paper.pdfUrl || paper.pdf),
          accessType: 0,
          accessTypeText: 'Unknown',
          createdAt: String(paper.createdAt || ''),
          modifiedAt: String(paper.updatedAt || paper.createdAt || ''),
          reviewers,
          decisions,
          resolution,
          completionPercentage: isResolved ? 100 : decisions.length > 0 ? 50 : 0,
        },
      };
    }));

    const totalPapers = assessmentsByPaper.length;
    const completedPapers = assessmentsByPaper.filter(({ paper }) => paper.completionPercentage === 100).length;
    const inProgressPapers = assessmentsByPaper.filter(({ paper }) => paper.completionPercentage > 0 && paper.completionPercentage < 100).length;
    const notStartedPapers = totalPapers - completedPapers - inProgressPapers;
    const start = (pageNumber - 1) * pageSize;

    res.status(200).json(success({
      papers: {
        items: assessmentsByPaper.slice(start, start + pageSize).map(({ paper }) => paper),
        pageNumber,
        pageSize,
        totalCount: totalPapers,
        totalPages: Math.max(1, Math.ceil(totalPapers / pageSize)),
      },
      reviewerProgresses: [],
      completionPercentage: totalPapers > 0 ? Math.round((completedPapers / totalPapers) * 100) : 0,
      totalPapers,
      completedPapers,
      inProgressPapers,
      notStartedPapers,
    }));
  } catch (error) {
    next(error);
  }
});

router.get('/quality-assessment/:processId/assignments/my', (req, res) => {
  const pageNumber = getPagination(req.query.pageNumber, 1);
  const pageSize = getPagination(req.query.pageSize, 20);

  res.status(200).json(success({
    papers: emptyPagination(pageNumber, pageSize),
    completionPercentage: 0,
    totalPapers: 0,
    completedPapers: 0,
    inProgressPapers: 0,
    notStartedPapers: 0,
  }));
});

router.get('/quality-assessment/:processId/strategies', async (req: AuthenticatedRequest, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const { projectRef } = await getAuthorizedProject(req, projectId);
    const templatesSnapshot = await projectRef.collection('qualityTemplates').get();
    const strategies = templatesSnapshot.docs.map((doc) => {
      const template = doc.data();
      const checklistId = `${doc.id}_checklist`;
      return {
        qaStrategyId: doc.id,
        qualityAssessmentProcessId: req.params.processId,
        description: String(template.name || 'Quality Assessment Criteria'),
        checklists: [{
          checklistId,
          qaStrategyId: doc.id,
          name: String(template.name || 'Criteria'),
          criteria: (Array.isArray(template.criteria) ? template.criteria : []).map((criterion: any) => ({
            criterionId: String(criterion.id || ''),
            checklistId,
            question: String(criterion.question || ''),
          })),
        }],
      };
    });
    res.status(200).json(success(strategies));
  } catch (error) {
    next(error);
  }
});

router.get('/quality-assessment/:processId/export/excel', async (req: AuthenticatedRequest, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const { projectRef } = await getAuthorizedProject(req, projectId);

    const papersSnapshot = await projectRef.collection('papers').get();
    const rows: string[][] = [[
      'Paper ID',
      'Paper Title',
      'Reviewer ID',
      'Total Score',
      'Scores',
      'Created At',
      'Updated At',
    ]];

    for (const paperDoc of papersSnapshot.docs) {
      const paper = await hydratePaper(paperDoc.data());
      const assessments = await paperDoc.ref.collection('qualityAssessments').get();
      for (const assessmentDoc of assessments.docs) {
        const assessment = assessmentDoc.data();
        rows.push([
          String(assessment.paperId || paper.id || paperDoc.id),
          String(paper.title || paper.name || ''),
          String(assessment.reviewerId || assessmentDoc.id),
          String(assessment.totalScore ?? ''),
          JSON.stringify(assessment.scores || {}),
          String(assessment.createdAt || ''),
          String(assessment.updatedAt || ''),
        ]);
      }
    }

    const csv = `\uFEFF${rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="qa_results_${req.params.processId}.csv"`,
    );
    res.status(200).send(csv);
  } catch (error) {
    next(error);
  }
});

router.get('/synthesis/process/:processId/synthesis-strategies', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('synthesisStrategies')
      .get();

    const items = snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        synthesisStrategyId: doc.id,
        synthesisProcessId: req.params.processId,
        synthesisType: data.synthesisType || 'NarrativeThematic',
        description: data.description || '',
        targetResearchQuestionIds: data.targetResearchQuestionIds || [],
        dataGroupingPlan: data.dataGroupingPlan ?? null,
        sensitivityAnalysisPlan: data.sensitivityAnalysisPlan ?? null,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
      };
    });

    res.status(200).json(success(items));
  } catch (error) {
    next(error);
  }
});

router.post('/synthesis/strategies/upsert', async (req, res, next) => {
  try {
    const {
      synthesisStrategyId,
      synthesisProcessId,
      synthesisType,
      description,
      targetResearchQuestionIds = [],
      dataGroupingPlan = null,
      sensitivityAnalysisPlan = null,
    } = req.body;

    if (!synthesisProcessId) {
      return res.status(400).json({
        isSuccess: false,
        success: false,
        message: 'synthesisProcessId is required',
        errors: [{ message: 'synthesisProcessId is required' }],
      });
    }

    const projectId = stripPhaseProcessPrefix(synthesisProcessId);
    const strategiesRef = db
      .collection('projects')
      .doc(projectId)
      .collection('synthesisStrategies');

    const now = new Date().toISOString();
    const strategyDoc = synthesisStrategyId
      ? strategiesRef.doc(synthesisStrategyId)
      : strategiesRef.doc();

    const strategyData = {
      synthesisStrategyId: strategyDoc.id,
      synthesisProcessId,
      synthesisType,
      description,
      targetResearchQuestionIds,
      dataGroupingPlan: dataGroupingPlan || null,
      sensitivityAnalysisPlan: sensitivityAnalysisPlan || null,
      updatedAt: now,
    };

    await strategyDoc.set(
      {
        ...strategyData,
        createdAt: now,
      },
      { merge: true },
    );

    res.status(200).json(
      success(strategyData, 'Synthesis strategy saved successfully'),
    );
  } catch (error) {
    next(error);
  }
});

router.get('/synthesis-execution/:processId/workspace', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const projectDoc = await db.collection('projects').doc(projectId).get();
    const synthesisMeta = ((projectDoc.data() as any)?.synthesis || {}) as {
      status?: number | string;
      statusText?: string;
      startedAt?: string | null;
      completedAt?: string | null;
    };
    const statusText =
      synthesisMeta.statusText ||
      (synthesisMeta.status === 2
        ? 'Completed'
        : synthesisMeta.status === 1
        ? 'InProgress'
        : 'NotStarted');

    const themesSnapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('synthesisThemes')
      .get();
    const themes = themesSnapshot.docs.map((d) => ({ id: d.id, ...d.data() }));

    res.status(200).json(
      success({
        process: {
          id: req.params.processId,
          reviewProcessId: `rp_${projectId}`,
          status: statusText,
          startedAt: synthesisMeta.startedAt || null,
          completedAt: synthesisMeta.completedAt || null,
        },
        totalExtractedPapers: 0,
        themes,
        findings: [],
      }),
    );
  } catch (error) {
    next(error);
  }
});

router.get('/synthesis-execution/:processId/extracted-data', (_req, res) => {
  res.status(200).json(success([]));
});

router.post('/synthesis-execution/:processId/themes', async (req, res, next) => {
  try {
    const projectId = stripPhaseProcessPrefix(req.params.processId);
    const { name, description = null, colorCode = null } = req.body;
    const themeRef = db.collection('projects').doc(projectId).collection('synthesisThemes').doc();
    const now = new Date().toISOString();
    const theme = {
      themeId: themeRef.id,
      id: themeRef.id,
      name,
      title: name,
      description,
      colorCode,
      evidences: [],
      evidence: [],
      createdAt: now,
      updatedAt: now,
    };
    await themeRef.set(theme);
    res.status(200).json(success(theme));
  } catch (error) {
    next(error);
  }
});

router.put('/synthesis-execution/themes/:themeId', async (req, res, next) => {
  try {
    const { themeId } = req.params;
    const { name, description, colorCode } = req.body;
    const projectsSnapshot = await db.collection('projects').get();
    for (const projDoc of projectsSnapshot.docs) {
      const themeDoc = projDoc.ref.collection('synthesisThemes').doc(themeId);
      const snap = await themeDoc.get();
      if (snap.exists) {
        await themeDoc.update({
          ...(name ? { name, title: name } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(colorCode !== undefined ? { colorCode } : {}),
          updatedAt: new Date().toISOString(),
        });
        break;
      }
    }
    res.status(200).json(success(null, 'Theme updated successfully'));
  } catch (error) {
    next(error);
  }
});

router.delete('/synthesis-execution/themes/:themeId', async (req, res, next) => {
  try {
    const { themeId } = req.params;
    const projectsSnapshot = await db.collection('projects').get();
    for (const projDoc of projectsSnapshot.docs) {
      const themeDoc = projDoc.ref.collection('synthesisThemes').doc(themeId);
      const snap = await themeDoc.get();
      if (snap.exists) {
        await themeDoc.delete();
        break;
      }
    }
    res.status(200).json(success(null, 'Theme deleted successfully'));
  } catch (error) {
    next(error);
  }
});

export default router;
