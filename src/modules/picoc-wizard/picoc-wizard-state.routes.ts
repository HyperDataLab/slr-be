import { Router, type NextFunction, type Response } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PicocWizardStateService } from './picoc-wizard-state.service.js';

const ok = (res: Response, data: unknown) =>
  res.status(200).json({ success: true, isSuccess: true, data, message: '', errors: null });

type Handler = (req: AuthenticatedRequest, res: Response) => Promise<unknown>;
const handle = (handler: Handler) => async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    await handler(req, res);
  } catch (error) {
    next(error);
  }
};

export function createPicocWizardStateRoutes(service: Pick<PicocWizardStateService, 'get' | 'save' | 'listEvents'> = new PicocWizardStateService()) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  // Any project member can read the PICOC draft (wizard resume + downstream phases).
  router.get('/state', requireProjectRole('MEMBER'), handle(async (req, res) => {
    ok(res, await service.get(req.params.projectId, req.projectContext!.role));
  }));

  // Autosave target. Requires the last revision the client saw; a stale revision returns 409.
  router.put('/state', requireProjectRole('OWNER'), handle(async (req, res) => {
    ok(res, await service.save(req.params.projectId, req.user!.uid, req.body));
  }));

  router.get('/state/events', requireProjectRole('OWNER'), handle(async (req, res) => {
    const revisions = Number(req.query.revisions ?? 50);
    ok(res, { events: await service.listEvents(req.params.projectId, Number.isFinite(revisions) ? revisions : 50) });
  }));

  return router;
}

export default createPicocWizardStateRoutes();
