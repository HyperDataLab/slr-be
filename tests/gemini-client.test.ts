import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('axios', () => ({ default: { post: mocks.post } }));

import { generateGeminiJson } from '../src/modules/ai/gemini.client.js';

describe('generateGeminiJson', () => {
  beforeEach(() => {
    mocks.post.mockReset().mockResolvedValue({ data: {} });
  });

  it('sends the API key in a header and never in the URL', async () => {
    await generateGeminiJson('secret-key', 'gemini-test', 'Say hi');

    const [url, body, config] = mocks.post.mock.calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
    expect(url).not.toContain('secret-key');
    expect(config.headers).toEqual({ 'x-goog-api-key': 'secret-key' });
    expect(body).toEqual({
      contents: [{ parts: [{ text: 'Say hi' }] }],
      generationConfig: { responseMimeType: 'application/json' },
    });
  });

  it('encodes the model name and applies a timeout only when asked', async () => {
    await generateGeminiJson('k', 'models/odd name', 'p');
    expect(mocks.post.mock.calls[0][0]).toContain('/models/models%2Fodd%20name:generateContent');
    expect(mocks.post.mock.calls[0][2].timeout).toBeUndefined();

    await generateGeminiJson('k', 'm', 'p', { timeoutMs: 5000 });
    expect(mocks.post.mock.calls[1][2].timeout).toBe(5000);
  });
});
