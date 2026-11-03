import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { paperDiscoveryService } from './paper-discovery.service.js';

const router = Router();

const success = <T>(data: T) => ({
  success: true,
  isSuccess: true,
  data,
  message: '',
  errors: null,
});

router.use(requireAuth);

const boundedInteger = (value: unknown, fallback: number, min: number, max: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};

router.get('/top-cited', async (req, res, next) => {
  try {
    const topN = boundedInteger(req.query.topN, 10, 1, 100);
    res.status(200).json(success(await paperDiscoveryService.getTopCited(topN)));
  } catch (error) {
    next(error);
  }
});

router.get('/:paperId/abstract', async (req, res, next) => {
  try {
    const doi = typeof req.query.doi === 'string' ? req.query.doi : undefined;
    res.status(200).json(success(await paperDiscoveryService.getAbstract(req.params.paperId, doi)));
  } catch (error) {
    next(error);
  }
});

router.get('/:paperId/references', async (req, res, next) => {
  try {
    res.status(200).json(success(await paperDiscoveryService.getReferences(req.params.paperId)));
  } catch (error) {
    next(error);
  }
});

router.get('/:paperId/citations', async (req, res, next) => {
  try {
    res.status(200).json(success(await paperDiscoveryService.getCitations(req.params.paperId)));
  } catch (error) {
    next(error);
  }
});

router.get('/:paperId/graph', async (req, res, next) => {
  try {
    const depth = boundedInteger(req.query.depth, 2, 0, 3);
    res.status(200).json(success(await paperDiscoveryService.getGraph(req.params.paperId, depth)));
  } catch (error) {
    next(error);
  }
});

router.get('/:paperId/suggestions', async (req, res, next) => {
  try {
    const limit = boundedInteger(req.query.limit, 5, 1, 50);
    res.status(200).json(success(await paperDiscoveryService.getSuggestions(req.params.paperId, limit)));
  } catch (error) {
    next(error);
  }
});

export default router;
