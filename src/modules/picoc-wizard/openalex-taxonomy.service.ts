import axios, { type AxiosResponse } from 'axios';
import { env } from '../../config/env.js';
import { BadRequestError, AppError } from '../../shared/errors/app-error.js';
import { FirestoreOpenAlexTextPersistence } from './openalex-text.persistence.js';
import type { OpenAlexTextResult } from './openalex-text.schemas.js';
import {
  getOpenAlexFilterId,
  isCanonicalTaxonomyId,
  openAlexTaxonomyProviderItemSchema,
  openAlexTaxonomyProviderResponseSchema,
  openAlexTaxonomyQuerySchema,
  type OpenAlexTaxonomyItem,
  type OpenAlexTaxonomyLevel,
  type OpenAlexTaxonomyPage,
  type OpenAlexTaxonomyQuery,
  picocWizardClassifyResultSchema,
  type PicocWizardClassifyResult,
} from './openalex-taxonomy.schemas.js';

type OpenAlexTaxonomyGet = (url: string, options: {
  params: Record<string, string | number>;
  timeout: number;
  maxContentLength: number;
  maxRedirects: number;
  validateStatus: () => boolean;
}) => Promise<Pick<AxiosResponse<unknown>, 'data' | 'status'>>;

export interface OpenAlexTaxonomyServiceOptions {
  get?: OpenAlexTaxonomyGet;
  acquireRateSlot?: (nowMs: number) => Promise<{ granted: boolean; retryAtMs: number }>;
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxWaitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const defaultGet: OpenAlexTaxonomyGet = async (url, options) => {
  const response = await axios.get<unknown>(url, options);
  return { data: response.data, status: response.status };
};

const endpointByLevel: Record<OpenAlexTaxonomyLevel, string> = {
  domain: 'domains',
  field: 'fields',
  subfield: 'subfields',
  topic: 'topics',
};

const parentFilterByLevel: Partial<Record<OpenAlexTaxonomyLevel, string>> = {
  field: 'domain.id',
  subfield: 'field.id',
  topic: 'subfield.id',
};

const parentLevelByLevel: Partial<Record<OpenAlexTaxonomyLevel, OpenAlexTaxonomyLevel>> = {
  field: 'domain',
  subfield: 'field',
  topic: 'subfield',
};

function toItem(value: unknown, level: OpenAlexTaxonomyLevel): OpenAlexTaxonomyItem {
  const parsed = openAlexTaxonomyProviderItemSchema.parse(value);
  if (!isCanonicalTaxonomyId(parsed.id, level)) throw new Error('Invalid taxonomy ID');
  const parentLevel = parentLevelByLevel[level];
  const parentRecord = level === 'field'
    ? parsed.domain
    : level === 'subfield'
      ? parsed.field
      : level === 'topic'
        ? parsed.subfield
        : undefined;
  if (parentRecord && parentLevel && !isCanonicalTaxonomyId(parentRecord.id, parentLevel)) {
    throw new Error('Invalid taxonomy parent ID');
  }
  return {
    id: parsed.id,
    label: parsed.display_name,
    level,
    ...(parsed.description === undefined ? {} : { description: parsed.description }),
    ...(parentLevel && parentRecord ? {
      parent: { id: parentRecord.id, label: parentRecord.display_name, level: parentLevel },
    } : {}),
  };
}

export class OpenAlexTaxonomyService {
  private readonly get: OpenAlexTaxonomyGet;
  private readonly acquireRateSlot: NonNullable<OpenAlexTaxonomyServiceOptions['acquireRateSlot']>;
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxWaitMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: OpenAlexTaxonomyServiceOptions = {}) {
    const sharedPersistence = new FirestoreOpenAlexTextPersistence();
    this.get = options.get ?? defaultGet;
    this.acquireRateSlot = options.acquireRateSlot ?? ((nowMs) => sharedPersistence.acquireRateSlot(nowMs));
    this.apiKey = options.apiKey ?? env.OPENALEX_API_KEY;
    this.baseUrl = (options.baseUrl ?? env.OPENALEX_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? env.OPENALEX_TEXT_TIMEOUT_MS;
    this.maxWaitMs = options.maxWaitMs ?? env.OPENALEX_TEXT_MAX_WAIT_MS;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? delay;
  }

  async browse(input: unknown): Promise<OpenAlexTaxonomyPage> {
    const parsed = openAlexTaxonomyQuerySchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestError('Invalid taxonomy query', 'PICOC_WIZARD_INVALID_TAXONOMY_QUERY');
    }
    return this.fetchPage(parsed.data);
  }

  normalizeClassification(result: OpenAlexTextResult): PicocWizardClassifyResult {
    const allTopics = [
      ...(result.primaryTopic ? [result.primaryTopic] : []),
      ...result.topics,
    ];
    for (const topic of allTopics) {
      if (!isCanonicalTaxonomyId(topic.id, 'topic')) {
        throw new AppError('OpenAlex returned an invalid topic ID', 502, 'OPENALEX_MALFORMED_RESPONSE');
      }
    }

    const primaryId = result.primaryTopic?.id;
    const seen = new Set<string>();
    const alternatives = result.topics.filter((topic) => {
      if (topic.id === primaryId || seen.has(topic.id)) return false;
      seen.add(topic.id);
      return true;
    });
    return picocWizardClassifyResultSchema.parse({
      classifierVersion: result.classifierVersion,
      primaryTopic: result.primaryTopic,
      alternatives,
      keywords: result.keywords.map((keyword) => ({ ...keyword, provenance: 'openalex' })),
      providerNote: result.providerNote,
    });
  }

  private async fetchPage(query: OpenAlexTaxonomyQuery): Promise<OpenAlexTaxonomyPage> {
    await this.reserveRateSlot();

    const params: Record<string, string | number> = {
      per_page: query.limit,
      cursor: query.cursor ?? '*',
    };
    if (query.search) params.search = query.search;
    if (query.parentId) {
      const filterName = parentFilterByLevel[query.level];
      if (!filterName) throw new BadRequestError('This taxonomy level cannot have a parent', 'PICOC_WIZARD_INVALID_TAXONOMY_PARENT');
      const parentLevel = parentLevelByLevel[query.level];
      if (!parentLevel || !isCanonicalTaxonomyId(query.parentId, parentLevel)) {
        throw new BadRequestError('Invalid parent taxonomy ID', 'PICOC_WIZARD_INVALID_TAXONOMY_PARENT');
      }
      params.filter = `${filterName}:${getOpenAlexFilterId(query.parentId)}`;
    }
    if (this.apiKey) params.api_key = this.apiKey;
    else if (query.cursor) {
      throw new AppError('OpenAlex API key is not configured for cursor continuation', 503, 'OPENALEX_CONFIGURATION');
    }

    let response: Pick<AxiosResponse<unknown>, 'data' | 'status'>;
    try {
      response = await this.get(`${this.baseUrl}/${endpointByLevel[query.level]}`, {
        params,
        timeout: this.timeoutMs,
        maxContentLength: 1024 * 1024,
        maxRedirects: 0,
        validateStatus: () => true,
      });
    } catch (error) {
      if (axios.isAxiosError(error) && (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')) {
        throw new AppError('OpenAlex taxonomy request timed out', 504, 'OPENALEX_TIMEOUT');
      }
      throw new AppError('OpenAlex taxonomy service is unavailable', 503, 'OPENALEX_UNAVAILABLE');
    }

    if (response.status === 429) throw new AppError('OpenAlex taxonomy rate limit was reached', 429, 'OPENALEX_RATE_LIMITED');
    if (response.status < 200 || response.status >= 300) {
      throw new AppError('OpenAlex rejected the taxonomy request', 502, 'OPENALEX_REJECTED');
    }

    const result = openAlexTaxonomyProviderResponseSchema.safeParse(response.data);
    if (!result.success) throw new AppError('OpenAlex returned an invalid taxonomy response', 502, 'OPENALEX_MALFORMED_RESPONSE');

    let items: OpenAlexTaxonomyItem[];
    try {
      items = result.data.results.map((row) => toItem(row, query.level));
    } catch {
      throw new AppError('OpenAlex returned an invalid taxonomy item', 502, 'OPENALEX_MALFORMED_RESPONSE');
    }

    const page = {
      items,
      nextCursor: result.data.meta?.next_cursor ?? null,
    };
    if (Buffer.byteLength(JSON.stringify(page), 'utf8') > 256 * 1024) {
      throw new AppError('OpenAlex taxonomy page exceeded the response size limit', 502, 'OPENALEX_MALFORMED_RESPONSE');
    }
    return page;
  }

  private async reserveRateSlot(): Promise<void> {
    const deadline = this.now() + this.maxWaitMs;
    while (true) {
      let slot: { granted: boolean; retryAtMs: number };
      try {
        slot = await this.acquireRateSlot(this.now());
      } catch {
        throw new AppError('OpenAlex shared rate limiter is unavailable', 503, 'OPENALEX_RATE_LIMITER_UNAVAILABLE');
      }
      if (slot.granted) return;
      const waitMs = Math.max(0, slot.retryAtMs - this.now());
      if (this.now() + waitMs > deadline) {
        throw new AppError('OpenAlex taxonomy request rate limit is busy', 429, 'OPENALEX_RATE_LIMITED');
      }
      await this.sleep(waitMs);
    }
  }
}
