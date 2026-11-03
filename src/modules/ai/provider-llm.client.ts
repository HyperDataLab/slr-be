import axios from 'axios';
import { env } from '../../config/env.js';

export type LlmErrorCode = 'AI_NOT_CONFIGURED' | 'AI_TIMEOUT' | 'AI_UNAVAILABLE' | 'AI_INVALID_OUTPUT';

export class LlmError extends Error {
  /** `status` is the provider's HTTP status when one was received; messages never contain keys or prompts. */
  constructor(readonly code: LlmErrorCode, message: string, readonly status?: number) {
    super(message);
    this.name = 'LlmError';
  }
}

export interface LlmJsonClient {
  readonly model: string | null;
  generateJson(prompt: string, options?: { maxOutputTokens?: number; maxRetries?: number; temperature?: number; thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high' }): Promise<unknown>;
}

type Provider = typeof env.AI_PROVIDER;
type HttpPost = (url: string, body: unknown, options: { headers: Record<string, string>; timeout: number }) => Promise<{ data: unknown }>;

const OPENAI_COMPATIBLE_BASE_URLS: Record<Exclude<Provider, 'gemini' | 'ollama'>, string> = {
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

export const getProviderApiKey = (provider: Provider = env.AI_PROVIDER): string | undefined =>
  provider === 'ollama' ? env.OLLAMA_API_KEY : env.AI_API_KEY;

export const isLocalOllamaEndpoint = (baseUrl = env.OLLAMA_BASE_URL): boolean => {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    return hostname === 'localhost'
      || hostname === '127.0.0.1'
      || hostname === '::1'
      || hostname === 'host.docker.internal'
      || hostname.endsWith('.localhost');
  } catch {
    return false;
  }
};

export const isProviderConfigured = (
  provider: Provider = env.AI_PROVIDER,
  apiKey: string | undefined = getProviderApiKey(provider),
): boolean => provider === 'ollama'
  ? Boolean(apiKey) || isLocalOllamaEndpoint()
  : Boolean(apiKey);

export interface ProviderLlmClientOptions {
  provider?: Provider;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  post?: HttpPost;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
}

const isRetryableStatus = (status: number | undefined) => status === 429 || (status !== undefined && status >= 500);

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
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: ProviderLlmClientOptions = {}) {
    this.provider = options.provider ?? env.AI_PROVIDER;
    this.apiKey = options.apiKey ?? getProviderApiKey(this.provider);
    this.model = options.model ?? env.AI_MODEL;
    this.timeoutMs = options.timeoutMs ?? env.AI_SUGGESTION_TIMEOUT_MS;
    this.post = options.post ?? defaultPost;
    this.maxRetries = options.maxRetries ?? 2;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async generateJson(prompt: string, options: { maxOutputTokens?: number; maxRetries?: number; temperature?: number; thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high' } = {}): Promise<unknown> {
    if (!isProviderConfigured(this.provider, this.apiKey)) {
      throw new LlmError('AI_NOT_CONFIGURED', this.provider === 'ollama' ? 'Ollama is not configured' : 'AI_API_KEY is not configured');
    }

    let data: unknown;
    for (let attempt = 0; ; attempt += 1) {
      try {
        data = await this.send(prompt, options);
        break;
      } catch (error) {
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        const timedOut = axios.isAxiosError(error) && (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT');
        // Overloaded/rate-limited providers (e.g. Gemini 503 "high demand") usually recover within seconds.
        const retryLimit = options.maxRetries ?? this.maxRetries;
        if (!timedOut && isRetryableStatus(status) && attempt < retryLimit) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new LlmError(
          timedOut ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE',
          timedOut ? 'AI request timed out' : `AI provider request failed${status ? ` (HTTP ${status})` : ''}`,
          status,
        );
      }
    }

    const body = data as any;
    const text = this.provider === 'gemini'
      ? body?.candidates?.[0]?.content?.parts?.[0]?.text
      : body?.choices?.[0]?.message?.content;
    return parseJsonText(text);
  }

  private async send(prompt: string, options: { maxOutputTokens?: number; temperature?: number; thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high' } = {}): Promise<unknown> {
    if (this.provider === 'gemini') {
      const apiKey = this.apiKey!;
      const { data } = await this.post(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model ?? '')}:generateContent`,
        {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: options.temperature ?? 0.4, ...(options.maxOutputTokens ? { maxOutputTokens: options.maxOutputTokens } : {}), ...(options.thinkingLevel ? { thinkingConfig: { thinkingLevel: options.thinkingLevel } } : {}) },
        },
        { headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, timeout: this.timeoutMs },
      );
      return data;
    }
    const baseUrl = this.provider === 'ollama'
      ? (env.OLLAMA_BASE_URL ?? 'https://ollama.com/v1')
      : OPENAI_COMPATIBLE_BASE_URLS[this.provider];
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    const { data } = await this.post(
      `${baseUrl.replace(/\/+$/, '')}/chat/completions`,
      {
        model: this.model,
        messages: [{ role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
        temperature: options.temperature ?? 0.4,
        ...(options.maxOutputTokens ? { max_tokens: options.maxOutputTokens } : {}),
      },
      { headers, timeout: this.timeoutMs },
    );
    return data;
  }
}
