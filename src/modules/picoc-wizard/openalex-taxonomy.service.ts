import axios, { type AxiosInstance } from 'axios';
import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors/app-error.js';
import { FirestoreOpenAlexTextPersistence } from './openalex-text.persistence.js';
import { createOpenAlexTextCacheKey, OpenAlexTextError, OpenAlexTextService } from './openalex-text.service.js';
import { openAlexTextTopicSchema } from './openalex-text.schemas.js';
import {
  PICOC_WIZARD_CONSENT_RETENTION_MS,
  taxonomyPageSchema,
  type PicocWizardClassification,
  type TaxonomyItem,
  type TaxonomyQuery,
  type TaxonomyLevel,
} from './openalex-taxonomy.schemas.js';

type ProviderNode = { id: string; display_name: string; description?: string | null; domain?: ProviderNode; field?: ProviderNode; subfield?: ProviderNode };
type ProviderPage = { results?: ProviderNode[]; meta?: { next_cursor?: string | null } };

export interface ConsentStore {
  record(projectId: string, record: {
    actorId: string;
    disclosureVersion: string;
    inputHash: string;
    classifierVersion: '2';
    acceptedAt: Date;
    expiresAt: Date;
  }): Promise<string>;
}

export class FirestoreConsentStore implements ConsentStore {
  constructor(private readonly firestore: Firestore = db) {}

  async record(projectId: string, record: Parameters<ConsentStore['record']>[1]): Promise<string> {
    const id = randomUUID();
    await this.firestore.collection('projects').doc(projectId).collection('picocWizardConsents').doc(id).create(record);
    return id;
  }
}

export interface OpenAlexTaxonomyServiceOptions {
  client?: AxiosInstance;
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  textService?: Pick<OpenAlexTextService, 'classify'>;
  consentStore?: ConsentStore;
  now?: () => number;
  acquireRateSlot?: () => Promise<{ granted: boolean; retryAtMs: number }>;
}

const levelToPath: Record<TaxonomyLevel, string> = {
  domain: 'domains', field: 'fields', subfield: 'subfields', topic: 'topics',
};
const levelToParentFilter: Partial<Record<TaxonomyLevel, string>> = {
  field: 'domain.id', subfield: 'field.id', topic: 'subfield.id',
};
// OpenAlex topic pages can exceed 1 MiB even though the normalized page we
// persist is small. Keep a bounded provider response limit while allowing
// those full upstream pages to be parsed.
const OPENALEX_TAXONOMY_RESPONSE_LIMIT = 4 * 1024 * 1024;
const canonicalIdPattern = /^https:\/\/openalex\.org\/(?:domains\/[1-4]|fields\/\d+|subfields\/\d+|T\d+)$/;

function providerError(error: unknown): AppError {
  if (axios.isAxiosError(error) && error.code === 'ECONNABORTED') return new AppError('OpenAlex taxonomy request timed out', 504, 'OPENALEX_TIMEOUT');
  if (axios.isAxiosError(error) && error.response?.status === 429) return new AppError('OpenAlex taxonomy is rate limited', 429, 'OPENALEX_RATE_LIMITED');
  if (axios.isAxiosError(error) && error.response && error.response.status >= 400 && error.response.status < 500) {
    return new AppError(`OpenAlex rejected the taxonomy request (HTTP ${error.response.status})`, 502, 'OPENALEX_REJECTED');
  }
  if (axios.isAxiosError(error) && error.response) {
    return new AppError(`OpenAlex taxonomy provider returned HTTP ${error.response.status}`, 502, 'TAXONOMY_PROVIDER_ERROR');
  }
  if (axios.isAxiosError(error) && !error.response) {
    const networkCode = /^[A-Z0-9_]{2,40}$/.test(error.code || '') ? error.code : 'NETWORK_ERROR';
    return new AppError(`OpenAlex taxonomy network request failed (${networkCode})`, 503, 'TAXONOMY_NETWORK_ERROR');
  }
  if (error instanceof AppError) return error;
  return new AppError('OpenAlex taxonomy is unavailable', 503, 'TAXONOMY_UNAVAILABLE');
}

function parentFor(node: ProviderNode, level: TaxonomyLevel): TaxonomyItem['parent'] {
  const parent = level === 'field' ? node.domain : level === 'subfield' ? node.field : level === 'topic' ? node.subfield : undefined;
  if (!parent || !canonicalIdPattern.test(parent.id) || !parent.display_name) return undefined;
  return { id: parent.id, label: parent.display_name, level: level === 'field' ? 'domain' : level === 'subfield' ? 'field' : 'subfield' };
}

export function normalizeClassification(result: Awaited<ReturnType<OpenAlexTextService['classify']>>, consentId: string): PicocWizardClassification {
  const topics = result.topics.map((topic) => {
    const parsed = openAlexTextTopicSchema.safeParse(topic);
    if (!parsed.success || !canonicalIdPattern.test(topic.id)) throw new AppError('OpenAlex returned an invalid topic identifier', 502, 'OPENALEX_MALFORMED_RESPONSE');
    return parsed.data;
  });
  const primaryTopic = result.primaryTopic;
  if (primaryTopic && (!openAlexTextTopicSchema.safeParse(primaryTopic).success || !canonicalIdPattern.test(primaryTopic.id))) {
    throw new AppError('OpenAlex returned an invalid primary topic identifier', 502, 'OPENALEX_MALFORMED_RESPONSE');
  }
  const seen = new Set<string>();
  const alternatives = topics.filter((topic) => {
    if (primaryTopic?.id === topic.id || seen.has(topic.id)) return false;
    seen.add(topic.id);
    return true;
  });
  return {
    classifierVersion: result.classifierVersion,
    primaryTopic,
    alternatives,
    keywords: result.keywords.map((keyword) => ({ ...keyword, provenance: 'openalex' as const })),
    providerNote: result.providerNote,
    consentId,
  };
}

export class OpenAlexTaxonomyService {
  private readonly client: AxiosInstance;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly textService: Pick<OpenAlexTextService, 'classify'>;
  private readonly consentStore: ConsentStore;
  private readonly now: () => number;
  private readonly acquireRateSlot: () => Promise<{ granted: boolean; retryAtMs: number }>;

  constructor(options: OpenAlexTaxonomyServiceOptions = {}) {
    this.client = options.client ?? axios.create({ maxContentLength: OPENALEX_TAXONOMY_RESPONSE_LIMIT, maxBodyLength: OPENALEX_TAXONOMY_RESPONSE_LIMIT, maxRedirects: 0 });
    this.baseUrl = (options.baseUrl ?? env.OPENALEX_BASE_URL).replace(/\/+$/, '');
    this.apiKey = options.apiKey ?? env.OPENALEX_API_KEY;
    this.timeoutMs = options.timeoutMs ?? env.OPENALEX_TEXT_TIMEOUT_MS;
    this.textService = options.textService ?? new OpenAlexTextService();
    this.consentStore = options.consentStore ?? new FirestoreConsentStore();
    this.now = options.now ?? Date.now;
    this.acquireRateSlot = options.acquireRateSlot ?? (() => new FirestoreOpenAlexTextPersistence().acquireRateSlot(this.now()));
  }

  async browse(query: TaxonomyQuery) {
    const params: Record<string, string | number> = { per_page: query.limit, cursor: query.cursor ?? '*' };
    if (query.search) params.search = query.search;
    if (query.parentId && levelToParentFilter[query.level]) {
      const parentNumericId = query.parentId.slice(query.parentId.lastIndexOf('/') + 1);
      params.filter = `${levelToParentFilter[query.level]}:${parentNumericId}`;
    }
    if (!this.apiKey && query.cursor) throw new AppError('OpenAlex API key is required for taxonomy pagination', 503, 'OPENALEX_CONFIGURATION');
    const slot = await this.acquireRateSlot();
    if (!slot.granted) throw new AppError('OpenAlex taxonomy is rate limited; retry shortly', 429, 'OPENALEX_RATE_LIMITED');
    try {
      const response = await this.client.get<ProviderPage>(`${this.baseUrl}/${levelToPath[query.level]}`, {
        params: { ...params, ...(this.apiKey ? { api_key: this.apiKey } : {}) },
        timeout: this.timeoutMs,
        maxContentLength: OPENALEX_TAXONOMY_RESPONSE_LIMIT,
        maxBodyLength: OPENALEX_TAXONOMY_RESPONSE_LIMIT,
        maxRedirects: 0,
      });
      if (!Array.isArray(response.data?.results) || response.data.results.length > query.limit) throw new AppError('OpenAlex returned an invalid taxonomy page', 502, 'OPENALEX_MALFORMED_RESPONSE');
      const items = response.data.results.map((node): TaxonomyItem => {
        if (!node || typeof node.id !== 'string' || !canonicalIdPattern.test(node.id) || typeof node.display_name !== 'string' || node.display_name.length > 500) {
          throw new AppError('OpenAlex returned an invalid taxonomy item', 502, 'OPENALEX_MALFORMED_RESPONSE');
        }
        return {
          id: node.id,
          label: node.display_name,
          level: query.level,
          ...(parentFor(node, query.level) ? { parent: parentFor(node, query.level) } : {}),
          ...(typeof node.description === 'string' && node.description.length <= 2000 ? { description: node.description } : {}),
        };
      });
      const page = taxonomyPageSchema.parse({ items, nextCursor: response.data.meta?.next_cursor ?? null });
      if (Buffer.byteLength(JSON.stringify(page), 'utf8') > 256 * 1024) throw new AppError('OpenAlex taxonomy page exceeded its size limit', 502, 'OPENALEX_MALFORMED_RESPONSE');
      return page;
    } catch (error) {
      throw providerError(error);
    }
  }

  async classify(projectId: string, actorId: string, input: {
    title: string; abstract: string; consent: { accepted: true; disclosureVersion: 'openalex-2026-10' };
  }): Promise<PicocWizardClassification> {
    const acceptedAt = new Date(this.now());
    const normalizedTitle = input.title.trim().replace(/\s+/g, ' ');
    const normalizedAbstract = input.abstract.trim().replace(/\s+/g, ' ');
    const inputHash = createOpenAlexTextCacheKey(normalizedTitle, normalizedAbstract, '2');
    let consentId: string;
    try {
      consentId = await this.consentStore.record(projectId, {
        actorId,
        disclosureVersion: input.consent.disclosureVersion,
        inputHash,
        classifierVersion: '2',
        acceptedAt,
        expiresAt: new Date(acceptedAt.getTime() + PICOC_WIZARD_CONSENT_RETENTION_MS),
      });
    } catch {
      throw new AppError('Consent evidence could not be recorded; classification was not requested', 503, 'CONSENT_EVIDENCE_UNAVAILABLE');
    }
    let result: Awaited<ReturnType<OpenAlexTextService['classify']>>;
    try {
      result = await this.textService.classify({ title: input.title, abstract: input.abstract });
    } catch (error) {
      if (!(error instanceof OpenAlexTextError)) throw error;
      const status = error.code === 'OPENALEX_INVALID_INPUT' ? 400
        : error.code === 'OPENALEX_RATE_LIMITED' ? 429
          : error.code === 'OPENALEX_TIMEOUT' ? 504
            : error.code === 'OPENALEX_CONFIGURATION' || error.code === 'OPENALEX_RATE_LIMITER_UNAVAILABLE' ? 503
              : 502;
      const messages: Record<string, string> = {
        OPENALEX_INVALID_INPUT: 'Title and abstract are invalid for classification',
        OPENALEX_CONFIGURATION: 'OpenAlex classification is not configured',
        OPENALEX_RATE_LIMITED: 'OpenAlex classification is rate limited',
        OPENALEX_RATE_LIMITER_UNAVAILABLE: 'OpenAlex classification is temporarily unavailable',
        OPENALEX_TIMEOUT: 'OpenAlex classification timed out',
        OPENALEX_UNAVAILABLE: 'OpenAlex classification is unavailable',
        OPENALEX_REJECTED: 'OpenAlex rejected the classification request',
        OPENALEX_MALFORMED_RESPONSE: 'OpenAlex returned an invalid classification response',
      };
      throw new AppError(messages[error.code], status, error.code);
    }
    return normalizeClassification(result, consentId);
  }
}
