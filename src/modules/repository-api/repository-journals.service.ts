import axios from 'axios';
import { createHash } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { AppError, BadRequestError } from '../../shared/errors/app-error.js';
import { cacheService } from '../../shared/cache/cache.service.js';
import type { JournalSearchQuery } from './repository-api.schemas.js';

type OpenAlexSource = {
  id?: string;
  display_name?: string;
  type?: string;
  issn_l?: string | null;
  issn?: string[] | null;
  host_organization_name?: string | null;
  host_organization?: string | null;
  country_code?: string | null;
  is_oa?: boolean | null;
  is_in_doaj?: boolean | null;
  works_count?: number | null;
  cited_by_count?: number | null;
  homepage_url?: string | null;
  updated_date?: string | null;
  ids?: { issn?: string[] | null; issn_l?: string | null };
};

type OpenAlexSourcePage = { results?: OpenAlexSource[]; meta?: { next_cursor?: string | null } };
type CrossrefJournal = { title?: string[]; publisher?: string; ISSN?: string[] };
type StoredJournal = {
  crossrefMetadata?: { title?: string; publisher?: string; issns?: string[] } | null;
  crossrefCheckedAt?: Date | { toMillis?: () => number } | null;
  lastFetchedAt?: Date | { toMillis?: () => number } | null;
  createdAt?: Date;
};

const logger = createLogger('REPOSITORY_JOURNALS');
const JOURNAL_COLLECTION = 'repositoryJournals';
const SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CROSSREF_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OPENALEX_TIMEOUT_MS = 10_000;
const CROSSREF_TIMEOUT_MS = 5_000;
const CROSSREF_CONCURRENCY = 5;

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function normalizeIssn(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/[\s-]/g, '').toUpperCase();
  return /^\d{7}[\dX]$/.test(normalized) ? normalized : undefined;
}

function formatIssn(value: string): string {
  const normalized = normalizeIssn(value)!;
  return `${normalized.slice(0, 4)}-${normalized.slice(4)}`;
}

function sourceDocumentId(source: OpenAlexSource): string | undefined {
  const id = source.id?.replace(/^https?:\/\/openalex\.org\//i, '').replace(/\/$/, '');
  return id && /^S[A-Za-z0-9]+$/.test(id) ? id : undefined;
}

function queryFingerprint(query: Pick<JournalSearchQuery, 'search' | 'limit'>): string {
  return hash(JSON.stringify([(query.search || '').trim().toLocaleLowerCase(), query.limit]));
}

function encodeCursor(fingerprint: string, cursor: string): string {
  return Buffer.from(JSON.stringify({ fingerprint, cursor }), 'utf8').toString('base64url');
}

function decodeCursor(value: string | undefined, fingerprint: string): string {
  if (!value) return '*';
  try {
    const decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { fingerprint?: unknown; cursor?: unknown };
    if (decoded.fingerprint !== fingerprint || typeof decoded.cursor !== 'string' || !decoded.cursor) throw new Error('invalid cursor');
    return decoded.cursor;
  } catch {
    throw new BadRequestError('cursor is invalid or belongs to a different journal search', 'INVALID_JOURNAL_CURSOR');
  }
}

function timestampMillis(value: StoredJournal['crossrefCheckedAt'] | StoredJournal['lastFetchedAt']): number {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  return 0;
}

async function enrichCrossref(source: OpenAlexSource): Promise<{ metadata: { title?: string; publisher?: string; issns?: string[] } | null; checkedAt?: Date }> {
  const rawIssns = [source.ids?.issn_l, source.issn_l, ...(source.ids?.issn || []), ...(source.issn || [])];
  const issn = rawIssns.map(normalizeIssn).find(Boolean);
  if (!issn) return { metadata: null, checkedAt: new Date() };

  try {
    const response = await axios.get<{ message?: CrossrefJournal }>(
      `${env.CROSSREF_BASE_URL.replace(/\/+$/, '')}/journals/${encodeURIComponent(formatIssn(issn))}`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': env.CROSSREF_MAILTO ? `SLR System (mailto:${env.CROSSREF_MAILTO})` : 'SLR System',
        },
        timeout: CROSSREF_TIMEOUT_MS,
        validateStatus: (status) => status === 200 || status === 404,
      },
    );
    if (response.status === 404) return { metadata: null, checkedAt: new Date() };
    const message = response.data.message;
    if (!message) return { metadata: null, checkedAt: new Date() };
    return {
      metadata: {
        title: message.title?.find((title) => title.trim())?.trim(),
        publisher: message.publisher?.trim() || undefined,
        issns: message.ISSN?.map(normalizeIssn).filter((value): value is string => Boolean(value)).map(formatIssn),
      },
      checkedAt: new Date(),
    };
  } catch (error) {
    const status = axios.isAxiosError(error) ? error.response?.status : undefined;
    logger.warn({ openAlexId: source.id, status, code: axios.isAxiosError(error) ? error.code : undefined }, 'Crossref journal lookup failed; returning OpenAlex metadata');
    return { metadata: null };
  }
}

function normalizeJournal(source: OpenAlexSource, crossref: StoredJournal['crossrefMetadata']) {
  const openAlexId = source.id!;
  const issns = [...new Set([
    ...(source.ids?.issn || []), ...(source.issn || []), source.ids?.issn_l, source.issn_l,
    ...(crossref?.issns || []),
  ].map(normalizeIssn).filter((value): value is string => Boolean(value)))].map(formatIssn);
  const issnL = [source.ids?.issn_l, source.issn_l].map(normalizeIssn).find(Boolean);

  return {
    journalId: sourceDocumentId(source)!,
    openAlexId,
    displayName: source.display_name!.trim(),
    type: 'journal' as const,
    issnL: issnL ? formatIssn(issnL) : null,
    issns,
    publisher: source.host_organization_name?.trim() || crossref?.publisher || null,
    countryCode: source.country_code || null,
    isOpenAccess: source.is_oa ?? null,
    isInDoaj: source.is_in_doaj ?? null,
    worksCount: source.works_count ?? null,
    citedByCount: source.cited_by_count ?? null,
    homepageUrl: source.homepage_url || null,
    crossrefTitle: crossref?.title || null,
    metadataSources: crossref ? ['OPENALEX', 'CROSSREF'] : ['OPENALEX'],
    openAlexUpdatedAt: source.updated_date || null,
  };
}

class RepositoryJournalsService {
  async search(query: JournalSearchQuery) {
    const fingerprint = queryFingerprint(query);
    const pageCursor = decodeCursor(query.cursor, fingerprint);
    const isFirstPage = !query.cursor;
    const cacheKey = `repository-journals:search:${fingerprint}`;

    if (isFirstPage) {
      const cached = await cacheService.get<Awaited<ReturnType<RepositoryJournalsService['searchFromOpenAlex']>>>(cacheKey);
      if (cached) return cached;
    }

    return this.searchFromOpenAlex(query, fingerprint, pageCursor, isFirstPage, cacheKey);
  }

  private async searchFromOpenAlex(query: JournalSearchQuery, fingerprint: string, pageCursor: string, isFirstPage: boolean, cacheKey: string) {

    const params: Record<string, string | number> = {
      filter: 'type:journal',
      per_page: query.limit,
      cursor: pageCursor,
    };
    if (query.search) params.search = query.search;
    if (env.OPENALEX_API_KEY) params.api_key = env.OPENALEX_API_KEY;

    let providerPage: OpenAlexSourcePage;
    try {
      const response = await axios.get<OpenAlexSourcePage>(`${env.OPENALEX_BASE_URL.replace(/\/+$/, '')}/sources`, {
        params,
        headers: { Accept: 'application/json' },
        timeout: OPENALEX_TIMEOUT_MS,
        maxContentLength: 4 * 1024 * 1024,
      });
      providerPage = response.data;
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      const code = axios.isAxiosError(error) ? error.code : undefined;
      if (status === 429) throw new AppError('OpenAlex journal search is rate limited', 429, 'OPENALEX_RATE_LIMITED');
      if (status && status >= 400 && status < 500) throw new AppError(`OpenAlex rejected the journal search (HTTP ${status})`, 502, 'OPENALEX_JOURNAL_SEARCH_FAILED');
      logger.warn({ status, code }, 'OpenAlex journal search failed');
      throw new AppError('OpenAlex journal search is unavailable', status ? 502 : 503, 'OPENALEX_JOURNAL_SEARCH_FAILED');
    }

    const sources = (providerPage.results || []).filter((source) => sourceDocumentId(source) && source.display_name?.trim());
    const refs = sources.map((source) => db.collection(JOURNAL_COLLECTION).doc(sourceDocumentId(source)!));
    let existingDocs;
    try {
      existingDocs = refs.length ? await db.getAll(...refs) : [];
    } catch (error) {
      logger.error({ err: error }, 'Journal catalog read failed');
      throw new AppError('Journal catalog is unavailable', 503, 'JOURNAL_STORE_UNAVAILABLE');
    }

    const now = Date.now();
    const crossrefs: Array<StoredJournal['crossrefMetadata']> = new Array(sources.length).fill(null);
    const checkedAt: Array<Date | undefined> = new Array(sources.length);
    const needsCrossref: number[] = [];
    existingDocs.forEach((doc, index) => {
      const stored = doc.data() as StoredJournal | undefined;
      const checkedAtMs = timestampMillis(stored?.crossrefCheckedAt);
      if (checkedAtMs && now - checkedAtMs < CROSSREF_CACHE_TTL_MS) {
        crossrefs[index] = stored?.crossrefMetadata || null;
        checkedAt[index] = stored?.crossrefCheckedAt instanceof Date ? stored.crossrefCheckedAt : undefined;
      } else {
        needsCrossref.push(index);
      }
    });

    for (let offset = 0; offset < needsCrossref.length; offset += CROSSREF_CONCURRENCY) {
      const batch = needsCrossref.slice(offset, offset + CROSSREF_CONCURRENCY);
      const results = await Promise.all(batch.map((index) => enrichCrossref(sources[index])));
      results.forEach((result, resultIndex) => {
        const sourceIndex = batch[resultIndex];
        crossrefs[sourceIndex] = result.metadata;
        checkedAt[sourceIndex] = result.checkedAt;
      });
    }

    const journals = sources.map((source, index) => normalizeJournal(source, crossrefs[index]));
    try {
      const batch = db.batch();
      let writes = 0;
      journals.forEach((journal, index) => {
        const doc = existingDocs[index];
        const existing = doc?.exists ? doc.data() as StoredJournal & Record<string, unknown> : undefined;
        const existingSummary = existing && {
          journalId: existing.journalId, openAlexId: existing.openAlexId, displayName: existing.displayName,
          type: existing.type, issnL: existing.issnL, issns: existing.issns, publisher: existing.publisher,
          countryCode: existing.countryCode, isOpenAccess: existing.isOpenAccess, isInDoaj: existing.isInDoaj,
          worksCount: existing.worksCount, citedByCount: existing.citedByCount, homepageUrl: existing.homepageUrl,
          crossrefTitle: existing.crossrefTitle, metadataSources: existing.metadataSources, openAlexUpdatedAt: existing.openAlexUpdatedAt,
        };
        const isFresh = now - timestampMillis(existing?.lastFetchedAt) < SEARCH_CACHE_TTL_MS;
        const crossrefWasRefreshed = Boolean(checkedAt[index]);
        if (existing && isFresh && !crossrefWasRefreshed && JSON.stringify(existingSummary) === JSON.stringify(journal)) return;
        const createdAt = existing?.createdAt || new Date(now);
        const record = {
          ...journal,
          crossrefMetadata: crossrefs[index],
          crossrefCheckedAt: checkedAt[index],
          createdAt,
          lastFetchedAt: new Date(now),
          updatedAt: new Date(now),
        };
        batch.set(refs[index], record, { merge: true });
        writes += 1;
      });
      const nextCursor = providerPage.meta?.next_cursor || null;
      const page = {
        items: journals,
        page: { limit: query.limit, nextCursor: nextCursor ? encodeCursor(fingerprint, nextCursor) : null },
      };
      if (writes > 0) await batch.commit();
      if (isFirstPage) await cacheService.set(cacheKey, page, SEARCH_CACHE_TTL_MS);
      return page;
    } catch (error) {
      if (error instanceof AppError) throw error;
      logger.error({ err: error }, 'Journal catalog write failed');
      throw new AppError('Journal catalog could not be saved', 503, 'JOURNAL_STORE_UNAVAILABLE');
    }
  }
}

export const repositoryJournalsService = new RepositoryJournalsService();
