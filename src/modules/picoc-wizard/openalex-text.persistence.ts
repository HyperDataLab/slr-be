import type { Firestore } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { cacheService } from '../../shared/cache/cache.service.js';
import {
  OPENALEX_TEXT_CACHE_TTL_MS,
  openAlexTextResultSchema,
  type OpenAlexTextResult,
} from './openalex-text.schemas.js';

const logger = createLogger('OPENALEX_TEXT');
const CACHE_COLLECTION = 'openalexTextCache';
const LIMITER_COLLECTION = 'systemRateLimits';
const LIMITER_DOCUMENT = 'openalexText';
const MIN_REQUEST_INTERVAL_MS = 1000;

export interface OpenAlexTextCacheEntry {
  result: OpenAlexTextResult;
  expiresAtMs: number;
}

export interface OpenAlexTextPersistence {
  getCache(key: string, nowMs: number): Promise<OpenAlexTextCacheEntry | undefined>;
  setCache(key: string, result: OpenAlexTextResult, nowMs: number): Promise<void>;
  acquireRateSlot(nowMs: number): Promise<OpenAlexRateSlot>;
}

export interface OpenAlexRateSlot {
  granted: boolean;
  retryAtMs: number;
  /** Granted outbound OpenAlex requests in the current UTC day, including this one. */
  requestsToday?: number;
}

function timestampToMillis(value: unknown): number | undefined {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function') {
    const millis: unknown = value.toMillis();
    return typeof millis === 'number' ? millis : undefined;
  }
  return undefined;
}

/** Shared Firestore cache and global /text request gate. Cache documents contain no source text. */
export class FirestoreOpenAlexTextPersistence implements OpenAlexTextPersistence {
  constructor(
    private readonly firestore: Firestore = db,
    private readonly cacheTtlMs: number = env.OPENALEX_TEXT_CACHE_TTL_MS ?? OPENALEX_TEXT_CACHE_TTL_MS,
  ) {}

  async getCache(key: string, nowMs: number): Promise<OpenAlexTextCacheEntry | undefined> {
    const redisKey = `openalex-text:${key}`;
    const l1 = await cacheService.get<OpenAlexTextCacheEntry>(redisKey);
    if (l1) {
      if (l1.expiresAtMs > nowMs && openAlexTextResultSchema.safeParse(l1.result).success) return l1;
      await cacheService.delete(redisKey);
    }
    const snapshot = await this.firestore.collection(CACHE_COLLECTION).doc(key).get();
    if (!snapshot.exists) return undefined;
    const data = snapshot.data();
    if (!data) return undefined;

    const expiresAtMs = timestampToMillis(data.expiresAt);
    const result = openAlexTextResultSchema.safeParse(data.result);
    if (!expiresAtMs || expiresAtMs <= nowMs || !result.success) return undefined;
    const entry = { result: result.data, expiresAtMs };
    await cacheService.set(redisKey, entry, expiresAtMs - nowMs);
    return entry;
  }

  async setCache(key: string, result: OpenAlexTextResult, nowMs: number): Promise<void> {
    const expiresAtMs = nowMs + this.cacheTtlMs;
    const entry = { result, expiresAtMs };
    await this.firestore.collection(CACHE_COLLECTION).doc(key).set({
      result,
      createdAt: new Date(nowMs),
      expiresAt: new Date(expiresAtMs),
    });
    await cacheService.set(`openalex-text:${key}`, entry, this.cacheTtlMs);
  }

  async acquireRateSlot(nowMs: number): Promise<OpenAlexRateSlot> {
    const ref = this.firestore.collection(LIMITER_COLLECTION).doc(LIMITER_DOCUMENT);
    return this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const nextAllowedAtMs = snapshot.exists ? snapshot.get('nextAllowedAtMs') : undefined;
      if (typeof nextAllowedAtMs === 'number' && nextAllowedAtMs > nowMs) {
        return { granted: false, retryAtMs: nextAllowedAtMs };
      }

      // The shared gate doubles as the daily usage counter: every granted slot is one billed request.
      const usageDay = new Date(nowMs).toISOString().slice(0, 10);
      const previousCount = snapshot.exists && snapshot.get('usageDay') === usageDay ? snapshot.get('usageCount') : 0;
      const requestsToday = (typeof previousCount === 'number' ? previousCount : 0) + 1;
      const retryAtMs = nowMs + MIN_REQUEST_INTERVAL_MS;
      transaction.set(ref, { nextAllowedAtMs: retryAtMs, updatedAt: new Date(nowMs), usageDay, usageCount: requestsToday });
      return { granted: true, retryAtMs, requestsToday };
    });
  }
}
