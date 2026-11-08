import axios from 'axios';
import { env } from '../../config/env.js';

export type LlmErrorCode = 'AI_NOT_CONFIGURED' | 'AI_TIMEOUT' | 'AI_UNAVAILABLE' | 'AI_INVALID_OUTPUT';

export class LlmError extends Error {
  /** `status` is the gateway's HTTP status; messages never contain keys or prompts. */
  constructor(
    readonly code: LlmErrorCode,
    message: string,
    readonly status?: number,
    readonly providerCode?: string,
    readonly transportCode?: string,
    readonly providerMessage?: string,
    readonly routingFailureStep?: string,
    readonly routingReasons?: string[],
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

export interface LlmJsonClient {
  readonly model: string | null;
  generateJson(prompt: string, options?: { maxOutputTokens?: number; maxRetries?: number; temperature?: number }): Promise<unknown>;
}

type HttpPost = (url: string, body: unknown, options: { headers: Record<string, string>; timeout: number }) => Promise<{ data: unknown }>;

const OPENROUTER_CHAT_COMPLETIONS_URL = 'https://openrouter.ai/api/v1/chat/completions';

export const getProviderApiKey = (): string | undefined => env.OPENROUTER_API_KEY;
export const isProviderConfigured = (apiKey: string | undefined = getProviderApiKey()): boolean => Boolean(apiKey);

export interface ProviderLlmClientOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  post?: HttpPost;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultPost: HttpPost = async (url, body, options) => {
  const response = await axios.post(url, body, { ...options, maxRedirects: 0 });
  return { data: response.data };
};

function parseJsonText(text: unknown): unknown {
  if (typeof text !== 'string') throw new LlmError('AI_INVALID_OUTPUT', 'AI response did not contain text');
  const unfenced = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(unfenced);
  } catch {
    throw new LlmError('AI_INVALID_OUTPUT', 'AI response was not valid JSON');
  }
}

/** OpenRouter-only JSON client. The gateway key is sent only as a bearer header. */
export class ProviderLlmClient implements LlmJsonClient {
  private readonly apiKey: string | undefined;
  readonly model: string | null;
  private readonly timeoutMs: number;
  private readonly post: HttpPost;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: ProviderLlmClientOptions = {}) {
    this.apiKey = options.apiKey ?? getProviderApiKey();
    this.model = options.model ?? env.AI_MODEL;
    this.timeoutMs = options.timeoutMs ?? env.AI_SUGGESTION_TIMEOUT_MS;
    this.post = options.post ?? defaultPost;
    this.maxRetries = options.maxRetries ?? 2;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async generateJson(prompt: string, options: { maxOutputTokens?: number; maxRetries?: number; temperature?: number } = {}): Promise<unknown> {
    if (!isProviderConfigured(this.apiKey)) {
      throw new LlmError('AI_NOT_CONFIGURED', 'OpenRouter API key is not configured');
    }

    let data: unknown;
    for (let attempt = 0; ; attempt += 1) {
      try {
        data = await this.send(prompt, options);
        break;
      } catch (error) {
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        const timedOut = axios.isAxiosError(error) && (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT');
        const responseData = axios.isAxiosError(error)
          ? error.response?.data as { error?: { code?: unknown; message?: unknown; metadata?: unknown } } | undefined
          : undefined;
        const providerError = responseData?.error;
        const rawProviderCode = providerError?.code;
        const providerCode = (typeof rawProviderCode === 'string' || typeof rawProviderCode === 'number')
          && /^[A-Za-z0-9_.-]{1,80}$/.test(String(rawProviderCode))
          ? String(rawProviderCode)
          : undefined;
        const providerMessage = typeof providerError?.message === 'string'
          ? providerError.message
            .replace(/Bearer\s+[^\s,]+/gi, 'Bearer [redacted]')
            .replace(/sk-or-v1-[A-Za-z0-9_-]+/gi, '[redacted]')
            .slice(0, 300)
          : undefined;
        const metadata = providerError?.metadata && typeof providerError.metadata === 'object'
          ? providerError.metadata as Record<string, unknown>
          : undefined;
        const routingFailureStep = typeof metadata?.failed_routing_step === 'string'
          && /^[A-Za-z0-9 _.-]{1,100}$/.test(metadata.failed_routing_step)
          ? metadata.failed_routing_step
          : undefined;
        const rawReasons = metadata?.ineligibility_reasons;
        const routingReasons = Array.isArray(rawReasons)
          ? rawReasons.flatMap((item) => {
            if (!item || typeof item !== 'object') return [];
            const reason = (item as Record<string, unknown>).reason;
            return typeof reason === 'string' && /^[A-Za-z0-9 _.-]{1,100}$/.test(reason) ? [reason] : [];
          }).slice(0, 5)
          : undefined;
        const transportCode = axios.isAxiosError(error) && typeof error.code === 'string' ? error.code : undefined;
        const retryLimit = options.maxRetries ?? this.maxRetries;
        if (!timedOut && (status === 429 || (status !== undefined && status >= 500)) && attempt < retryLimit) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new LlmError(
          timedOut ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE',
          timedOut ? 'AI request timed out' : `OpenRouter request failed${status ? ` (HTTP ${status})` : ''}`,
          status,
          providerCode,
          transportCode,
          providerMessage,
          routingFailureStep,
          routingReasons,
        );
      }
    }

    const body = data as any;
    return parseJsonText(body?.choices?.[0]?.message?.content);
  }

  private async send(prompt: string, options: { maxOutputTokens?: number; temperature?: number } = {}): Promise<unknown> {
    const { data } = await this.post(
      OPENROUTER_CHAT_COMPLETIONS_URL,
      {
        model: this.model,
        messages: [{ role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.maxOutputTokens ? { max_completion_tokens: options.maxOutputTokens } : {}),
        provider: { require_parameters: true, data_collection: 'deny' },
      },
      { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` }, timeout: this.timeoutMs },
    );
    return data;
  }
}
