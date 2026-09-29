import { NextFunction, Response, Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { PaperPoolController } from './paper-pool.controller.js';
import { filterSettingSchema, searchSourceBulkSchema, searchSourceSchema } from './paper-pool.schemas.js';

const controller = new PaperPoolController();
const router = Router({ mergeParams: true });
const topLevelRouter = Router();

const requireBodyProjectRole = (requiredRole: 'REVIEWER') => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const projectId = req.body?.projectId || req.body?.[0]?.projectId;
    if (typeof projectId !== 'string' || !projectId.trim()) {
      return next(new BadRequestError('projectId is required', 'PROJECT_ID_REQUIRED'));
    }
    req.params.projectId = projectId;
    return requireProjectRole(requiredRole)(req, res, next);
  };
};

router.use(requireAuth);
router.get('/sources', requireProjectRole('VIEWER'), controller.listSources);
router.get('/filter-metadata', requireProjectRole('VIEWER'), controller.getFilterMetadata);
router.get('/filter-settings', requireProjectRole('VIEWER'), controller.listFilterSettings);
router.get('/filter-settings/:filterId', requireProjectRole('VIEWER'), controller.getFilterSetting);
router.post('/filter-settings', requireProjectRole('REVIEWER'), validate(filterSettingSchema), controller.createFilterSetting);
router.put('/filter-settings/:filterId', requireProjectRole('REVIEWER'), validate(filterSettingSchema), controller.updateFilterSetting);
router.delete('/filter-settings/:filterId', requireProjectRole('REVIEWER'), controller.deleteFilterSetting);

topLevelRouter.use(requireAuth);
topLevelRouter.get('/master-sources/available', controller.listAvailableMasterSources);
topLevelRouter.post('/search-sources', validate(searchSourceSchema), requireBodyProjectRole('REVIEWER'), controller.upsertSource);
topLevelRouter.post('/search-sources/bulk', validate(searchSourceBulkSchema), requireBodyProjectRole('REVIEWER'), controller.bulkUpsertSources);
topLevelRouter.put('/search-sources/:sourceId/strategies', controller.updateStrategies);

export { topLevelRouter as paperPoolTopLevelRoutes };
export default router;
