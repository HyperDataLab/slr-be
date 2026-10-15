import type { Firestore } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { createLogger } from '../../config/logger.js';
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
  acquireRateSlot(nowMs: number): Promise<{ granted: boolean; retryAtMs: number }>;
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
  constructor(private readonly firestore: Firestore = db) {}

  async getCache(key: string, nowMs: number): Promise<OpenAlexTextCacheEntry | undefined> {
    const snapshot = await this.firestore.collection(CACHE_COLLECTION).doc(key).get();
    if (!snapshot.exists) return undefined;
    const data = snapshot.data();
    if (!data) return undefined;

    const expiresAtMs = timestampToMillis(data.expiresAt);
    const result = openAlexTextResultSchema.safeParse(data.result);
    if (!expiresAtMs || expiresAtMs <= nowMs || !result.success) return undefined;
    return { result: result.data, expiresAtMs };
  }

  async setCache(key: string, result: OpenAlexTextResult, nowMs: number): Promise<void> {
    const expiresAtMs = nowMs + OPENALEX_TEXT_CACHE_TTL_MS;
    await this.firestore.collection(CACHE_COLLECTION).doc(key).set({
      result,
      createdAt: new Date(nowMs),
      expiresAt: new Date(expiresAtMs),
    });
  }

  async acquireRateSlot(nowMs: number): Promise<{ granted: boolean; retryAtMs: number }> {
    const ref = this.firestore.collection(LIMITER_COLLECTION).doc(LIMITER_DOCUMENT);
    return this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const nextAllowedAtMs = snapshot.exists ? snapshot.get('nextAllowedAtMs') : undefined;
      if (typeof nextAllowedAtMs === 'number' && nextAllowedAtMs > nowMs) {
        return { granted: false, retryAtMs: nextAllowedAtMs };
      }

      const retryAtMs = nowMs + MIN_REQUEST_INTERVAL_MS;
      transaction.set(ref, { nextAllowedAtMs: retryAtMs, updatedAt: new Date(nowMs) });
      return { granted: true, retryAtMs };
    });
  }
}
