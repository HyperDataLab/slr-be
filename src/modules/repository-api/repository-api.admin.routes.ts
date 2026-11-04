import { createHash, randomBytes } from 'node:crypto';
import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { db } from '../../config/firebase.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { invalidateRepositoryApiClientCache, repositoryScopes } from './repository-api.auth.js';

const clients = db.collection('repositoryApiClients');
const clientIdSchema = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/);
const permissionSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  scopes: z.array(z.enum(repositoryScopes)).min(1),
  allowedProjectIds: z.array(z.string().trim().min(1).max(128)).max(500),
}).strict();

const createSchema = permissionSchema.extend({ clientId: clientIdSchema }).strict()
  .refine((value) => new Set(value.scopes).size === value.scopes.length, 'Scopes must be unique')
  .refine((value) => new Set(value.allowedProjectIds).size === value.allowedProjectIds.length, 'Project permissions must be unique')
  .refine((value) => !value.allowedProjectIds.includes('*') || value.allowedProjectIds.length === 1, 'Wildcard access cannot be combined with individual projects');
const updateSchema = permissionSchema.partial().extend({ isActive: z.boolean().optional() }).strict()
  .refine((value) => value.scopes === undefined || new Set(value.scopes).size === value.scopes.length, 'Scopes must be unique')
  .refine((value) => value.allowedProjectIds === undefined || new Set(value.allowedProjectIds).size === value.allowedProjectIds.length, 'Project permissions must be unique')
  .refine((value) => Object.keys(value).length > 0, 'At least one setting is required')
  .refine((value) => !value.allowedProjectIds?.includes('*') || value.allowedProjectIds.length === 1, 'Wildcard access cannot be combined with individual projects');

type AdminClient = {
  clientId: string;
  displayName: string;
  keyPrefix: string;
  scopes: string[];
  allowedProjectIds: string[];
  isActive: boolean;
  createdAt: string | null;
  updatedAt: string | null;
};

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestError(result.error.issues.map((issue) => issue.message).join('; '), 'INVALID_REPOSITORY_API_CLIENT');
  return result.data;
}

function safeClient(clientId: string, data: FirebaseFirestore.DocumentData): AdminClient {
  return {
    clientId,
    displayName: String(data.displayName || clientId),
    keyPrefix: String(data.keyPrefix || ''),
    scopes: Array.isArray(data.scopes) ? data.scopes : [],
    allowedProjectIds: Array.isArray(data.allowedProjectIds) ? data.allowedProjectIds : [],
    isActive: data.isActive !== false,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : null,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
  };
}

function newCredential() {
  const apiKey = randomBytes(32).toString('base64url');
  return { apiKey, apiKeyHash: createHash('sha256').update(apiKey).digest('hex'), keyPrefix: apiKey.slice(0, 8) };
}

function send(res: Response, data: unknown, status = 200) {
  return res.status(status).json({ isSuccess: true, data, errors: null });
}

function handle(handler: (req: AuthenticatedRequest, res: Response) => Promise<unknown>) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    void handler(req, res).catch(next);
  };
}

const router = Router();
router.use(requireAuth, requireGlobalAdmin);

router.get('/', handle(async (_req, res) => {
  const snapshot = await clients.get();
  const saved = snapshot.docs.map((doc) => safeClient(doc.id, doc.data()));
  return send(res, saved.sort((a, b) => a.displayName.localeCompare(b.displayName)));
}));

router.get('/projects', handle(async (_req, res) => {
  const snapshot = await db.collection('projects').get();
  const projects = snapshot.docs
    .filter((doc) => !doc.get('deletedAt'))
    .map((doc) => ({ id: doc.id, name: String(doc.get('name') || doc.get('title') || 'Untitled project'), status: String(doc.get('statusText') || doc.get('status') || '') }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return send(res, projects);
}));

router.post('/', handle(async (req, res) => {
  const input = parse(createSchema, req.body);
  const ref = clients.doc(input.clientId);
  const credential = newCredential();
  const now = new Date().toISOString();
  const record = {
    clientId: input.clientId,
    displayName: input.displayName,
    apiKeyHash: credential.apiKeyHash,
    keyPrefix: credential.keyPrefix,
    scopes: input.scopes,
    allowedProjectIds: input.allowedProjectIds,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    createdBy: req.user!.uid,
    updatedBy: req.user!.uid,
  };
  try { await ref.create(record); }
  catch (error) {
    const firestoreCode = (error as { code?: unknown }).code;
    if (firestoreCode === 6 || firestoreCode === 'already-exists' || String((error as Error)?.message).includes('ALREADY_EXISTS')) {
      throw new ConflictError('A client with this ID already exists', 'REPOSITORY_API_CLIENT_EXISTS');
    }
    throw error;
  }
  await invalidateRepositoryApiClientCache(credential.apiKeyHash);
  return send(res, { client: safeClient(input.clientId, record), apiKey: credential.apiKey }, 201);
}));

router.patch('/:clientId', handle(async (req, res) => {
  const clientId = parse(clientIdSchema, req.params.clientId);
  const input = parse(updateSchema, req.body);
  const ref = clients.doc(clientId);
  const existing = await ref.get();
  if (!existing.exists) throw new NotFoundError('Repository API client not found', 'REPOSITORY_API_CLIENT_NOT_FOUND');
  const previousHash = String(existing.get('apiKeyHash') || '');
  const now = new Date().toISOString();
  await ref.update({ ...input, updatedAt: now, updatedBy: req.user!.uid });
  if (previousHash) await invalidateRepositoryApiClientCache(previousHash);
  return send(res, safeClient(clientId, { ...existing.data(), ...input, updatedAt: now }));
}));

router.post('/:clientId/rotate', handle(async (req, res) => {
  const clientId = parse(clientIdSchema, req.params.clientId);
  const ref = clients.doc(clientId);
  const existing = await ref.get();
  if (!existing.exists) throw new NotFoundError('Repository API client not found', 'REPOSITORY_API_CLIENT_NOT_FOUND');
  const credential = newCredential();
  const previousHash = String(existing.get('apiKeyHash') || '');
  const now = new Date().toISOString();
  await ref.update({ apiKeyHash: credential.apiKeyHash, keyPrefix: credential.keyPrefix, updatedAt: now, updatedBy: req.user!.uid, rotatedAt: now });
  if (previousHash) await invalidateRepositoryApiClientCache(previousHash);
  await invalidateRepositoryApiClientCache(credential.apiKeyHash);
  return send(res, { client: safeClient(clientId, { ...existing.data(), keyPrefix: credential.keyPrefix, updatedAt: now }), apiKey: credential.apiKey });
}));

export default router;
