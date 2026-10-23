import { Router, type NextFunction, type Response } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PicocSuggestionService } from './picoc-suggestion.service.js';

export function createPicocSuggestionRoutes(service: Pick<PicocSuggestionService, 'suggest' | 'suggestBatch'> = new PicocSuggestionService()) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.post('/suggestions/batch', requireProjectRole('OWNER'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await service.suggestBatch(req.params.projectId, req.user!.uid, req.body);
      res.status(200).json({ success: true, isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  });

  // Always 200 for a valid request: AI failures return OpenAlex keyword fallbacks with fallbackReason.
  router.post('/suggestions', requireProjectRole('OWNER'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await service.suggest(req.params.projectId, req.user!.uid, req.body);
      res.status(200).json({ success: true, isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export default createPicocSuggestionRoutes();
