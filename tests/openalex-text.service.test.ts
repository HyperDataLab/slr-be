import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OPENALEX_TEXT_CACHE_TTL_MS, type OpenAlexTextResult } from '../src/modules/picoc-wizard/openalex-text.schemas.js';
import {
  OpenAlexTextError,
  OpenAlexTextService,
  createOpenAlexTextCacheKey,
  type OpenAlexTextLogger,
  type OpenAlexTextPersistence,
  type OpenAlexTextServiceOptions,
} from '../src/modules/picoc-wizard/openalex-text.service.js';

const result: OpenAlexTextResult = {
  classifierVersion: '2',
  primaryTopic: null,
  topics: [],
  keywords: [],
  providerNote: 'No descriptive topic found',
};

class SharedMemoryPersistence implements OpenAlexTextPersistence {
  readonly cache = new Map<string, { result: OpenAlexTextResult; expiresAtMs: number }>();
  nextAllowedAtMs = 0;
  rateSlotCalls = 0;

  async getCache(key: string, nowMs: number) {
    const entry = this.cache.get(key);
    return entry && entry.expiresAtMs > nowMs ? entry : undefined;
  }

  async setCache(key: string, value: OpenAlexTextResult, nowMs: number) {
    this.cache.set(key, { result: value, expiresAtMs: nowMs + OPENALEX_TEXT_CACHE_TTL_MS });
  }

  async acquireRateSlot(nowMs: number) {
    this.rateSlotCalls += 1;
    if (this.nextAllowedAtMs > nowMs) return { granted: false, retryAtMs: this.nextAllowedAtMs };
    this.nextAllowedAtMs = nowMs + 1000;
    return { granted: true, retryAtMs: this.nextAllowedAtMs };
  }
}

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
  server = undefined;
});

async function startMockOpenAlex(handler: (request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse) => void) {
  server = createServer(handler);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function serviceOptions(persistence: OpenAlexTextPersistence, baseUrl: string, extra: Partial<OpenAlexTextServiceOptions> = {}): OpenAlexTextServiceOptions {
  return {
    persistence,
    baseUrl,
    apiKey: 'test-secret',
    timeoutMs: 2000,
    maxWaitMs: 2500,
    maxRetries: 2,
    ...extra,
  };
}

describe('OpenAlex text service', () => {
  it('posts trimmed title and abstract to the pinned endpoint with the shared server key', async () => {
    let requestPath = '';
    let authorization = '';
    let requestBody = '';
    const logRecords: Array<{ fields: Record<string, unknown>; message: string }> = [];
    const testLogger: OpenAlexTextLogger = {
      info: (fields, message) => logRecords.push({ fields, message }),
      warn: (fields, message) => logRecords.push({ fields, message }),
    };
    const baseUrl = await startMockOpenAlex((request, response) => {
      requestPath = request.url ?? '';
      authorization = request.headers.authorization ?? '';
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        requestBody = Buffer.concat(chunks).toString('utf8');
        response.writeHead(200, { 'Content-Type': 'application/json', 'X-RateLimit-Remaining': '99' });
        response.end(JSON.stringify({ topics: [], keywords: [], meta: { note: 'No topic' } }));
      });
    });
    const classification = await new OpenAlexTextService(serviceOptions(new SharedMemoryPersistence(), baseUrl, { logger: testLogger })).classify({
      title: '  A descriptive research title  ',
      abstract: '  Abstract   text for testing.  ',
    });

    expect(classification.providerNote).toBe('No topic');
    expect(requestPath).toBe('/text?version=2');
    expect(authorization).toBe('Bearer test-secret');
    expect(JSON.parse(requestBody)).toEqual({ title: 'A descriptive research title', abstract: 'Abstract text for testing.' });
    expect(logRecords[0].fields).toMatchObject({ status: 200, cacheHit: false, retryCount: 0, remaining: '99' });
    const serializedLogs = JSON.stringify(logRecords);
    expect(serializedLogs).not.toContain('A descriptive research title');
    expect(serializedLogs).not.toContain('Abstract text for testing');
    expect(serializedLogs).not.toContain('test-secret');
    expect(serializedLogs).not.toContain(baseUrl);
  });

  it('uses a 24-hour input-and-version cache and avoids HTTP and limiter calls on a cache hit', async () => {
    const persistence = new SharedMemoryPersistence();
    let nowMs = 10_000;
    let requests = 0;
    const baseUrl = await startMockOpenAlex((_request, response) => {
      requests += 1;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ topics: [], keywords: [], meta: { note: 'No topic' } }));
    });
    const service = new OpenAlexTextService(serviceOptions(persistence, baseUrl, { now: () => nowMs }));
    const input = { title: '  A descriptive research title  ', abstract: 'Abstract text for testing.' };
    await service.classify(input);
    const key = createOpenAlexTextCacheKey('A descriptive research title', 'Abstract text for testing.', '2');
    expect(key).toBe(createHash('sha256').update(JSON.stringify(['A descriptive research title', 'Abstract text for testing.', '2'])).digest('hex'));
    expect(key).not.toBe(createOpenAlexTextCacheKey('A descriptive research title', 'Abstract text for testing.', '1'));
    expect(persistence.cache.get(key)?.expiresAtMs).toBe(nowMs + 24 * 60 * 60 * 1000);
    const callsBeforeHit = persistence.rateSlotCalls;
    await service.classify(input);
    expect(requests).toBe(1);
    expect(persistence.rateSlotCalls).toBe(callsBeforeHit);

    nowMs += OPENALEX_TEXT_CACHE_TTL_MS + 1;
    await service.classify(input);
    expect(requests).toBe(2);
  });

  it('enforces a global one-request-per-second gate across service instances', async () => {
    const starts: number[] = [];
    const baseUrl = await startMockOpenAlex((_request, response) => {
      starts.push(Date.now());
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ topics: [], keywords: [], meta: { note: 'No topic' } }));
    });
    const sharedPersistence = new SharedMemoryPersistence();
    const first = new OpenAlexTextService(serviceOptions(sharedPersistence, baseUrl));
    const second = new OpenAlexTextService(serviceOptions(sharedPersistence, baseUrl));
    await Promise.all([
      first.classify({ title: 'First descriptive research title' }),
      second.classify({ title: 'Second descriptive research title' }),
    ]);

    expect(starts).toHaveLength(2);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(950);
  }, 5000);

  it('reacquires a rate slot for a Retry-After bounded provider retry', async () => {
    const sleeps: number[] = [];
    let nowMs = 0;
    const persistence = new SharedMemoryPersistence();
    let requests = 0;
    const post = vi.fn(async () => {
      requests += 1;
      return requests === 1
        ? { status: 429, headers: { 'retry-after': '1' }, data: {} }
        : { status: 200, headers: {}, data: { topics: [], keywords: [], meta: { note: 'No topic' } } };
    });
    const service = new OpenAlexTextService(serviceOptions(persistence, 'https://openalex.test', {
      post,
      now: () => nowMs,
      sleep: async (milliseconds: number) => { sleeps.push(milliseconds); nowMs += milliseconds; },
    }));
    await service.classify({ title: 'A descriptive title for retries' });
    expect(requests).toBe(2);
    expect(persistence.rateSlotCalls).toBeGreaterThanOrEqual(2);
    expect(sleeps).toContain(1000);
  });

  it('ignores malformed Retry-After numeric syntax and uses exponential backoff', async () => {
    const sleeps: number[] = [];
    let nowMs = 0;
    let requests = 0;
    const service = new OpenAlexTextService(serviceOptions(new SharedMemoryPersistence(), 'https://openalex.test', {
      post: async () => {
        requests += 1;
        return requests === 1
          ? { status: 429, headers: { 'retry-after': '1e3' }, data: {} }
          : { status: 200, headers: {}, data: { topics: [], keywords: [], meta: { note: 'No topic' } } };
      },
      now: () => nowMs,
      sleep: async (milliseconds: number) => { sleeps.push(milliseconds); nowMs += milliseconds; },
    }));
    await service.classify({ title: 'A descriptive title with an invalid retry value' });
    expect(requests).toBe(2);
    expect(sleeps).toEqual([500, 500]);
  });

  it('retries provider 5xx responses with bounded exponential backoff', async () => {
    const sleeps: number[] = [];
    let nowMs = 0;
    let requests = 0;
    const service = new OpenAlexTextService(serviceOptions(new SharedMemoryPersistence(), 'https://openalex.test', {
      post: async () => {
        requests += 1;
        return requests === 1
          ? { status: 501, headers: {}, data: {} }
          : { status: 200, headers: {}, data: { topics: [], keywords: [], meta: { note: 'No topic' } } };
      },
      now: () => nowMs,
      sleep: async (milliseconds: number) => { sleeps.push(milliseconds); nowMs += milliseconds; },
    }));
    await service.classify({ title: 'A descriptive title for provider retries' });
    expect(requests).toBe(2);
    // 500 ms backoff plus another 500 ms to win the freshly opened shared slot.
    expect(sleeps).toEqual([500, 500]);
  });

  it('does not retry provider 4xx errors and respects the configured retry limit', async () => {
    let clientErrorRequests = 0;
    const clientError = new OpenAlexTextService(serviceOptions(new SharedMemoryPersistence(), 'https://openalex.test', {
      post: async () => {
        clientErrorRequests += 1;
        return { status: 400, headers: {}, data: {} };
      },
    }));
    await expect(clientError.classify({ title: 'A descriptive title for client errors' })).rejects.toMatchObject({
      code: 'OPENALEX_REJECTED',
      retryable: false,
    });
    expect(clientErrorRequests).toBe(1);

    let serverErrorRequests = 0;
    let nowMs = 0;
    const serverError = new OpenAlexTextService(serviceOptions(new SharedMemoryPersistence(), 'https://openalex.test', {
      maxRetries: 1,
      post: async () => {
        serverErrorRequests += 1;
        return { status: 503, headers: {}, data: {} };
      },
      now: () => nowMs,
      sleep: async (milliseconds: number) => { nowMs += milliseconds; },
    }));
    await expect(serverError.classify({ title: 'A descriptive title for retry limit' })).rejects.toMatchObject({
      code: 'OPENALEX_UNAVAILABLE',
      retryable: true,
      status: 503,
    });
    expect(serverErrorRequests).toBe(2);
  });

  it('returns a typed bounded-wait error without issuing HTTP when the shared limiter stays busy', async () => {
    const persistence = new SharedMemoryPersistence();
    persistence.nextAllowedAtMs = 60_000;
    const post = vi.fn();
    const service = new OpenAlexTextService(serviceOptions(persistence, 'https://openalex.test', {
      post,
      now: () => 0,
      maxWaitMs: 100,
      sleep: async () => undefined,
    }));

    await expect(service.classify({ title: 'A descriptive title for limiter' })).rejects.toMatchObject({
      code: 'OPENALEX_RATE_LIMITED',
      retryable: true,
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('rejects invalid inputs before cache, limiter, or provider work', async () => {
    const persistence = new SharedMemoryPersistence();
    const post = vi.fn();
    const service = new OpenAlexTextService(serviceOptions(persistence, 'https://openalex.test', { post }));
    await expect(service.classify({ title: 'too short' })).rejects.toBeInstanceOf(OpenAlexTextError);
    expect(persistence.rateSlotCalls).toBe(0);
    expect(post).not.toHaveBeenCalled();
  });

  it('returns typed malformed-response, timeout, and provider-rate-limit errors', async () => {
    const malformed = new OpenAlexTextService(serviceOptions(new SharedMemoryPersistence(), 'https://openalex.test', {
      post: async () => ({ status: 200, headers: {}, data: { unexpected: true } }),
    }));
    await expect(malformed.classify({ title: 'A descriptive title for malformed response' })).rejects.toMatchObject({ code: 'OPENALEX_MALFORMED_RESPONSE' });

    const timeout = new OpenAlexTextService(serviceOptions(new SharedMemoryPersistence(), 'https://openalex.test', {
      post: async () => { throw Object.assign(new Error('timeout'), { isAxiosError: true, code: 'ETIMEDOUT', config: { data: 'sensitive request data' } }); },
    }));
    const timeoutError = await timeout.classify({ title: 'A descriptive title for timeout handling' }).catch((error: unknown) => error);
    expect(timeoutError).toMatchObject({ code: 'OPENALEX_TIMEOUT' });
    expect((timeoutError as Error & { cause?: unknown }).cause).toBeUndefined();

    const rateLimited = new OpenAlexTextService(serviceOptions(new SharedMemoryPersistence(), 'https://openalex.test', {
      maxRetries: 0,
      post: async () => ({ status: 429, headers: {}, data: {} }),
    }));
    await expect(rateLimited.classify({ title: 'A descriptive title for provider rate limits' })).rejects.toMatchObject({ code: 'OPENALEX_RATE_LIMITED' });
  });
});

describe('OpenAlex daily usage monitoring (T-16)', () => {
  const okPost = async () => ({ status: 200, headers: {}, data: { topics: [], keywords: [], meta: { note: 'No topic' } } });

  async function classifyWithUsage(requestsToday: number, dailyRequestBudget?: number) {
    const records: Array<{ level: string; fields: Record<string, unknown>; message: string }> = [];
    const persistence = new SharedMemoryPersistence();
    persistence.acquireRateSlot = async () => ({ granted: true, retryAtMs: 0, requestsToday });
    const service = new OpenAlexTextService({
      persistence,
      post: okPost,
      apiKey: 'test-secret',
      baseUrl: 'https://openalex.test',
      dailyRequestBudget,
      budgetWarnRatio: 0.8,
      logger: {
        info: (fields, message) => records.push({ level: 'info', fields, message }),
        warn: (fields, message) => records.push({ level: 'warn', fields, message }),
      },
    });
    await service.classify({ title: `A descriptive research title number ${requestsToday}` });
    return records;
  }

  it('logs daily usage below the warning threshold', async () => {
    const records = await classifyWithUsage(3, 10);
    expect(records).toContainEqual({ level: 'info', fields: { requestsToday: 3, dailyRequestBudget: 10 }, message: 'OpenAlex daily usage' });
  });

  it('warns when usage nears or reaches the configured budget', async () => {
    expect((await classifyWithUsage(8, 10)).find((record) => record.level === 'warn')?.message).toBe('OpenAlex daily request budget nearly exhausted');
    expect((await classifyWithUsage(10, 10)).find((record) => record.level === 'warn')?.message).toBe('OpenAlex daily request budget exhausted');
  });

  it('only logs usage when no budget is configured', async () => {
    const records = await classifyWithUsage(500);
    expect(records.some((record) => record.level === 'warn')).toBe(false);
    expect(records[0]).toMatchObject({ fields: { requestsToday: 500, dailyRequestBudget: null } });
  });
});
