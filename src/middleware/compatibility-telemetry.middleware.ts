import type { NextFunction, Request, Response } from 'express';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';

const requestCounts = new Map<string, number>();

function projectIdFromRequest(req: Request): string | undefined {
  const candidate = req.params.projectId || req.params.processId || req.params.id;
  if (!candidate) return undefined;
  return String(candidate).replace(/^(?:rp_|sp_|qa_|de_|sy_)/, '');
}

/**
 * Records compatibility usage without request bodies, query values, secrets,
 * paper content, or actor identifiers. The counter is process-local by design;
 * it is a release-window signal, not an audit store.
 */
export function compatibilityTelemetry(req: Request, res: Response, next: NextFunction) {
  const endpoint = `${req.baseUrl}${req.route?.path || req.path}`;
  const countKey = `${req.method} ${endpoint}`;
  const requestCount = (requestCounts.get(countKey) || 0) + 1;
  requestCounts.set(countKey, requestCount);

  res.on('finish', () => {
    const payload = {
      compatibility: true,
      method: req.method,
      endpoint,
      projectId: projectIdFromRequest(req),
      actorRole: (req as Request & { projectContext?: { role?: string } }).projectContext?.role,
      statusCode: res.statusCode,
      requestCount,
    };
    logger.info(payload, 'Compatibility route usage');
    if (requestCount > env.COMPATIBILITY_SUNSET_MAX_REQUESTS) {
      logger.warn({ ...payload, sunsetThreshold: env.COMPATIBILITY_SUNSET_MAX_REQUESTS }, 'Compatibility sunset threshold exceeded');
    }
  });
  next();
}
