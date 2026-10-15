import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { OpenAlexTaxonomyService } from './openalex-taxonomy.service.js';
import { CachedOpenAlexTaxonomyService } from './openalex-taxonomy.cache.js';
import { picocWizardClassifyRequestSchema, taxonomyQuerySchema } from './openalex-taxonomy.schemas.js';

export interface PicocWizardRouteOptions {
  service?: Pick<OpenAlexTaxonomyService, 'browse' | 'classify'>;
  auth?: RequestHandler;
  owner?: RequestHandler;
  member?: RequestHandler;
}

export function createPicocWizardRouter(options: PicocWizardRouteOptions = {}) {
  const router = Router({ mergeParams: true });
  const service = options.service ?? new CachedOpenAlexTaxonomyService(new OpenAlexTaxonomyService());
  const auth = options.auth ?? requireAuth;
  const owner = options.owner ?? requireProjectRole('OWNER');
  const member = options.member ?? requireProjectRole('MEMBER');
  router.use(auth);

  router.get('/taxonomy', owner, async (req, res, next) => {
    const parsed = taxonomyQuerySchema.safeParse(req.query);
    if (!parsed.success) return next(new BadRequestError('Invalid taxonomy query', 'TAXONOMY_INVALID_QUERY'));
    try {
      const data = await service.browse(parsed.data);
      return res.json({ success: true, data, message: '' });
    } catch (error) { return next(error); }
  });

  router.post('/classify', owner, async (req: AuthenticatedRequest, res, next) => {
    const parsed = picocWizardClassifyRequestSchema.safeParse(req.body);
    if (!parsed.success) return next(new BadRequestError('Invalid classification request', 'OPENALEX_INVALID_INPUT'));
    try {
      const data = await service.classify(req.params.projectId, req.user!.uid, parsed.data);
      return res.json({ success: true, data, message: '' });
    } catch (error) { return next(error); }
  });

  // Snapshot/history persistence is intentionally disabled until the organization retention policy is approved.
  // This endpoint returns no inputs, drafts, suggestions, consent evidence, or prior history.
  router.get('/confirmation', member, (_req, res) => res.json({
    success: true,
    data: { state: 'noCurrentConfirmedResult', confirmation: null },
    message: '',
  }));

  return router;
}

export default createPicocWizardRouter();
