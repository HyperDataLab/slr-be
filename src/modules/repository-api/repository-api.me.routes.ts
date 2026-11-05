import { createHash, randomBytes } from 'node:crypto';
import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { db } from '../../config/firebase.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { invalidateRepositoryApiClientCache } from './repository-api.auth.js';

const clients = db.collection('repositoryApiClients');
const audit = db.collection('repositoryApiKeyAudit');
const keyLimits = db.collection('repositoryApiKeyLimits');
const MAX_ACTIVE_KEYS = 10;
const MAX_KEY_CREATIONS_PER_HOUR = 10;
const selfServiceScopes = ['repository:read', 'project:read', 'analysis:read', 'artifacts:download'] as const;
const metadataSchema = z.object({
  displayName: z.string().trim().min(1).max(120).optional(),
  scopes: z.array(z.enum(selfServiceScopes)).min(1).max(selfServiceScopes.length).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one setting is required')
  .refine((value) => !value.scopes || new Set(value.scopes).size === value.scopes.length, 'Scopes must be unique');
const createSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  scopes: z.array(z.enum(selfServiceScopes)).min(1).max(selfServiceScopes.length)
    .refine((scopes) => new Set(scopes).size === scopes.length, 'Scopes must be unique')
    .default(['repository:read', 'project:read', 'analysis:read']),
}).strict();

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestError(result.error.issues.map((issue) => issue.message).join('; '), 'INVALID_REPOSITORY_API_KEY');
  return result.data;
}

function safeKey(keyId: string, data: FirebaseFirestore.DocumentData) {
  return {
    keyId,
    displayName: String(data.displayName || keyId),
    keyPrefix: String(data.keyPrefix || ''),
    scopes: Array.isArray(data.scopes) ? data.scopes : [],
    allowedProjectIds: Array.isArray(data.allowedProjectIds) ? data.allowedProjectIds : [],
    isActive: data.isActive !== false,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : null,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
    lastUsedAt: typeof data.lastUsedAt === 'string' ? data.lastUsedAt : null,
  };
}

function credential() {
  const secret = randomBytes(32).toString('base64url');
  return { secret, apiKeyHash: createHash('sha256').update(secret).digest('hex'), keyPrefix: secret.slice(0, 8) };
}

function send(res: Response, data: unknown, status = 200) {
  return res.status(status).json({ isSuccess: true, data, errors: null });
}

function handle(handler: (req: AuthenticatedRequest, res: Response) => Promise<unknown>) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => { void handler(req, res).catch(next); };
}

async function ownedKey(uid: string, keyId: string) {
  const ref = clients.doc(keyId);
  const snapshot = await ref.get();
  if (!snapshot.exists || snapshot.get('ownerUid') !== uid || snapshot.get('ownerType') !== 'user') {
    throw new NotFoundError('Repository API key not found', 'REPOSITORY_API_KEY_NOT_FOUND');
  }
  return { ref, snapshot };
}

function auditRecord(uid: string, keyId: string, action: string, changes: Record<string, unknown>, at: string) {
  return { actorUid: uid, keyId, action, changes, createdAt: at };
}

const router = Router();
router.use(requireAuth);

router.get('/', handle(async (req, res) => {
  const result = await clients.where('ownerUid', '==', req.user!.uid).get();
  const keys = result.docs.filter((doc) => doc.get('ownerType') === 'user').map((doc) => safeKey(doc.id, doc.data()));
  keys.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return send(res, keys);
}));

router.post('/', handle(async (req, res) => {
  const input = parse(createSchema, req.body);
  const uid = req.user!.uid;
  const keyId = `user_${randomBytes(18).toString('base64url')}`;
  const secret = credential();
  const now = new Date().toISOString();
  const hourWindow = Math.floor(Date.now() / 3_600_000);
  const record = {
    clientId: keyId, ownerUid: uid, ownerType: 'user',
    displayName: input.displayName, apiKeyHash: secret.apiKeyHash, keyPrefix: secret.keyPrefix,
    scopes: input.scopes, allowedProjectIds: [], isActive: true,
    createdAt: now, updatedAt: now, createdBy: uid, updatedBy: uid,
  };
  const limitRef = keyLimits.doc(uid);
  await db.runTransaction(async (transaction) => {
    const [owned, limit] = await Promise.all([
      transaction.get(clients.where('ownerUid', '==', uid)),
      transaction.get(limitRef),
    ]);
    const activeCount = owned.docs.filter((doc) => doc.get('ownerType') === 'user' && doc.get('isActive') !== false).length;
    if (activeCount >= MAX_ACTIVE_KEYS) throw new ForbiddenError(`You can have at most ${MAX_ACTIVE_KEYS} active API keys`, 'REPOSITORY_API_KEY_LIMIT');

    const previous = limit.data();
    const createdCount = previous?.hourWindow === hourWindow ? Number(previous.createdCount || 0) : 0;
    if (createdCount >= MAX_KEY_CREATIONS_PER_HOUR) {
      throw new ForbiddenError('API key creation limit reached; try again in an hour', 'REPOSITORY_API_KEY_CREATION_LIMIT');
    }

    transaction.create(clients.doc(keyId), record);
    transaction.create(audit.doc(), auditRecord(uid, keyId, 'create', { displayName: input.displayName, scopes: input.scopes }, now));
    transaction.set(limitRef, { hourWindow, createdCount: createdCount + 1, updatedAt: now });
  });
  return send(res, { key: safeKey(keyId, record), secret: secret.secret }, 201);
}));

router.patch('/:keyId', handle(async (req, res) => {
  const input = parse(metadataSchema, req.body);
  const { ref, snapshot } = await ownedKey(req.user!.uid, req.params.keyId);
  const old = snapshot.data()!;
  const now = new Date().toISOString();
  const batch = db.batch();
  batch.update(ref, { ...input, updatedAt: now, updatedBy: req.user!.uid });
  batch.set(audit.doc(), auditRecord(req.user!.uid, req.params.keyId, input.scopes ? 'scope_change' : 'rename', input, now));
  await batch.commit();
  if (input.scopes && old.apiKeyHash) await invalidateRepositoryApiClientCache(String(old.apiKeyHash));
  return send(res, safeKey(req.params.keyId, { ...old, ...input, updatedAt: now }));
}));

router.post('/:keyId/rotate', handle(async (req, res) => {
  const { ref, snapshot } = await ownedKey(req.user!.uid, req.params.keyId);
  const old = snapshot.data()!;
  if (old.isActive === false) throw new ForbiddenError('Revoked API keys cannot be rotated', 'REPOSITORY_API_KEY_INACTIVE');
  const next = credential();
  const now = new Date().toISOString();
  const batch = db.batch();
  batch.update(ref, { apiKeyHash: next.apiKeyHash, keyPrefix: next.keyPrefix, updatedAt: now, rotatedAt: now, updatedBy: req.user!.uid });
  batch.set(audit.doc(), auditRecord(req.user!.uid, req.params.keyId, 'rotate', { keyPrefix: next.keyPrefix }, now));
  await batch.commit();
  if (old.apiKeyHash) await invalidateRepositoryApiClientCache(String(old.apiKeyHash));
  await invalidateRepositoryApiClientCache(next.apiKeyHash);
  return send(res, { key: safeKey(req.params.keyId, { ...old, keyPrefix: next.keyPrefix, updatedAt: now }), secret: next.secret });
}));

router.delete('/:keyId', handle(async (req, res) => {
  const { ref, snapshot } = await ownedKey(req.user!.uid, req.params.keyId);
  const old = snapshot.data()!;
  const now = new Date().toISOString();
  const batch = db.batch();
  batch.update(ref, { isActive: false, updatedAt: now, revokedAt: now, updatedBy: req.user!.uid });
  batch.set(audit.doc(), auditRecord(req.user!.uid, req.params.keyId, 'revoke', {}, now));
  await batch.commit();
  if (old.apiKeyHash) await invalidateRepositoryApiClientCache(String(old.apiKeyHash));
  return send(res, safeKey(req.params.keyId, { ...old, isActive: false, updatedAt: now }));
}));

export default router;
