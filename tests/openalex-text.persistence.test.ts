import { describe, expect, it } from 'vitest';
import { FirestoreOpenAlexTextPersistence } from '../src/modules/picoc-wizard/openalex-text.persistence.js';
import { OPENALEX_TEXT_CACHE_TTL_MS, type OpenAlexTextResult } from '../src/modules/picoc-wizard/openalex-text.schemas.js';

type FakeRecord = Record<string, unknown>;

class FakeFirestore {
  readonly records = new Map<string, FakeRecord>();
  private lock: Promise<void> = Promise.resolve();

  collection(collectionName: string) {
    return {
      doc: (documentId: string) => {
        const key = `${collectionName}/${documentId}`;
        return {
          key,
          get: async () => this.snapshot(key),
          set: async (value: FakeRecord) => { this.records.set(key, value); },
        };
      },
    };
  }

  async runTransaction<T>(callback: (transaction: {
    get: (ref: { key: string }) => Promise<ReturnType<FakeFirestore['snapshot']>>;
    set: (ref: { key: string }, value: FakeRecord) => void;
  }) => Promise<T>): Promise<T> {
    let release!: () => void;
    const previous = this.lock;
    this.lock = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      let wrote = false;
      const writes: Array<{ key: string; value: FakeRecord }> = [];
      const result = await callback({
        get: async (ref) => {
          if (wrote) throw new Error('Firestore transaction reads must precede writes');
          return this.snapshot(ref.key);
        },
        set: (ref, value) => {
          wrote = true;
          writes.push({ key: ref.key, value });
        },
      });
      for (const write of writes) this.records.set(write.key, write.value);
      return result;
    } finally {
      release();
    }
  }

  private snapshot(key: string) {
    const value = this.records.get(key);
    return {
      exists: value !== undefined,
      data: () => value,
      get: (field: string) => value?.[field],
    };
  }
}

const validResult: OpenAlexTextResult = {
  classifierVersion: '2',
  primaryTopic: null,
  topics: [],
  keywords: [],
  providerNote: 'No topic',
};

describe('Firestore OpenAlex text persistence', () => {
  it('stores only normalized result and timestamps, checks expiry in the application, and uses the 24-hour TTL', async () => {
    const firestore = new FakeFirestore();
    const persistence = new FirestoreOpenAlexTextPersistence(firestore as never);
    await persistence.setCache('sha256-key', validResult, 1_000);
    const record = firestore.records.get('openalexTextCache/sha256-key')!;
    expect(record).toEqual({
      result: validResult,
      createdAt: new Date(1_000),
      expiresAt: new Date(1_000 + OPENALEX_TEXT_CACHE_TTL_MS),
    });
    expect(await persistence.getCache('sha256-key', 1_001)).toMatchObject({ result: validResult });
    expect(await persistence.getCache('sha256-key', 1_000 + OPENALEX_TEXT_CACHE_TTL_MS)).toBeUndefined();
  });

  it('uses one transactionally shared rate slot and performs reads before writes', async () => {
    const firestore = new FakeFirestore();
    const first = new FirestoreOpenAlexTextPersistence(firestore as never);
    const second = new FirestoreOpenAlexTextPersistence(firestore as never);
    const results = await Promise.all([
      first.acquireRateSlot(10_000),
      second.acquireRateSlot(10_000),
    ]);
    expect(results.filter(({ granted }) => granted)).toHaveLength(1);
    expect(results.filter(({ granted }) => !granted)).toEqual([{ granted: false, retryAtMs: 11_000 }]);
    expect(firestore.records.get('systemRateLimits/openalexText')).toEqual({
      nextAllowedAtMs: 11_000,
      updatedAt: new Date(10_000),
      usageDay: '1970-01-01',
      usageCount: 1,
    });
  });

  it('counts granted requests per UTC day and resets the count on a new day', async () => {
    const firestore = new FakeFirestore();
    const persistence = new FirestoreOpenAlexTextPersistence(firestore as never);
    expect((await persistence.acquireRateSlot(10_000)).requestsToday).toBe(1);
    expect((await persistence.acquireRateSlot(10_500)).requestsToday).toBeUndefined();
    expect((await persistence.acquireRateSlot(12_000)).requestsToday).toBe(2);
    const nextDay = 24 * 60 * 60 * 1000 + 5_000;
    expect((await persistence.acquireRateSlot(nextDay)).requestsToday).toBe(1);
    expect(firestore.records.get('systemRateLimits/openalexText')).toMatchObject({ usageDay: '1970-01-02', usageCount: 1 });
  });
});
