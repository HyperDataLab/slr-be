import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';

const router = Router();

const success = <T>(data: T) => ({
  success: true,
  isSuccess: true,
  data,
  message: '',
  errors: null,
});

router.use(requireAuth);

// Citation/reference persistence is not part of the unified BE schema yet.
// Keep the viewer contract stable with valid empty results until those
// relations are stored by the discovery module.
router.get('/top-cited', (_req, res) => res.status(200).json(success([])));
router.get('/:paperId/references', (_req, res) => res.status(200).json(success([])));
router.get('/:paperId/citations', (_req, res) => res.status(200).json(success([])));
router.get('/:paperId/graph', (_req, res) => res.status(200).json(success({ nodes: [], edges: [] })));
router.get('/:paperId/suggestions', (_req, res) => res.status(200).json(success([])));

export default router;
