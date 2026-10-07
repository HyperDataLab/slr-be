import { NextFunction, Response, Router } from 'express';
import { db } from '../../config/firebase.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { PaperPoolController } from './paper-pool.controller.js';
import { filterSettingSchema, searchSourceBulkSchema, searchSourceSchema } from './paper-pool.schemas.js';

const controller = new PaperPoolController();
const router = Router({ mergeParams: true });
const topLevelRouter = Router();

const requireBodyProjectRole = (requiredRole: 'LECTURER') => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const projectId = req.body?.projectId || req.body?.[0]?.projectId;
    if (typeof projectId !== 'string' || !projectId.trim()) {
      return next(new BadRequestError('projectId is required', 'PROJECT_ID_REQUIRED'));
    }
    req.params.projectId = projectId;
    return requireProjectRole(requiredRole)(req, res, next);
  };
};

const requireSearchSourceRole = (requiredRole: 'LECTURER') => {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const snapshot = await db
        .collectionGroup('searchSources')
        .where('__name__', '==', req.params.sourceId)
        .limit(1)
        .get();

      const sourceDoc = snapshot.docs[0];
      const projectId = sourceDoc?.ref.parent.parent?.id;
      if (!projectId) {
        return next(new NotFoundError('Search source not found'));
      }

      req.params.projectId = projectId;
      return requireProjectRole(requiredRole)(req, res, next);
    } catch (error) {
      return next(error);
    }
  };
};

router.use(requireAuth);
router.get('/sources', requireProjectRole('MEMBER'), controller.listSources);
router.get('/filter-metadata', requireProjectRole('MEMBER'), controller.getFilterMetadata);
router.get('/filter-settings', requireProjectRole('MEMBER'), controller.listFilterSettings);
router.get('/filter-settings/:filterId', requireProjectRole('MEMBER'), controller.getFilterSetting);
router.post('/filter-settings', requireProjectRole('LECTURER'), validate(filterSettingSchema), controller.createFilterSetting);
router.put('/filter-settings/:filterId', requireProjectRole('LECTURER'), validate(filterSettingSchema), controller.updateFilterSetting);
router.delete('/filter-settings/:filterId', requireProjectRole('LECTURER'), controller.deleteFilterSetting);

topLevelRouter.use(['/master-sources', '/search-sources'], requireAuth);
topLevelRouter.get('/master-sources/available', controller.listAvailableMasterSources);
topLevelRouter.post('/search-sources', validate(searchSourceSchema), requireBodyProjectRole('LECTURER'), controller.upsertSource);
topLevelRouter.post('/search-sources/bulk', validate(searchSourceBulkSchema), requireBodyProjectRole('LECTURER'), controller.bulkUpsertSources);
topLevelRouter.put(
  '/search-sources/:sourceId/strategies',
  requireSearchSourceRole('LECTURER'),
  controller.updateStrategies,
);

export { topLevelRouter as paperPoolTopLevelRoutes };
export default router;
