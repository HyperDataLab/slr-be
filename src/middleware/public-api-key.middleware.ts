import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { ForbiddenError, UnauthorizedError } from '../shared/errors/app-error.js';
import { findRepositoryApiClient, type RepositoryApiRequest, type RepositoryScope } from '../modules/repository-api/repository-api.auth.js';

export const requirePublicApiKey = async (req: Request, _res: Response, next: NextFunction) => {
  const configuredKey = process.env.PUBLIC_UPLOAD_API_KEY || env.PUBLIC_UPLOAD_API_KEY;
  const suppliedKey = req.header('X-API-Key');

  if (!suppliedKey) return next(new UnauthorizedError('A valid X-API-Key header is required'));

  try {
    // Prefer scoped Repository clients even if an operator accidentally set the same
    // value as the legacy shared upload key; otherwise that value would bypass scopes.
    const client = await findRepositoryApiClient(suppliedKey);
    if (client) {
      (req as RepositoryApiRequest).repositoryApiClient = client;
      return next();
    }

    if (!configuredKey) return next(new UnauthorizedError('Invalid public API key'));
    const expected = Buffer.from(configuredKey, 'utf8');
    const actual = Buffer.from(suppliedKey, 'utf8');
    const isValid = expected.length === actual.length && timingSafeEqual(expected, actual);
    if (!isValid) return next(new UnauthorizedError('Invalid public API key'));
    return next();
  } catch (error) {
    return next(error);
  }
};

export function requirePublicApiScope(scope: RepositoryScope, projectId?: (req: Request) => string | undefined) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const client = (req as RepositoryApiRequest).repositoryApiClient;
    // The legacy PUBLIC_UPLOAD_API_KEY remains supported for existing integrations.
    if (!client) return next();
    if (!client.scopes.includes(scope)) return next(new ForbiddenError(`API key lacks the ${scope} scope`, 'REPOSITORY_SCOPE_DENIED'));
    const requestedProjectId = projectId?.(req)?.trim();
    if (requestedProjectId && !client.allowedProjectIds.includes('*') && !client.allowedProjectIds.includes(requestedProjectId)) {
      return next(new ForbiddenError('API key is not authorized for this project', 'PROJECT_SCOPE_DENIED'));
    }
    next();
  };
};
