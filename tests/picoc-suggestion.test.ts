import { describe, expect, it, vi } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import express from 'express';
import request from 'supertest';
import { env } from '../src/config/env.js';

vi.mock('../src/config/firebase.js', () => ({ db: {} }));
vi.mock('../src/middleware/auth.middleware.js', () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.user = { uid: 'owner-1', email: 'owner@example.com', displayName: 'Owner Name', roles: [] }; next(); },
}));
vi.mock('../src/middleware/role.middleware.js', async () => {
  const { ForbiddenError } = await import('../src/shared/errors/app-error.js');
  return {
    requireProjectRole: (required: string) => (req: any, _res: any, next: any) => {
      const role = String(req.headers['x-role'] || 'OWNER');
      if (required !== 'MEMBER' && role !== 'OWNER' && role !== required) return next(new ForbiddenError());
      return next();
    },
  };
});

import { LlmError, ProviderLlmClient, type LlmJsonClient } from '../src/modules/picoc-wizard/picoc-llm.client.js';
import {
  buildSuggestionPrompt,
  PicocSuggestionService,
  sanitizeSuggestions,
} from '../src/modules/picoc-wizard/picoc-suggestion.service.js';
import { picocSuggestionRequestSchema } from '../src/modules/picoc-wizard/picoc-suggestion.schemas.js';
import { createPicocSuggestionRoutes } from '../src/modules/picoc-wizard/picoc-suggestion.routes.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

const baseBody = {
  component: 'intervention',
  context: {
    topic: 'Byzantine-robust asynchronous federated learning',
    description: 'Heterogeneous edge systems',
    reviewType: 'mapping',
    researchField: { topic: 'Federated learning', field: 'Computer Science' },
    keywords: [
      { label: 'Edge computing', origin: 'openalex' },
      { label: 'Byzantine fault tolerance', origin: 'openalex' },
      { label: 'My own keyword', origin: 'user' },
    ],
    confirmed: { context: ['Intermittent connectivity'], population: ['Edge devices'], intervention: ['Robust aggregation'] },
  },
};

const parse = (body: unknown) => picocSuggestionRequestSchema.parse(body);

const aiItems = (count: number) => Array.from({ length: count }, (_, index) => ({
  label: `Method ${String.fromCharCode(65 + index)}`,
  synonyms: [],
  rationale: 'Relevant to the confirmed context.',
  confidence: 'medium',
}));

function setup(llm: LlmJsonClient) {
  const logs: Array<Record<string, unknown>> = [];
  const service = new PicocSuggestionService(llm, { record: async (_projectId, entry) => { logs.push(entry); } });
  const app = express();
  app.use(express.json());
  app.use('/projects/:projectId/picoc-wizard', createPicocSuggestionRoutes(service));
  app.use(errorHandler);
  return { app, logs };
}

describe('suggestion prompt (T-06)', () => {
  it('includes earlier confirmed selections and the dependency rule, and contains no personal data', () => {
    const prompt = buildSuggestionPrompt(parse(baseBody));
    expect(prompt).toContain('INTERVENTION');
    expect(prompt).toContain('context: Intermittent connectivity');
    expect(prompt).toContain('connectivity constraint in Context');
    expect(prompt).toContain('NEVER mention paper titles, authors, DOIs');
    expect(prompt).toContain('Do not repeat or rephrase any of these terms: Robust aggregation');
    expect(prompt).not.toMatch(/owner@example\.com|Owner Name|owner-1/);
  });

  it('distinguishes Population, Context, Outcome and Intervention in the instructions', () => {
    expect(buildSuggestionPrompt(parse({ ...baseBody, component: 'population' }))).toMatch(/subjects or objects being studied/);
    expect(buildSuggestionPrompt(parse({ ...baseBody, component: 'context' }))).toMatch(/environment, setting/);
    expect(buildSuggestionPrompt(parse({ ...baseBody, component: 'outcome' }))).toMatch(/measured or reported/);
  });
});

describe('sanitizeSuggestions', () => {
  it('drops invalid items, fabricated citations, and already-confirmed terms; merges synonyms; caps at 8', () => {
    const raw = {
      suggestions: [
        { label: 'Staleness-aware aggregation', synonyms: ['Staleness aware weighting'], rationale: 'Addresses intermittent connectivity from Context.', confidence: 'high' },
        { label: 'staleness aware weighting', synonyms: ['Age-weighted updates'], rationale: 'Same idea.' },
        { label: 'robust aggregations', rationale: 'Already confirmed (plural form).' },
        { label: 'Krum', rationale: 'Proposed by Blanchard et al. in 2017.' },
        { label: 'Median aggregation', rationale: 'See https://doi.org/10.1000/xyz' },
        { label: 'Trimmed mean', rationale: 'Popular (2018).' },
        { label: 'x', rationale: 'too short' },
        { label: 'No rationale' },
        ...aiItems(10),
      ],
    };
    const result = sanitizeSuggestions(raw, parse(baseBody));

    expect(result).toHaveLength(8);
    expect(result[0]).toMatchObject({
      conceptId: 'intervention:staleness-aware-aggregation',
      label: 'Staleness-aware aggregation',
      synonyms: ['Staleness aware weighting', 'Age-weighted updates'],
      sourceType: 'ai',
      evidenceRefs: [],
      selectionStatus: 'suggested',
      confidence: 'high',
    });
    const labels = result.map((item) => item.label);
    expect(labels).not.toContain('robust aggregations');
    expect(labels).not.toEqual(expect.arrayContaining(['Krum', 'Median aggregation', 'Trimmed mean']));
  });

  it('never lets a DOI, URL, or author citation through across 20 sampled model outputs', () => {
    const fabricated = [
      'As shown in 10.1145/3133956.3133982', 'Smith et al. demonstrate this', 'Described at www.example.org',
      'Introduced in (2019)', 'see http://arxiv.org/abs/1', 'Reported by Li (2020a)',
    ];
    for (let sample = 0; sample < 20; sample += 1) {
      const raw = {
        suggestions: [
          ...aiItems(4),
          { label: `Suspicious ${sample}`, rationale: fabricated[sample % fabricated.length] },
          { label: `Alias carrier ${sample}`, synonyms: [fabricated[(sample + 1) % fabricated.length]], rationale: 'Plain text.' },
        ],
      };
      const output = JSON.stringify(sanitizeSuggestions(raw, parse(baseBody)));
      expect(output).not.toMatch(/10\.\d{4,}|https?:|www\.|et al|\(\s*(19|20)\d{2}/i);
    }
  });

  it('returns nothing for malformed responses', () => {
    expect(sanitizeSuggestions('not json', parse(baseBody))).toEqual([]);
    expect(sanitizeSuggestions({ items: [] }, parse(baseBody))).toEqual([]);
  });
});

describe('POST /picoc-wizard/suggestions', () => {
  it('returns 5–8 AI suggestions with rationale and records provenance without the description', async () => {
    const { app, logs } = setup({ model: 'gemini-test', generateJson: async () => ({ suggestions: aiItems(6) }) });
    const response = await request(app).post('/projects/p1/picoc-wizard/suggestions').send(baseBody);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ component: 'intervention', source: 'ai', fallbackReason: null, model: 'gemini-test', promptVersion: 'picoc-suggest-v1' });
    expect(response.body.data.suggestions).toHaveLength(6);
    expect(response.body.data.suggestions.every((item: any) => item.rationale && item.evidenceRefs.length === 0)).toBe(true);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ component: 'intervention', model: 'gemini-test', actorId: 'owner-1' });
    expect(JSON.stringify(logs[0])).not.toContain('Heterogeneous edge systems');
  });

  it.each([
    ['timeout', new LlmError('AI_TIMEOUT', 'timeout'), 'AI_TIMEOUT'],
    ['missing key', new LlmError('AI_NOT_CONFIGURED', 'no key'), 'AI_NOT_CONFIGURED'],
    ['unexpected error', new Error('boom'), 'AI_UNAVAILABLE'],
  ])('falls back to OpenAlex keywords on %s (T-07)', async (_name, error, reason) => {
    const { app } = setup({ model: 'm', generateJson: async () => { throw error; } });
    const response = await request(app).post('/projects/p1/picoc-wizard/suggestions').send(baseBody);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ source: 'openalex_fallback', fallbackReason: reason, model: null, selectionsToReview: [] });
    expect(response.body.data.suggestions.map((item: any) => [item.label, item.sourceType])).toEqual([
      ['Edge computing', 'openalex'],
      ['Byzantine fault tolerance', 'openalex'],
    ]);
  });

  it('falls back when every AI item is rejected by validation', async () => {
    const { app } = setup({ model: 'm', generateJson: async () => ({ suggestions: [{ label: 'Krum', rationale: 'Blanchard et al.' }] }) });
    const response = await request(app).post('/projects/p1/picoc-wizard/suggestions').send(baseBody);
    expect(response.body.data).toMatchObject({ source: 'openalex_fallback', fallbackReason: 'AI_INVALID_OUTPUT' });
  });

  it('flags AI selections missing from refreshed suggestions but never user-added ones (T-08)', async () => {
    const { app } = setup({
      model: 'm',
      generateJson: async () => ({ suggestions: [{ label: 'Staleness-aware aggregation', rationale: 'Fits.' }, ...aiItems(4)] }),
    });
    const body = {
      ...baseBody,
      currentSelections: [
        { id: 'kept', label: 'staleness aware aggregation', origin: 'ai' },
        { id: 'gone', label: 'Gradient clipping', origin: 'ai' },
        { id: 'custom', label: 'My custom method', origin: 'user' },
      ],
    };
    const refreshed = await request(app).post('/projects/p1/picoc-wizard/suggestions').send(body);
    expect(refreshed.body.data.selectionsToReview).toEqual(['gone']);

    const more = await request(app).post('/projects/p1/picoc-wizard/suggestions').send({ ...body, mode: 'more', exclude: ['Method A'] });
    expect(more.body.data.selectionsToReview).toEqual([]);
    expect(more.body.data.suggestions.map((item: any) => item.label)).not.toContain('Method A');
  });

  it('validates the request and is OWNER-only', async () => {
    const llm = { model: 'm', generateJson: vi.fn(async () => ({ suggestions: aiItems(5) })) };
    const { app } = setup(llm);
    const invalid = await request(app).post('/projects/p1/picoc-wizard/suggestions').send({ ...baseBody, component: 'question_type' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('PICOC_WIZARD_INVALID_SUGGESTION_REQUEST');
    const reviewer = await request(app).post('/projects/p1/picoc-wizard/suggestions').set('x-role', 'REVIEWER').send(baseBody);
    expect(reviewer.status).toBe(403);
    expect(llm.generateJson).not.toHaveBeenCalled();
  });
});

describe('ProviderLlmClient', () => {
  it('routes requests through OpenRouter with its dedicated key and privacy controls', async () => {
    const post = vi.fn(async () => ({ data: { choices: [{ message: { content: '{"suggestions":[]}' } }] } }));
    const previousKey = env.OPENROUTER_API_KEY;
    env.OPENROUTER_API_KEY = 'router-test-key';
    try {
      const client = new ProviderLlmClient({ model: 'openai/gpt-5-mini', post });
      await client.generateJson('prompt');
      const [url, body, options] = post.mock.calls[0] as unknown as [string, Record<string, unknown>, { headers: Record<string, string>; timeout: number }];
      expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
      expect(body).toMatchObject({
        model: 'openai/gpt-5-mini',
        response_format: { type: 'json_object' },
        provider: { require_parameters: true, data_collection: 'deny' },
      });
      expect(options.headers.Authorization).toBe('Bearer router-test-key');
    } finally {
      env.OPENROUTER_API_KEY = previousKey;
    }
  });

  it('retries overloaded OpenRouter requests (429/5xx) and reports the final HTTP status without the key', async () => {
    const overloaded = () => new AxiosError('fail', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 503, data: { error: { code: 503, message: 'Provider temporarily unavailable', metadata: { failed_routing_step: 'Filter by data policy', ineligibility_reasons: [{ reason: 'data_policy' }] } } }, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
    });
    const sleep = vi.fn(async () => {});
    const recovering = vi.fn()
      .mockRejectedValueOnce(overloaded())
      .mockResolvedValueOnce({ data: { choices: [{ message: { content: '{"suggestions":[]}' } }] } });
    await expect(new ProviderLlmClient({ apiKey: 'router-test-key', model: 'test-model', post: recovering, sleep }).generateJson('p')).resolves.toEqual({ suggestions: [] });
    expect(sleep).toHaveBeenCalledWith(1000);

    const alwaysDown = vi.fn(async () => { throw overloaded(); });
    const failure = new ProviderLlmClient({ apiKey: 'router-test-key', model: 'test-model', post: alwaysDown, sleep }).generateJson('p');
    await expect(failure).rejects.toMatchObject({
      code: 'AI_UNAVAILABLE',
      message: 'OpenRouter request failed (HTTP 503)',
      status: 503,
      providerCode: '503',
      transportCode: 'ERR_BAD_RESPONSE',
      providerMessage: 'Provider temporarily unavailable',
      routingFailureStep: 'Filter by data policy',
      routingReasons: ['data_policy'],
    });
    expect(alwaysDown).toHaveBeenCalledTimes(3);
  });

  it('reports missing configuration and invalid JSON as typed errors', async () => {
    await expect(new ProviderLlmClient({ apiKey: '', post: vi.fn() }).generateJson('p')).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' });
    const post = vi.fn(async () => ({ data: { choices: [{ message: { content: 'not json' } }] } }));
    await expect(new ProviderLlmClient({ apiKey: 'router-test-key', post }).generateJson('p')).rejects.toMatchObject({ code: 'AI_INVALID_OUTPUT' });
  });
});
describe('PICOC suggestion fallback logging', () => {
  const SECRET = 'sk-test-secret-key-123';

  function axiosFailure(status?: number) {
    const config = {
      headers: new AxiosHeaders({ Authorization: `Bearer ${SECRET}` }),
      data: JSON.stringify({ prompt: baseBody.context.topic, description: baseBody.context.description }),
      url: `https://openrouter.ai/api/v1/chat/completions?key=${SECRET}`,
    };
    return status
      ? new AxiosError('Request failed', 'ERR_BAD_REQUEST', config as never, undefined, {
        status, data: { error: { message: `quota for ${SECRET}` } }, statusText: '', headers: {}, config: config as never,
      })
      : new AxiosError('socket hang up', 'ECONNRESET', config as never);
  }

  function setupWithLogger(llm: LlmJsonClient) {
    const records: Array<{ level: string; fields: Record<string, unknown>; message: string }> = [];
    const service = new PicocSuggestionService(llm, { record: async () => {} }, () => new Date(), {
      info: (fields, message) => records.push({ level: 'info', fields, message }),
      warn: (fields, message) => records.push({ level: 'warn', fields, message }),
    });
    return { service, records };
  }

  const providerClient = (failure: unknown) => new ProviderLlmClient({
    apiKey: SECRET, model: 'test-model', maxRetries: 0, post: async () => { throw failure; },
  });

  it('logs the fallback reason with the provider HTTP status (429) and still falls back to OpenAlex', async () => {
    const { service, records } = setupWithLogger(providerClient(axiosFailure(429)));
    const response = await service.suggest('p1', 'owner-1', baseBody);

    expect(response).toMatchObject({ source: 'openalex_fallback', fallbackReason: 'AI_UNAVAILABLE' });
    expect(response.suggestions.map((item) => item.sourceType)).toEqual(['openalex', 'openalex']);
    expect(records).toEqual([expect.objectContaining({
      level: 'warn',
      message: 'PICOC suggestions generated',
      fields: expect.objectContaining({
        fallbackReason: 'AI_UNAVAILABLE',
        aiError: 'OpenRouter request failed (HTTP 429)',
        providerStatus: 429,
      }),
    })]);
  });

  it('logs a failure without an HTTP status (network error) with providerStatus null', async () => {
    const { service, records } = setupWithLogger(providerClient(axiosFailure()));
    const response = await service.suggest('p1', 'owner-1', baseBody);

    expect(response.source).toBe('openalex_fallback');
    expect(records[0].fields).toMatchObject({ fallbackReason: 'AI_UNAVAILABLE', aiError: 'OpenRouter request failed', providerStatus: null });
  });

  it('describes unexpected client errors by name only and logs no AI error fields on success', async () => {
    const unexpected = setupWithLogger({ model: 'm', generateJson: async () => { throw new TypeError(`bad ${SECRET} ${baseBody.context.topic}`); } });
    await unexpected.service.suggest('p1', 'owner-1', baseBody);
    expect(unexpected.records[0].fields).toMatchObject({ fallbackReason: 'AI_UNAVAILABLE', aiError: 'Unexpected AI client error (TypeError)', providerStatus: null });

    const ok = setupWithLogger({ model: 'm', generateJson: async () => ({ suggestions: aiItems(5) }) });
    await ok.service.suggest('p1', 'owner-1', baseBody);
    expect(ok.records[0].level).toBe('info');
    expect(ok.records[0].fields).not.toHaveProperty('aiError');
    expect(ok.records[0].fields).not.toHaveProperty('providerStatus');
  });

  it('never logs the API key, authorization header, prompt, or research text', async () => {
    const logged: string[] = [];
    for (const failure of [axiosFailure(429), axiosFailure(503), axiosFailure(), new Error(`boom ${SECRET}`)]) {
      const { service, records } = setupWithLogger(providerClient(failure));
      await service.suggest('p1', 'owner-1', baseBody);
      logged.push(JSON.stringify(records));
    }
    const all = logged.join('\n');
    expect(all).not.toContain(SECRET);
    expect(all).not.toMatch(/Bearer|x-goog-api-key|authorization/i);
    expect(all).not.toContain(baseBody.context.topic);
    expect(all).not.toContain(baseBody.context.description);
    expect(all).not.toContain('Intermittent connectivity');
    expect(all).not.toMatch(/NEVER mention|Respond with JSON/);
  });
});
