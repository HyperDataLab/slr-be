import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/firebase.js', () => ({ db: {} }));

import {
  CachedOpenAlexTaxonomyService,
  taxonomyCacheKey,
  type TaxonomyCacheStore,
} from '../src/modules/picoc-wizard/openalex-taxonomy.cache.js';
import { AppError } from '../src/shared/errors/app-error.js';

type Page = { items: Array<{ id: string; label: string; level: 'domain' | 'field' | 'subfield' | 'topic' }>; nextCursor: string | null };

class MemoryCache implements TaxonomyCacheStore {
  readonly entries = new Map<string, { page: Page; expiresAtMs: number; level: string }>();
  cleared = 0;
  async get(key: string, nowMs: number) {
    const entry = this.entries.get(key);
    return entry && entry.expiresAtMs > nowMs ? entry.page : undefined;
  }
  async set(key: string, level: any, page: Page, nowMs: number, ttlMs: number) {
    this.entries.set(key, { page, level, expiresAtMs: nowMs + ttlMs });
  }
  async clear() { this.cleared += 1; this.entries.clear(); }
}

const page = (level: Page['items'][number]['level'], id: string): Page => ({ items: [{ id, label: id, level }], nextCursor: null });

function setup(browseImpl?: (query: any) => Promise<Page>) {
  let nowMs = 1_000;
  const cache = new MemoryCache();
  const inner = {
    browse: vi.fn(browseImpl ?? (async (query: any) => page(query.level, `https://openalex.org/${query.level}s/1`))),
    classify: vi.fn(async () => ({ consentId: 'c' }) as any),
  };
  const service = new CachedOpenAlexTaxonomyService(inner, {
    cache,
    staticTtlMs: 30_000,
    onDemandTtlMs: 5_000,
    now: () => nowMs,
    sleep: async () => {},
  });
  return { service, inner, cache, advance: (ms: number) => { nowMs += ms; } };
}

describe('OpenAlex taxonomy cache (T-05)', () => {
  it('serves repeated domain/field requests from cache without calling OpenAlex again', async () => {
    const { service, inner } = setup();
    await service.browse({ level: 'domain', limit: 25 });
    await service.browse({ level: 'domain', limit: 25 });
    await service.browse({ level: 'field', parentId: 'https://openalex.org/domains/1', limit: 25 });
    await service.browse({ level: 'field', parentId: 'https://openalex.org/domains/1', limit: 25 });
    expect(inner.browse).toHaveBeenCalledTimes(2);
  });

  it('caches subfields/topics on demand with a shorter TTL than the static levels', async () => {
    const { service, inner, advance } = setup();
    const topicQuery = { level: 'topic' as const, parentId: 'https://openalex.org/subfields/1702', limit: 25 };
    await service.browse({ level: 'domain', limit: 25 });
    await service.browse(topicQuery);
    advance(6_000);
    await service.browse(topicQuery);
    await service.browse({ level: 'domain', limit: 25 });
    expect(inner.browse.mock.calls.map(([query]) => query.level)).toEqual(['domain', 'topic', 'topic']);
  });

  it('never caches cursor pages and treats search text case-insensitively', async () => {
    const { service, inner } = setup();
    expect(taxonomyCacheKey({ level: 'topic', parentId: 'https://openalex.org/subfields/1', cursor: 'abc', limit: 25 })).toBeNull();
    await service.browse({ level: 'domain', cursor: 'abc', limit: 25 });
    await service.browse({ level: 'domain', cursor: 'abc', limit: 25 });
    expect(inner.browse).toHaveBeenCalledTimes(2);
    expect(taxonomyCacheKey({ level: 'domain', search: 'Health', limit: 25 })).toBe(taxonomyCacheKey({ level: 'domain', search: ' health ', limit: 25 }));
  });

  it('keeps working when the cache store fails', async () => {
    const { service, inner, cache } = setup();
    cache.get = async () => { throw new Error('firestore down'); };
    cache.set = async () => { throw new Error('firestore down'); };
    await expect(service.browse({ level: 'domain', limit: 25 })).resolves.toMatchObject({ items: [{ level: 'domain' }] });
    expect(inner.browse).toHaveBeenCalledOnce();
  });

  it('refresh command clears the cache, then re-fetches domains and each domain\'s fields, waiting out the 1 req/s gate', async () => {
    let rateLimitedOnce = false;
    const { service, inner, cache } = setup(async (query) => {
      if (query.level === 'field' && !rateLimitedOnce) {
        rateLimitedOnce = true;
        throw new AppError('busy', 429, 'OPENALEX_RATE_LIMITED');
      }
      return query.level === 'domain'
        ? { items: [1, 2].map((n) => ({ id: `https://openalex.org/domains/${n}`, label: `D${n}`, level: 'domain' as const })), nextCursor: null }
        : page('field', `${query.parentId}-field`);
    });
    await service.browse({ level: 'topic', parentId: 'https://openalex.org/subfields/1', limit: 25 });

    await expect(service.refreshStatic()).resolves.toEqual({ domains: 2, fields: 2 });
    expect(cache.cleared).toBe(1);
    expect(inner.browse.mock.calls.slice(1).map(([query]) => [query.level, query.parentId ?? null])).toEqual([
      ['domain', null],
      ['field', 'https://openalex.org/domains/1'],
      ['field', 'https://openalex.org/domains/1'],
      ['field', 'https://openalex.org/domains/2'],
    ]);
    expect(cache.entries.size).toBe(3);
  });

  it('delegates classification unchanged', async () => {
    const { service, inner } = setup();
    await service.classify('p1', 'owner', { title: 't', abstract: 'a', consent: { accepted: true, disclosureVersion: 'openalex-2026-10' } });
    expect(inner.classify).toHaveBeenCalledWith('p1', 'owner', expect.objectContaining({ title: 't' }));
  });
});
