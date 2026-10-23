import { Router, type NextFunction, type Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { db } from '../../config/firebase.js';
import { createLogger } from '../../config/logger.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PICOC_COMPONENTS } from './picoc-wizard-state.schemas.js';

const logger = createLogger('PICOC_ANALYTICS');

export const PICOC_ANALYTICS_EVENTS = [
  'wizard_started',
  'field_confirmed',
  'suggestion_viewed',
  'suggestion_selected',
  'custom_concept_added',
  'quality_gate_triggered',
  'picoc_saved',
] as const;

/**
 * T-17: a closed vocabulary with no free-text properties, so research topics, terms, titles or
 * abstracts cannot be sent to analytics even by mistake.
 */
export const picocAnalyticsEventSchema = z.object({
  event: z.enum(PICOC_ANALYTICS_EVENTS),
  properties: z.object({
    component: z.enum(PICOC_COMPONENTS).optional(),
    source: z.enum(['ai', 'openalex', 'storage', 'default', 'user', 'openalex_fallback', 'storage_fallback', 'default_fallback']).optional(),
    count: z.number().int().min(0).max(1000).optional(),
    gateId: z.enum(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7']).optional(),
    gateStatus: z.enum(['passed', 'needs_review', 'blocked', 'not_run']).optional(),
  }).strict().default({}),
}).strict();

export type PicocAnalyticsEvent = z.infer<typeof picocAnalyticsEventSchema>;

export interface PicocAnalyticsSink {
  record(entry: PicocAnalyticsEvent & { projectId: string; at: string }): Promise<void>;
}

/** Events are stored without a user ID; the project ID is kept for per-project funnels. */
export class FirestorePicocAnalyticsSink implements PicocAnalyticsSink {
  constructor(private readonly firestore: Firestore = db) {}

  async record(entry: PicocAnalyticsEvent & { projectId: string; at: string }): Promise<void> {
    await this.firestore.collection('picocWizardAnalytics').add(entry);
  }
}

export function createPicocAnalyticsRoutes(
  sink: PicocAnalyticsSink = new FirestorePicocAnalyticsSink(),
  now: () => Date = () => new Date(),
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.post('/analytics', requireProjectRole('OWNER'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const parsed = picocAnalyticsEventSchema.safeParse(req.body);
    if (!parsed.success) return next(new BadRequestError('Unknown analytics event or property', 'PICOC_WIZARD_INVALID_ANALYTICS_EVENT'));
    try {
      await sink.record({ ...parsed.data, projectId: req.params.projectId, at: now().toISOString() });
    } catch (error) {
      // Analytics must never break the wizard.
      logger.warn({ err: error, event: parsed.data.event }, 'Could not record PICOC analytics event');
    }
    return res.status(202).json({ success: true, isSuccess: true, data: null, message: '', errors: null });
  });

  return router;
}

export default createPicocAnalyticsRoutes();
