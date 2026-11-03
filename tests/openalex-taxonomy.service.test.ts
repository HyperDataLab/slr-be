import { describe, expect, it, vi } from 'vitest';
import type { OpenAlexTextResult } from '../src/modules/picoc-wizard/openalex-text.schemas.js';
import { normalizeClassification, OpenAlexTaxonomyService } from '../src/modules/picoc-wizard/openalex-taxonomy.service.js';
import { taxonomyQuerySchema } from '../src/modules/picoc-wizard/openalex-taxonomy.schemas.js';
import { OpenAlexTextError } from '../src/modules/picoc-wizard/openalex-text.service.js';

const result: OpenAlexTextResult = {
  classifierVersion: '2',
  primaryTopic: { id: 'https://openalex.org/T1', label: 'Primary' },
  topics: [
    { id: 'https://openalex.org/T1', label: 'Primary' },
    { id: 'https://openalex.org/T2', label: 'Alternative' },
    { id: 'https://openalex.org/T2', label: 'Duplicate' },
    { id: 'https://openalex.org/T3', label: 'Next' },
  ],
  keywords: [{ id: 'K1', label: 'Keyword' }],
  providerNote: null,
};

describe('OpenAlex taxonomy contract', () => {
  it('requires the expected parent level and rejects unknown or unbounded query values', () => {
    expect(taxonomyQuerySchema.safeParse({ level: 'domain' }).success).toBe(true);
    expect(taxonomyQuerySchema.safeParse({ level: 'field', parentId: 'https://openalex.org/domains/2' }).success).toBe(true);
    expect(taxonomyQuerySchema.safeParse({ level: 'topic', parentId: 'https://openalex.org/fields/2' }).success).toBe(false);
    expect(taxonomyQuerySchema.safeParse({ level: 'topic' }).success).toBe(false);
    expect(taxonomyQuerySchema.safeParse({ level: 'domain', arbitrary: 'x' }).success).toBe(false);
    expect(taxonomyQuerySchema.safeParse({ level: 'domain', limit: 101 }).success).toBe(false);
  });

  it('maps a domain page and uses bounded OpenAlex query parameters', async () => {
    const get = vi.fn().mockResolvedValue({ data: {
      results: [{ id: 'https://openalex.org/domains/2', display_name: 'Social Sciences', description: 'Description' }],
      meta: { next_cursor: 'cursor-next' },
    } });
    const service = new OpenAlexTaxonomyService({
      client: { get } as never,
      baseUrl: 'https://openalex.test',
      apiKey: 'server-key',
      acquireRateSlot: async () => ({ granted: true, retryAtMs: 0 }),
    });
    await expect(service.browse({ level: 'domain', limit: 25 })).resolves.toEqual({
      items: [{ id: 'https://openalex.org/domains/2', label: 'Social Sciences', level: 'domain', description: 'Description' }],
      nextCursor: 'cursor-next',
    });
    expect(get).toHaveBeenCalledWith('https://openalex.test/domains', expect.objectContaining({
      params: { per_page: 25, cursor: '*', api_key: 'server-key' },
      maxContentLength: 4 * 1024 * 1024,
      maxRedirects: 0,
    }));
  });

  it('normalizes primary/alternative overlap by exact canonical ID, preserving first occurrence and order', () => {
    expect(normalizeClassification(result, 'consent-1')).toMatchObject({
      primaryTopic: { id: 'https://openalex.org/T1' },
      alternatives: [
        { id: 'https://openalex.org/T2', label: 'Alternative' },
        { id: 'https://openalex.org/T3', label: 'Next' },
      ],
      keywords: [{ id: 'K1', provenance: 'openalex' }],
      consentId: 'consent-1',
    });
  });

  it('rejects the complete classification result when any topic ID is malformed', () => {
    expect(() => normalizeClassification({ ...result, topics: [...result.topics, { id: 'T99', label: 'Invalid' }] }, 'c'))
      .toThrowError(expect.objectContaining({ code: 'OPENALEX_MALFORMED_RESPONSE' }));
  });

  it('records fresh hash-only consent before invoking the classifier and also does so for a cache-backed classifier', async () => {
    const order: string[] = [];
    let consentRecord: Record<string, unknown> | undefined;
    const service = new OpenAlexTaxonomyService({
      textService: { classify: vi.fn(async () => { order.push('classify'); return result; }) },
      consentStore: { record: vi.fn(async (_projectId, record) => { order.push('consent'); consentRecord = record; return 'consent-id'; }) },
      now: () => 1_000,
    });
    await service.classify('project-1', 'owner-1', {
      title: 'A sufficiently detailed research title',
      abstract: 'A sufficiently detailed research abstract for the classification task.',
      consent: { accepted: true, disclosureVersion: 'openalex-2026-10' },
    });
    expect(order).toEqual(['consent', 'classify']);
    expect(consentRecord).toMatchObject({
      actorId: 'owner-1', disclosureVersion: 'openalex-2026-10', classifierVersion: '2',
      acceptedAt: new Date(1_000), expiresAt: new Date(1_000 + 90 * 24 * 60 * 60 * 1000),
    });
    expect(consentRecord).not.toHaveProperty('title');
    expect(consentRecord).not.toHaveProperty('abstract');
    expect(consentRecord?.inputHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('does not invoke classification when consent evidence cannot be stored', async () => {
    const classify = vi.fn(async () => result);
    const service = new OpenAlexTaxonomyService({
      textService: { classify },
      consentStore: { record: vi.fn(async () => { throw new Error('Firestore unavailable'); }) },
    });
    await expect(service.classify('p', 'owner', {
      title: 'A sufficiently detailed research title',
      abstract: 'A sufficiently detailed research abstract for classification.',
      consent: { accepted: true, disclosureVersion: 'openalex-2026-10' },
    })).rejects.toMatchObject({ statusCode: 503, code: 'CONSENT_EVIDENCE_UNAVAILABLE' });
    expect(classify).not.toHaveBeenCalled();
  });

  it('maps provider failures to safe stable HTTP codes', async () => {
    const service = new OpenAlexTaxonomyService({
      consentStore: { record: async () => 'consent-id' },
      textService: { classify: async () => { throw new OpenAlexTextError('OPENALEX_TIMEOUT', 'timeout', true); } },
    });
    await expect(service.classify('p', 'owner', {
      title: 'A sufficiently detailed research title',
      abstract: 'A sufficiently detailed research abstract for classification.',
      consent: { accepted: true, disclosureVersion: 'openalex-2026-10' },
    })).rejects.toMatchObject({ statusCode: 504, code: 'OPENALEX_TIMEOUT', message: 'OpenAlex classification timed out' });
  });
});
