import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { enqueueProjectPaperAiAnalysis } from './paper-ai-analysis.queue.js';
import { PaperAiAnalysisService } from './paper-ai-analysis.service.js';
import {
  CrossPaperRelationReviewInputSchema,
  PaperAnalysisReviewInputSchema,
  PaperAifEdgeReviewInputSchema,
  PaperEvidenceReviewInputSchema,
} from './paper-ai-analysis.types.js';

export interface PaperAiAnalysisRouteOptions {
  service?: Pick<PaperAiAnalysisService,
    'listProjectPapers' | 'getPaperAnalysis' | 'getCrossPaperAnalysis' | 'generateCrossPaperAnalysis'
    | 'reviewPaperEvidence' | 'reviewPaperAifEdge' | 'reviewPaperAnalysis' | 'reviewCrossPaperRelation'>;
  enqueueProject?: typeof enqueueProjectPaperAiAnalysis;
  auth?: RequestHandler;
  owner?: RequestHandler;
  member?: RequestHandler;
}

const send = (data: unknown) => ({ success: true, isSuccess: true, data, message: '' });

export function createPaperAiAnalysisRouter(options: PaperAiAnalysisRouteOptions = {}) {
  const router = Router({ mergeParams: true });
  const service = options.service ?? new PaperAiAnalysisService();
  const enqueueProject = options.enqueueProject ?? enqueueProjectPaperAiAnalysis;
  const auth = options.auth ?? requireAuth;
  const owner = options.owner ?? requireProjectRole('OWNER');
  const member = options.member ?? requireProjectRole('MEMBER');
  router.use(auth);

  router.get('/papers', member, async (req, res, next) => {
    try { return res.json(send(await service.listProjectPapers(req.params.projectId))); }
    catch (error) { return next(error); }
  });

  router.post('/generate', owner, async (req: AuthenticatedRequest, res, next) => {
    try {
      const queued = await enqueueProject(req.params.projectId, { requestedBy: req.user!.uid, force: req.body?.force === true });
      return res.status(202).json(send(queued));
    } catch (error) { return next(error); }
  });

  router.get('/papers/:paperId', member, async (req, res, next) => {
    try { return res.json(send(await service.getPaperAnalysis(req.params.projectId, req.params.paperId))); }
    catch (error) { return next(error); }
  });

  router.post('/papers/:paperId/evidence-review', member, async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = PaperEvidenceReviewInputSchema.parse(req.body);
      return res.json(send(await service.reviewPaperEvidence(req.params.projectId, req.params.paperId, req.user!.uid, input)));
    } catch (error) { return next(error); }
  });

  router.post('/papers/:paperId/edge-review', member, async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = PaperAifEdgeReviewInputSchema.parse(req.body);
      return res.json(send(await service.reviewPaperAifEdge(req.params.projectId, req.params.paperId, req.user!.uid, input)));
    } catch (error) { return next(error); }
  });

  router.post('/papers/:paperId/review', member, async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = PaperAnalysisReviewInputSchema.parse(req.body);
      return res.json(send(await service.reviewPaperAnalysis(req.params.projectId, req.params.paperId, req.user!.uid, input)));
    } catch (error) { return next(error); }
  });

  router.get('/cross-paper', member, async (req, res, next) => {
    try { return res.json(send(await service.getCrossPaperAnalysis(req.params.projectId))); }
    catch (error) { return next(error); }
  });

  router.post('/cross-paper/generate', owner, async (req, res, next) => {
    try { return res.json(send(await service.generateCrossPaperAnalysis(req.params.projectId))); }
    catch (error) { return next(error); }
  });

  router.post('/cross-paper/relations/:relationId/review', member, async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = CrossPaperRelationReviewInputSchema.parse(req.body);
      return res.json(send(await service.reviewCrossPaperRelation(req.params.projectId, req.params.relationId, req.user!.uid, input)));
    } catch (error) { return next(error); }
  });

  return router;
}

export default createPaperAiAnalysisRouter();
