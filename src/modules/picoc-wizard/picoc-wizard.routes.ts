import { Router, type NextFunction, type Response } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { OpenAlexTaxonomyService } from './openalex-taxonomy.service.js';
import { openAlexTaxonomyQuerySchema } from './openalex-taxonomy.schemas.js';
import { PicocFieldClassificationService } from './picoc-field-classification.service.js';
import { toPicocWizardHttpError } from './picoc-wizard.errors.js';

export interface PicocWizardRouteDeps {
  taxonomyService?: Pick<OpenAlexTaxonomyService, 'browse'>;
  classificationService?: Pick<PicocFieldClassificationService, 'classify'>;
}

const ok = (res: Response, data: unknown) =>
  res.status(200).json({ success: true, isSuccess: true, data, message: '', errors: null });

export function createPicocWizardRoutes(deps: PicocWizardRouteDeps = {}) {
  const taxonomyService = deps.taxonomyService ?? new OpenAlexTaxonomyService();
  const classificationService = deps.classificationService ?? new PicocFieldClassificationService();
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  // Browsing is part of the OWNER-operated, unconfirmed field workflow.
  router.get('/taxonomy', requireProjectRole('OWNER'), async (req, res, next) => {
    try {
      const query = openAlexTaxonomyQuerySchema.parse(req.query);
      const data = await taxonomyService.browse(query);
      ok(res, data);
    } catch (error) {
      if (error instanceof Error && 'issues' in error) {
        return next(new BadRequestError('Invalid taxonomy query', 'PICOC_WIZARD_INVALID_TAXONOMY_QUERY'));
      }
      return next(error);
    }
  });

  // This endpoint returns suggestions only. Every request carries fresh consent and records
  // hash-only consent evidence before calling T-03, including when its cache serves the result.
  router.post('/classify', requireProjectRole('OWNER'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await classificationService.classify(req.params.projectId, req.user!.uid, req.body);
      return ok(res, data);
    } catch (error) {
      return next(toPicocWizardHttpError(error));
    }
  });

  return router;
}

export default createPicocWizardRoutes();
