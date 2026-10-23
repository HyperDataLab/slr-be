import { Router, type NextFunction, type Response } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { BadRequestError, ForbiddenError } from '../../shared/errors/app-error.js';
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

export function createPicocWizardStateRoutes(service: Pick<PicocWizardStateService, 'get' | 'save' | 'listEvents' | 'exportJson' | 'exportMarkdown' | 'importDocument' | 'runSemanticCheck'> = new PicocWizardStateService()) {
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

  // T-15 export. JSON (with decision log) is OWNER-only; Markdown omits private inputs and is member-readable.
  router.get('/state/export', requireProjectRole('MEMBER'), handle(async (req, res) => {
    const format = String(req.query.format ?? 'json');
    if (format === 'md') {
      const markdown = await service.exportMarkdown(req.params.projectId, req.projectContext!.role);
      res.status(200).type('text/markdown; charset=utf-8')
        .set('Content-Disposition', `attachment; filename="picoc-${req.params.projectId}.md"`)
        .send(markdown);
      return;
    }
    if (format !== 'json') throw new BadRequestError('format must be json or md', 'PICOC_WIZARD_INVALID_EXPORT_FORMAT');
    if (req.projectContext!.role !== 'OWNER') throw new ForbiddenError('Only the project OWNER can export PICOC JSON');
    res.status(200)
      .set('Content-Disposition', `attachment; filename="picoc-${req.params.projectId}.json"`)
      .json(await service.exportJson(req.params.projectId));
  }));

  // On-demand AI consistency gates (G3/G5) for the saved revision.
  router.post('/state/semantic-check', requireProjectRole('OWNER'), handle(async (req, res) => {
    ok(res, await service.runSemanticCheck(req.params.projectId, req.body?.expectedRevision));
  }));

  router.post('/state/import', requireProjectRole('OWNER'), handle(async (req, res) => {
    ok(res, await service.importDocument(req.params.projectId, req.user!.uid, req.body));
  }));

  return router;
}

export default createPicocWizardStateRoutes();
