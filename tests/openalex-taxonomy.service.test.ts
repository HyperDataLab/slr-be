import { describe, expect, it, vi } from 'vitest';
import { OpenAlexTaxonomyService } from '../src/modules/picoc-wizard/openalex-taxonomy.service.js';
import { openAlexTaxonomyQuerySchema } from '../src/modules/picoc-wizard/openalex-taxonomy.schemas.js';

const parentDomain = 'https://openalex.org/domains/1';
const parentField = 'https://openalex.org/fields/11';
const parentSubfield = 'https://openalex.org/subfields/1101';

function createService(data: unknown, status = 200) {
  const get = vi.fn(async (_url: string, _options: unknown) => ({ data, status }));
  const acquireRateSlot = vi.fn(async () => ({ granted: true, retryAtMs: 0 }));
  return {
    service: new OpenAlexTaxonomyService({
      get,
      acquireRateSlot,
      apiKey: 'server-only-test-key',
      baseUrl: 'https://openalex.test',
      now: () => 1_000,
    }),
    get,
    acquireRateSlot,
  };
}

describe('OpenAlex taxonomy query schema', () => {
  it('rejects unknown query keys and malformed/incorrect-level parent IDs', () => {
    expect(openAlexTaxonomyQuerySchema.safeParse({ level: 'topic', unexpected: true }).success).toBe(false);
    expect(openAlexTaxonomyQuerySchema.safeParse({ level: 'topic', parentId: parentDomain }).success).toBe(false);
    expect(openAlexTaxonomyQuerySchema.safeParse({ level: 'domain', parentId: parentDomain }).success).toBe(false);
    expect(openAlexTaxonomyQuerySchema.safeParse({ level: 'topic', parentId: 'https://openalex.org/T123' }).success).toBe(false);
  });

  it('bounds search, cursor, and page size', () => {
    expect(openAlexTaxonomyQuerySchema.safeParse({ level: 'topic', search: 'x'.repeat(201) }).success).toBe(false);
    expect(openAlexTaxonomyQuerySchema.safeParse({ level: 'topic', cursor: 'x'.repeat(5001) }).success).toBe(false);
    expect(openAlexTaxonomyQuerySchema.safeParse({ level: 'topic', limit: '101' }).success).toBe(false);
  });
});

describe('OpenAlexTaxonomyService', () => {
  it('requests a topic page with an exact parent filter, opaque cursor, bounded limit, and server key', async () => {
    const { service, get, acquireRateSlot } = createService({
      meta: { next_cursor: 'provider-cursor' },
      results: [{
        id: 'https://openalex.org/T123',
        display_name: 'Clinical research methods',
        subfield: { id: parentSubfield, display_name: 'Research methods' },
      }],
    });

    const page = await service.browse({
      level: 'topic', parentId: parentSubfield, search: 'clinical', cursor: 'cursor-in', limit: 17,
    });

    expect(get).toHaveBeenCalledOnce();
    expect(get.mock.calls[0][0]).toBe('https://openalex.test/topics');
    expect(get.mock.calls[0][1]).toMatchObject({
      params: {
        per_page: 17,
        cursor: 'cursor-in',
        search: 'clinical',
        filter: 'subfield.id:1101',
        api_key: 'server-only-test-key',
      },
      maxContentLength: 1024 * 1024,
      maxRedirects: 0,
    });
    expect(acquireRateSlot).toHaveBeenCalledOnce();
    expect(page).toEqual({
      items: [{
        id: 'https://openalex.org/T123',
        label: 'Clinical research methods',
        level: 'topic',
        parent: { id: parentSubfield, label: 'Research methods', level: 'subfield' },
      }],
      nextCursor: 'provider-cursor',
    });
  });

  it('uses cursor paging from the first page and sends hierarchy-specific filters', async () => {
    const domainService = createService({ meta: { next_cursor: null }, results: [] });
    await domainService.service.browse({ level: 'domain' });
    expect(domainService.get.mock.calls[0][1]).toMatchObject({ params: { cursor: '*', per_page: 25 } });

    const fieldService = createService({
      meta: { next_cursor: null },
      results: [{ id: parentField, display_name: 'Medicine', domain: { id: parentDomain, display_name: 'Life Sciences' } }],
    });
    const page = await fieldService.service.browse({ level: 'field', parentId: parentDomain });
    expect(fieldService.get.mock.calls[0][1]).toMatchObject({ params: { filter: 'domain.id:1' } });
    expect(page.items[0].parent).toEqual({ id: parentDomain, label: 'Life Sciences', level: 'domain' });
  });

  it('requires a configured key for cursor continuation and does not send an upstream request', async () => {
    const { service, get } = createService({ meta: { next_cursor: null }, results: [] });
    const noKeyService = new OpenAlexTaxonomyService({
      get,
      acquireRateSlot: async () => ({ granted: true, retryAtMs: 0 }),
      apiKey: '',
      baseUrl: 'https://openalex.test',
      now: () => 1_000,
    });
    await expect(noKeyService.browse({ level: 'topic', cursor: 'next-page' })).rejects.toMatchObject({ code: 'OPENALEX_CONFIGURATION' });
    expect(get).not.toHaveBeenCalled();
    expect(service).toBeDefined();
  });

  it('rejects malformed provider IDs and maps provider errors without exposing response bodies', async () => {
    const malformed = createService({ meta: { next_cursor: null }, results: [{ id: 'https://openalex.org/not-a-topic', display_name: 'Bad' }] });
    await expect(malformed.service.browse({ level: 'topic' })).rejects.toMatchObject({ statusCode: 502, code: 'OPENALEX_MALFORMED_RESPONSE' });

    const upstreamError = createService({ secret: 'sensitive-provider-body' }, 429);
    await expect(upstreamError.service.browse({ level: 'domain' })).rejects.toMatchObject({ statusCode: 429, code: 'OPENALEX_RATE_LIMITED' });
  });

  it('normalizes one primary plus deduplicated suggestions without changing T-03 output', () => {
    const { service } = createService({ meta: { next_cursor: null }, results: [] });
    const input = {
      classifierVersion: '2' as const,
      primaryTopic: { id: 'https://openalex.org/T1', label: 'Primary' },
      topics: [
        { id: 'https://openalex.org/T2', label: 'First alternative' },
        { id: 'https://openalex.org/T1', label: 'Repeated primary' },
        { id: 'https://openalex.org/T2', label: 'Repeated alternative' },
        { id: 'https://openalex.org/T3', label: 'Second alternative' },
      ],
      keywords: [{ id: 'keyword-one', label: 'clinical trial' }],
      providerNote: null,
    };
    const result = service.normalizeClassification(input);

    expect(result.primaryTopic?.label).toBe('Primary');
    expect(result.alternatives.map(({ id }) => id)).toEqual([
      'https://openalex.org/T2',
      'https://openalex.org/T3',
    ]);
    expect(result.keywords).toEqual([{ id: 'keyword-one', label: 'clinical trial', provenance: 'openalex' }]);
    expect(input.topics).toHaveLength(4);
  });

  it('rejects the complete classification when any topic ID is not canonical', () => {
    const { service } = createService({ meta: { next_cursor: null }, results: [] });
    expect(() => service.normalizeClassification({
      classifierVersion: '2',
      primaryTopic: { id: 'https://openalex.org/T1', label: 'Primary' },
      topics: [{ id: 'https://openalex.org/not-a-topic', label: 'Invalid' }],
      keywords: [],
      providerNote: null,
    })).toThrowError(/invalid topic ID/i);
  });
});
