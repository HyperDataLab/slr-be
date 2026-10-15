import axios from 'axios';
import { env } from '../../config/env.js';

export type LlmErrorCode = 'AI_NOT_CONFIGURED' | 'AI_TIMEOUT' | 'AI_UNAVAILABLE' | 'AI_INVALID_OUTPUT';

export class LlmError extends Error {
  constructor(readonly code: LlmErrorCode, message: string) {
    super(message);
    this.name = 'LlmError';
  }
}

export interface LlmJsonClient {
  readonly model: string | null;
  generateJson(prompt: string): Promise<unknown>;
}

type Provider = typeof env.AI_PROVIDER;
type HttpPost = (url: string, body: unknown, options: { headers: Record<string, string>; timeout: number }) => Promise<{ data: unknown }>;

const OPENAI_COMPATIBLE_BASE_URLS: Record<Exclude<Provider, 'gemini'>, string> = {
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

export interface ProviderLlmClientOptions {
  provider?: Provider;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  post?: HttpPost;
}

const defaultPost: HttpPost = async (url, body, options) => {
  const response = await axios.post(url, body, { ...options, maxRedirects: 0 });
  return { data: response.data };
};

function parseJsonText(text: unknown): unknown {
  if (typeof text !== 'string') throw new LlmError('AI_INVALID_OUTPUT', 'AI response did not contain text');
  // Some models wrap JSON in a Markdown fence even in JSON mode.
  const unfenced = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(unfenced);
  } catch {
    throw new LlmError('AI_INVALID_OUTPUT', 'AI response was not valid JSON');
  }
}

/** JSON-mode client over the project's configured AI_PROVIDER. The key never appears in URLs or logs. */
export class ProviderLlmClient implements LlmJsonClient {
  private readonly provider: Provider;
  private readonly apiKey: string | undefined;
  readonly model: string | null;
  private readonly timeoutMs: number;
  private readonly post: HttpPost;

  constructor(options: ProviderLlmClientOptions = {}) {
    this.provider = options.provider ?? env.AI_PROVIDER;
    this.apiKey = options.apiKey ?? env.AI_API_KEY;
    this.model = options.model ?? env.AI_MODEL;
    this.timeoutMs = options.timeoutMs ?? env.AI_SUGGESTION_TIMEOUT_MS;
    this.post = options.post ?? defaultPost;
  }

  async generateJson(prompt: string): Promise<unknown> {
    if (!this.apiKey) throw new LlmError('AI_NOT_CONFIGURED', 'AI_API_KEY is not configured');

    let data: unknown;
    try {
      if (this.provider === 'gemini') {
        ({ data } = await this.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model ?? '')}:generateContent`,
          {
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
          },
          { headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey }, timeout: this.timeoutMs },
        ));
      } else {
        ({ data } = await this.post(
          `${OPENAI_COMPATIBLE_BASE_URLS[this.provider]}/chat/completions`,
          {
            model: this.model,
            messages: [{ role: 'user', content: prompt }],
            response_format: { type: 'json_object' },
            temperature: 0.4,
          },
          { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` }, timeout: this.timeoutMs },
        ));
      }
    } catch (error) {
      const timedOut = axios.isAxiosError(error) && (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT');
      throw new LlmError(timedOut ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE', timedOut ? 'AI request timed out' : 'AI provider request failed');
    }

    const body = data as any;
    const text = this.provider === 'gemini'
      ? body?.candidates?.[0]?.content?.parts?.[0]?.text
      : body?.choices?.[0]?.message?.content;
    return parseJsonText(text);
  }
}
