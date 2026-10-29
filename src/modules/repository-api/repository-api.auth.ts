import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../../config/firebase.js';
import { AppError, ForbiddenError, UnauthorizedError } from '../../shared/errors/app-error.js';

export const repositoryScopes = ['repository:read', 'repository:write', 'project:read', 'project:write', 'analysis:read', 'analysis:write', 'artifacts:download'] as const;
export type RepositoryScope = typeof repositoryScopes[number];

export interface RepositoryApiClient {
  clientId: string;
  scopes: RepositoryScope[];
  allowedProjectIds: string[];
}

export type RepositoryApiRequest = Request & { repositoryApiClient?: RepositoryApiClient };

const rateWindows = new Map<string, { count: number; expiresAt: number }>();
const MAX_REQUESTS_PER_MINUTE = 120;

export async function findRepositoryApiClient(apiKey: string): Promise<RepositoryApiClient | null> {
  const apiKeyHash = createHash('sha256').update(apiKey).digest('hex');
  const stored = await db.collection('repositoryApiClients').where('apiKeyHash', '==', apiKeyHash).limit(1).get();
  const document = stored.docs[0];
  if (!document) return null;
  if (document.get('isActive') === false) throw new UnauthorizedError('Invalid repository API key');
  const data = document.data();
  return {
    clientId: String(data.clientId || document.id),
    scopes: Array.isArray(data.scopes) ? data.scopes as RepositoryScope[] : [],
    allowedProjectIds: Array.isArray(data.allowedProjectIds) ? data.allowedProjectIds as string[] : [],
  };
}

export async function requireRepositoryApiKey(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const supplied = req.header('X-API-Key');
    if (!supplied) throw new UnauthorizedError('A valid X-API-Key header is required');
    const client = await findRepositoryApiClient(supplied);
    if (client) {
      (req as RepositoryApiRequest).repositoryApiClient = client;
      return next();
    }
    throw new UnauthorizedError('Invalid repository API key');
  } catch (error) { next(error); }
}

export function requireRepositoryScope(scope: RepositoryScope) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const client = (req as RepositoryApiRequest).repositoryApiClient;
    if (!client) return next(new UnauthorizedError('A valid repository API key is required'));
    if (!client.scopes.includes(scope)) return next(new ForbiddenError(`API key lacks the ${scope} scope`, 'REPOSITORY_SCOPE_DENIED'));
    next();
  };
}

export function repositoryRateLimit(req: Request, res: Response, next: NextFunction): void {
  const clientId = (req as RepositoryApiRequest).repositoryApiClient?.clientId || 'unknown';
  const key = `${clientId}:${req.ip}`;
  const now = Date.now();
  const current = rateWindows.get(key);
  if (!current || current.expiresAt <= now) {
    rateWindows.set(key, { count: 1, expiresAt: now + 60_000 });
    if (rateWindows.size > 10_000) for (const [id, value] of rateWindows) if (value.expiresAt <= now) rateWindows.delete(id);
    return next();
  }
  if (current.count >= MAX_REQUESTS_PER_MINUTE) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil((current.expiresAt - now) / 1000))));
    return next(new AppError('Repository API rate limit exceeded; retry after one minute', 429, 'RATE_LIMITED'));
  }
  current.count += 1;
  next();
}
