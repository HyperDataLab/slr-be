import axios, { type AxiosResponse } from 'axios';
import { createHash } from 'node:crypto';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import {
  normalizeOpenAlexTextResult,
  normalizeOpenAlexInputText,
  OPENALEX_TEXT_CLASSIFIER_VERSION,
  openAlexTextInputSchema,
  type OpenAlexTextInput,
  type OpenAlexTextResult,
} from './openalex-text.schemas.js';
import {
  FirestoreOpenAlexTextPersistence,
  type OpenAlexRateSlot,
  type OpenAlexTextPersistence,
} from './openalex-text.persistence.js';

const logger = createLogger('OPENALEX_TEXT');
const isRetryableProviderStatus = (status: number) => status === 429 || (status >= 500 && status <= 599);

export type OpenAlexTextErrorCode =
  | 'OPENALEX_INVALID_INPUT'
  | 'OPENALEX_CONFIGURATION'
  | 'OPENALEX_RATE_LIMITED'
  | 'OPENALEX_RATE_LIMITER_UNAVAILABLE'
  | 'OPENALEX_TIMEOUT'
  | 'OPENALEX_UNAVAILABLE'
  | 'OPENALEX_REJECTED'
  | 'OPENALEX_MALFORMED_RESPONSE';

export class OpenAlexTextError extends Error {
  constructor(
    readonly code: OpenAlexTextErrorCode,
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'OpenAlexTextError';
  }
}

interface OpenAlexProviderResponse {
  data: unknown;
  status: number;
  headers: Record<string, unknown>;
}

export type OpenAlexTextPost = (
  url: string,
  body: { title: string; abstract?: string },
  options: {
    headers: Record<string, string>;
    timeout: number;
    maxContentLength: number;
    maxBodyLength: number;
    maxRedirects: number;
    validateStatus: () => boolean;
  },
) => Promise<OpenAlexProviderResponse>;

export interface OpenAlexTextLogger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
}

export interface OpenAlexTextServiceOptions {
  persistence?: OpenAlexTextPersistence;
  post?: OpenAlexTextPost;
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxWaitMs?: number;
  maxRetries?: number;
  dailyRequestBudget?: number;
  budgetWarnRatio?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  logger?: OpenAlexTextLogger;
}

const defaultPost: OpenAlexTextPost = async (url, body, options) => {
  const response: AxiosResponse<unknown> = await axios.post(url, body, options);
  return { data: response.data, status: response.status, headers: response.headers as Record<string, unknown> };
};

const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function normalizeText(value: string): string {
  return normalizeOpenAlexInputText(value);
}

export function createOpenAlexTextCacheKey(
  title: string,
  abstract: string | undefined,
  classifierVersion = OPENALEX_TEXT_CLASSIFIER_VERSION,
): string {
  const normalizedInput = JSON.stringify([title, abstract ?? '', classifierVersion]);
  return createHash('sha256').update(normalizedInput, 'utf8').digest('hex');
}

function retryAfterMs(value: unknown, nowMs: number): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const input = String(value).trim();
  if (!input) return undefined;
  if (/^\d+$/.test(input)) {
    const seconds = Number(input);
    return Number.isSafeInteger(seconds) ? seconds * 1000 : undefined;
  }
  if (!/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(input)) {
    return undefined;
  }
  const dateMs = Date.parse(input);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - nowMs) : undefined;
}

function stringHeader(headers: Record<string, unknown>, name: string): string | undefined {
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (typeof value === 'string' || typeof value === 'number') return String(value).slice(0, 100);
  return undefined;
}

function isTimeout(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  return error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' || /timeout/i.test(error.message);
}

export class OpenAlexTextService {
  private readonly persistence: OpenAlexTextPersistence;
  private readonly post: OpenAlexTextPost;
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxWaitMs: number;
  private readonly maxRetries: number;
  private readonly dailyRequestBudget: number | undefined;
  private readonly budgetWarnRatio: number;
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly logger: OpenAlexTextLogger;

  constructor(options: OpenAlexTextServiceOptions = {}) {
    this.persistence = options.persistence ?? new FirestoreOpenAlexTextPersistence();
    this.post = options.post ?? defaultPost;
    this.apiKey = options.apiKey ?? env.OPENALEX_API_KEY;
    this.baseUrl = (options.baseUrl ?? env.OPENALEX_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? env.OPENALEX_TEXT_TIMEOUT_MS;
    this.maxWaitMs = options.maxWaitMs ?? env.OPENALEX_TEXT_MAX_WAIT_MS;
    this.maxRetries = options.maxRetries ?? env.OPENALEX_TEXT_MAX_RETRIES;
    this.dailyRequestBudget = options.dailyRequestBudget ?? env.OPENALEX_DAILY_REQUEST_BUDGET;
    this.budgetWarnRatio = options.budgetWarnRatio ?? env.OPENALEX_BUDGET_WARN_RATIO;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? sleep;
    this.logger = options.logger ?? logger;
  }

  async classify(input: OpenAlexTextInput): Promise<OpenAlexTextResult> {
    const parsedInput = openAlexTextInputSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new OpenAlexTextError('OPENALEX_INVALID_INPUT', 'Title and abstract must total 20 to 2000 characters', false);
    }
    const title = normalizeText(parsedInput.data.title);
    const abstract = parsedInput.data.abstract === undefined ? undefined : normalizeText(parsedInput.data.abstract);
    const normalizedAbstract = abstract || undefined;
    const key = createOpenAlexTextCacheKey(title, normalizedAbstract);
    const startedAt = this.now();

    try {
      const cached = await this.persistence.getCache(key, this.now());
      if (cached) {
        this.logger.info({ status: 'CACHE', durationMs: this.now() - startedAt, cacheHit: true, retryCount: 0 }, 'OpenAlex text classification finished');
        return cached.result;
      }
    } catch {
      // Cache failure is non-fatal; the shared limiter still fails closed below.
      this.logger.warn({ durationMs: this.now() - startedAt, cacheHit: false }, 'OpenAlex text cache read failed');
    }

    if (!this.apiKey) {
      throw new OpenAlexTextError('OPENALEX_CONFIGURATION', 'OpenAlex API key is not configured', false);
    }

    const waitDeadline = this.now() + this.maxWaitMs;
    let retryCount = 0;
    let lastStatus: number | undefined;
    let rateHeaders: Record<string, string | undefined> = {};

    try {
      while (true) {
        await this.acquireRateSlot(waitDeadline);
        let response: OpenAlexProviderResponse;
        try {
          response = await this.post(`${this.baseUrl}/text?version=${OPENALEX_TEXT_CLASSIFIER_VERSION}`, {
            title,
            ...(normalizedAbstract ? { abstract: normalizedAbstract } : {}),
          }, {
            headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
            timeout: this.timeoutMs,
            maxContentLength: 1024 * 1024,
            maxBodyLength: 8192,
            maxRedirects: 0,
            validateStatus: () => true,
          });
        } catch (error) {
          const timeout = isTimeout(error);
          throw new OpenAlexTextError(
            timeout ? 'OPENALEX_TIMEOUT' : 'OPENALEX_UNAVAILABLE',
            timeout ? 'OpenAlex text request timed out' : 'OpenAlex text service is unavailable',
            true,
          );
        }

        lastStatus = response.status;
        rateHeaders = {
          limit: stringHeader(response.headers, 'x-ratelimit-limit'),
          remaining: stringHeader(response.headers, 'x-ratelimit-remaining'),
          creditsUsed: stringHeader(response.headers, 'x-ratelimit-credits-used'),
          reset: stringHeader(response.headers, 'x-ratelimit-reset'),
        };

        if (response.status >= 200 && response.status < 300) {
          let result: OpenAlexTextResult;
          try {
            result = normalizeOpenAlexTextResult(response.data);
          } catch (error) {
            throw new OpenAlexTextError('OPENALEX_MALFORMED_RESPONSE', 'OpenAlex returned an invalid classification response', false, response.status);
          }
          try {
            await this.persistence.setCache(key, result, this.now());
          } catch {
            this.logger.warn({ status: response.status, cacheHit: false, retryCount }, 'OpenAlex text cache write failed');
          }
          this.logger.info({
            status: response.status,
            durationMs: this.now() - startedAt,
            cacheHit: false,
            retryCount,
            ...rateHeaders,
          }, 'OpenAlex text classification finished');
          return result;
        }

        if (isRetryableProviderStatus(response.status) && retryCount < this.maxRetries) {
          const exponentialBackoffMs = 500 * (2 ** retryCount);
          const providerWaitMs = response.status === 429
            ? retryAfterMs(response.headers['retry-after'] ?? response.headers['Retry-After'], this.now())
            : undefined;
          const waitMs = Math.max(exponentialBackoffMs, providerWaitMs ?? 0);
          if (this.now() + waitMs > waitDeadline) {
            break;
          }
          retryCount += 1;
          await this.sleep(waitMs);
          continue;
        }
        break;
      }
    } catch (error) {
      if (error instanceof OpenAlexTextError) {
        this.logger.warn({ code: error.code, status: error.status ?? lastStatus, durationMs: this.now() - startedAt, cacheHit: false, retryCount }, 'OpenAlex text classification failed');
        throw error;
      }
      this.logger.warn({ durationMs: this.now() - startedAt, cacheHit: false, retryCount }, 'OpenAlex text rate limiter unavailable');
      throw new OpenAlexTextError('OPENALEX_RATE_LIMITER_UNAVAILABLE', 'OpenAlex shared rate limiter is unavailable', true);
    }

    const code: OpenAlexTextErrorCode = lastStatus === 429
      ? 'OPENALEX_RATE_LIMITED'
      : lastStatus !== undefined && lastStatus >= 400 && lastStatus < 500
        ? 'OPENALEX_REJECTED'
        : 'OPENALEX_UNAVAILABLE';
    const message = code === 'OPENALEX_RATE_LIMITED'
      ? 'OpenAlex rate limit was reached; retry later'
      : code === 'OPENALEX_REJECTED'
        ? 'OpenAlex rejected the text classification request'
        : 'OpenAlex text service is unavailable';
    const error = new OpenAlexTextError(code, message, code !== 'OPENALEX_REJECTED', lastStatus);
    this.logger.warn({ code, status: lastStatus, durationMs: this.now() - startedAt, cacheHit: false, retryCount, ...rateHeaders }, 'OpenAlex text classification failed');
    throw error;
  }

  /** Daily usage is logged on every outbound request; crossing the budget ratio logs a warning. */
  private checkBudget(requestsToday: number | undefined): void {
    if (requestsToday === undefined) return;
    const budget = this.dailyRequestBudget;
    if (budget !== undefined && requestsToday >= Math.ceil(budget * this.budgetWarnRatio)) {
      this.logger.warn({ requestsToday, dailyRequestBudget: budget }, requestsToday >= budget
        ? 'OpenAlex daily request budget exhausted'
        : 'OpenAlex daily request budget nearly exhausted');
    } else {
      this.logger.info({ requestsToday, dailyRequestBudget: budget ?? null }, 'OpenAlex daily usage');
    }
  }

  private async acquireRateSlot(waitDeadline: number): Promise<void> {
    while (true) {
      let slot: OpenAlexRateSlot;
      try {
        slot = await this.persistence.acquireRateSlot(this.now());
      } catch (error) {
        throw new OpenAlexTextError('OPENALEX_RATE_LIMITER_UNAVAILABLE', 'OpenAlex shared rate limiter is unavailable', true);
      }
      if (slot.granted) {
        this.checkBudget(slot.requestsToday);
        return;
      }
      const waitMs = Math.max(0, slot.retryAtMs - this.now());
      if (this.now() + waitMs > waitDeadline) {
        throw new OpenAlexTextError('OPENALEX_RATE_LIMITED', 'OpenAlex request rate limit is busy; retry later', true);
      }
      await this.sleep(waitMs);
    }
  }
}
