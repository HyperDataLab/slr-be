import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createLabResearchClient } from '../src/modules/lab-research/lab-research.client.js';
import { checkRetractionsOutputSchema } from '../src/modules/lab-research/lab-research.schemas.js';

const key = 'secret-server-key';
const response = (status: number, data: unknown, headers: Record<string, unknown> = {}) => ({ status, data, headers });
const output = { checked: 1, found: 1, retracted_count: 0, items: [{ input: 'x', doi: null, status: 'not_found' }], note: 'done', extra: true };
const makeClient = (transport: ReturnType<typeof vi.fn>, overrides: { baseUrl?: string; apiKey?: string } = {}) =>
  createLabResearchClient({ baseUrl: 'https://lab.test/', apiKey: key, timeoutMs: 20000, ...overrides, transport });

describe('lab research client', () => {
  it('parses tool output and sends the input and bearer key', async () => {
    const transport = vi.fn().mockResolvedValue(response(200, { ok: true, output }));
    const client = makeClient(transport);
    expect(client.isConfigured()).toBe(true);
    await expect(client.callTool('check_retractions', { dois: ['x'] }, checkRetractionsOutputSchema)).resolves.toEqual(output);
    expect(transport).toHaveBeenCalledWith(expect.objectContaining({ method: 'POST', url: 'https://lab.test/v1/tools/check_retractions', data: { dois: ['x'] }, headers: expect.objectContaining({ Authorization: `Bearer ${key}` }) }));
  });

  it.each([{ baseUrl: undefined }, { apiKey: undefined }])('fails closed with missing configuration', async (missing) => {
    const transport = vi.fn();
    const client = makeClient(transport, missing);
    expect(client.isConfigured()).toBe(false);
    await expect(client.listTools()).rejects.toMatchObject({ code: 'LAB_RESEARCH_NOT_CONFIGURED', retryable: false });
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([401, 403])('maps %i to unauthorized without exposing the key', async (status) => {
    const transport = vi.fn().mockResolvedValue(response(status, { ok: false, error: key }));
    await expect(makeClient(transport).listTools()).rejects.toMatchObject({ code: 'LAB_RESEARCH_UNAUTHORIZED', message: expect.not.stringContaining(key), status });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('returns the invalid input message while redacting the key', async () => {
    const transport = vi.fn().mockResolvedValue(response(400, { ok: false, error: { message: `Bad query ${key}` } }));
    await expect(makeClient(transport).callTool('x', {}, z.unknown())).rejects.toMatchObject({ code: 'LAB_RESEARCH_INVALID_INPUT', message: 'Bad query [redacted]' });
  });

  it('exposes Retry-After without retrying a rate limit', async () => {
    const transport = vi.fn().mockResolvedValue(response(429, {}, { 'Retry-After': '30' }));
    await expect(makeClient(transport).listTools()).rejects.toMatchObject({ code: 'LAB_RESEARCH_RATE_LIMITED', retryAfterSeconds: 30 });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('retries a 502 once', async () => {
    const transport = vi.fn().mockResolvedValueOnce(response(502, {})).mockResolvedValueOnce(response(200, { ok: true, output: 5 }));
    await expect(makeClient(transport).callTool('x', {}, z.number())).resolves.toBe(5);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('maps timeout and network failures without exposing transport errors', async () => {
    const transport = vi.fn().mockRejectedValue(Object.assign(new Error(key), { code: 'ETIMEDOUT' }));
    await expect(makeClient(transport).listTools()).rejects.toMatchObject({ code: 'LAB_RESEARCH_TIMEOUT', message: expect.not.stringContaining(key) });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it.each([{ ok: true }, { ok: true, output: 'wrong' }, 'invalid'])('rejects malformed responses', async (body) => {
    const transport = vi.fn().mockResolvedValue(response(200, body));
    await expect(makeClient(transport).callTool('x', {}, z.number())).rejects.toMatchObject({ code: 'LAB_RESEARCH_MALFORMED_RESPONSE' });
  });

  it('lists tools with GET', async () => {
    const transport = vi.fn().mockResolvedValue(response(200, { tools: ['x'] }));
    await expect(makeClient(transport).listTools()).resolves.toEqual({ tools: ['x'] });
    expect(transport).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET', url: 'https://lab.test/v1/tools' }));
  });
});
