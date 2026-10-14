import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { db } from '../../config/firebase.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { assertPhasePrerequisites } from '../../shared/utils/phase-order.js';
import { stripPhaseProcessPrefix } from '../../shared/utils/process-id.js';

export { stripPhaseProcessPrefix };

const success = <T>(data: T, message = '') => ({
  isSuccess: true,
  success: true,
  data,
  message,
  errors: null,
});

const router = Router();
router.use([
  '/identification-processes',
  '/synthesis-execution',
  '/synthesis',
], requireAuth);

// The current frontend still uses process-centric endpoints while the backend canonical modules
// are project-scoped. Keep these lifecycle contracts available until the frontend migrates.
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
    const projectRef = db.collection('projects').doc(projectId);
    const project = await projectRef.get();
    if (!project.exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }
    assertPhasePrerequisites(project.data() ?? {}, 'synthesis');
    const now = new Date().toISOString();
    await projectRef.set({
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
