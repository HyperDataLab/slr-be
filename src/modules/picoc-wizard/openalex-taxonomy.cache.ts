import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { cacheService } from '../../shared/cache/cache.service.js';
import { AppError } from '../../shared/errors/app-error.js';
import type { OpenAlexTaxonomyService } from './openalex-taxonomy.service.js';
import { taxonomyPageSchema, type TaxonomyLevel, type TaxonomyQuery } from './openalex-taxonomy.schemas.js';

const logger = createLogger('OPENALEX_TAXONOMY');
const CACHE_COLLECTION = 'openalexTaxonomyCache';
const REDIS_CACHE_PREFIX = 'openalex-taxonomy:';
const STATIC_LEVELS: TaxonomyLevel[] = ['domain', 'field'];

type TaxonomyPage = Awaited<ReturnType<OpenAlexTaxonomyService['browse']>>;

export interface TaxonomyCacheStore {
  get(key: string, nowMs: number): Promise<TaxonomyPage | undefined>;
  set(key: string, level: TaxonomyLevel, page: TaxonomyPage, nowMs: number, ttlMs: number): Promise<void>;
  clear(): Promise<void>;
}

/** Shared taxonomy page cache. Pages hold only public OpenAlex catalogue data. */
export class FirestoreTaxonomyCacheStore implements TaxonomyCacheStore {
  constructor(private readonly firestore: Firestore = db) {}

  async get(key: string, nowMs: number): Promise<TaxonomyPage | undefined> {
    const redisKey = `${REDIS_CACHE_PREFIX}${key}`;
    const l1 = await cacheService.get<{ page: TaxonomyPage; expiresAtMs: number }>(redisKey);
    if (l1) {
      if (l1.expiresAtMs > nowMs && taxonomyPageSchema.safeParse(l1.page).success) return l1.page;
      await cacheService.delete(redisKey);
    }
    const snapshot = await this.firestore.collection(CACHE_COLLECTION).doc(key).get();
    const data = snapshot.exists ? snapshot.data() : undefined;
    const expiresAt = data?.expiresAt;
    const expiresAtMs = expiresAt instanceof Date ? expiresAt.getTime() : typeof expiresAt?.toMillis === 'function' ? expiresAt.toMillis() : 0;
    const page = taxonomyPageSchema.safeParse(data?.page);
    if (expiresAtMs <= nowMs || !page.success) return undefined;
    await cacheService.set(redisKey, { page: page.data, expiresAtMs }, expiresAtMs - nowMs);
    return page.data;
  }

  async set(key: string, level: TaxonomyLevel, page: TaxonomyPage, nowMs: number, ttlMs: number): Promise<void> {
    await this.firestore.collection(CACHE_COLLECTION).doc(key).set({
      level,
      page,
      createdAt: new Date(nowMs),
      expiresAt: new Date(nowMs + ttlMs),
    });
    await cacheService.set(`${REDIS_CACHE_PREFIX}${key}`, { page, expiresAtMs: nowMs + ttlMs }, ttlMs);
  }

  async clear(): Promise<void> {
    await this.firestore.recursiveDelete(this.firestore.collection(CACHE_COLLECTION));
    await cacheService.deleteByPrefix(REDIS_CACHE_PREFIX);
  }
}

/** Cursor pages are never cached: OpenAlex does not document cursor stability. */
export function taxonomyCacheKey(query: TaxonomyQuery): string | null {
  if (query.cursor) return null;
  const search = query.search?.trim().toLocaleLowerCase() || null;
  return createHash('sha256').update(JSON.stringify([query.level, query.parentId ?? null, search, query.limit]), 'utf8').digest('hex');
}

export interface CachedTaxonomyServiceOptions {
  cache?: TaxonomyCacheStore;
  staticTtlMs?: number;
  onDemandTtlMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * T-05: domains and fields are cached long-term ("static"); subfield/topic pages are cached on first
 * request. A cache hit avoids both the shared OpenAlex rate slot and the HTTP call.
 */
export class CachedOpenAlexTaxonomyService implements Pick<OpenAlexTaxonomyService, 'browse' | 'classify'> {
  private readonly cache: TaxonomyCacheStore;
  private readonly staticTtlMs: number;
  private readonly onDemandTtlMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly inner: Pick<OpenAlexTaxonomyService, 'browse' | 'classify'>, options: CachedTaxonomyServiceOptions = {}) {
    this.cache = options.cache ?? new FirestoreTaxonomyCacheStore();
    this.staticTtlMs = options.staticTtlMs ?? env.OPENALEX_TAXONOMY_STATIC_TTL_MS;
    this.onDemandTtlMs = options.onDemandTtlMs ?? env.OPENALEX_TAXONOMY_CACHE_TTL_MS;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? delay;
  }

  classify(...args: Parameters<OpenAlexTaxonomyService['classify']>) {
    return this.inner.classify(...args);
  }

  async browse(query: TaxonomyQuery, options: { refresh?: boolean } = {}): Promise<TaxonomyPage> {
    const key = taxonomyCacheKey(query);
    if (key && !options.refresh) {
      try {
        const cached = await this.cache.get(key, this.now());
        if (cached) return cached;
      } catch (error) {
        logger.warn({ err: error, level: query.level }, 'OpenAlex taxonomy cache read failed');
      }
    }

    const page = await this.inner.browse(query);
    if (key) {
      const ttlMs = STATIC_LEVELS.includes(query.level) ? this.staticTtlMs : this.onDemandTtlMs;
      try {
        await this.cache.set(key, query.level, page, this.now(), ttlMs);
      } catch (error) {
        logger.warn({ err: error, level: query.level }, 'OpenAlex taxonomy cache write failed');
      }
    }
    return page;
  }

  /** Clears the cache and re-fetches all domains and their fields (used by the refresh command). */
  async refreshStatic(): Promise<{ domains: number; fields: number }> {
    await this.cache.clear();
    const domains = await this.browseWithRetry({ level: 'domain', limit: 100 });
    let fields = 0;
    for (const domain of domains.items) {
      fields += (await this.browseWithRetry({ level: 'field', parentId: domain.id, limit: 100 })).items.length;
    }
    return { domains: domains.items.length, fields };
  }

  // The shared gate allows one OpenAlex request per second; wait and retry when it is busy.
  private async browseWithRetry(query: TaxonomyQuery, attempts = 5): Promise<TaxonomyPage> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.browse(query, { refresh: true });
      } catch (error) {
        if (!(error instanceof AppError) || error.code !== 'OPENALEX_RATE_LIMITED' || attempt >= attempts) throw error;
        await this.sleep(1100);
      }
    }
  }
}
