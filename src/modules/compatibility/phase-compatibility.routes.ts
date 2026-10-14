import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { db } from '../../config/firebase.js';
import { resolveProjectId } from '../../middleware/project-resolver.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { stripPhaseProcessPrefix } from '../../shared/utils/process-id.js';

export { stripPhaseProcessPrefix };

const IN_PROGRESS = { status: 1, statusText: 'InProgress' } as const;
const COMPLETED = { status: 2, statusText: 'Completed' } as const;

const success = <T>(data: T, message = '') => ({
  isSuccess: true,
  success: true,
  data,
  message,
  errors: null,
});

const router = Router();
router.use('/identification-processes', requireAuth);

// The current frontend still uses process-centric endpoints while the backend canonical modules
// are project-scoped. Keep these lifecycle contracts available until the frontend migrates.
// The project owner runs the phase, as in every other phase.
const owner = [
  resolveProjectId((req) => stripPhaseProcessPrefix(req.params.processId)),
  requireProjectRole('OWNER'),
];

/** Moves the Identification phase to a new state; `stamps` says which dates that sets, given the time of the request. */
const identificationTransition = (
  state: typeof IN_PROGRESS | typeof COMPLETED,
  stamps: (now: string) => Record<string, string | null>,
) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const now = new Date().toISOString();
      await db.collection('projects').doc(req.params.projectId).set({
        identification: { ...state, ...stamps(now), updatedAt: now },
      }, { merge: true });
      res.status(200).json(success({ id: req.params.processId, ...state }));
    } catch (error) {
      next(error);
    }
  };

router.post('/identification-processes/:processId/start', owner, identificationTransition(IN_PROGRESS, (now) => ({ startedAt: now })));
router.post('/identification-processes/:processId/complete', owner, identificationTransition(COMPLETED, (now) => ({ completedAt: now })));
router.post('/identification-processes/:processId/reopen', owner, identificationTransition(IN_PROGRESS, () => ({ completedAt: null })));

export default router;
