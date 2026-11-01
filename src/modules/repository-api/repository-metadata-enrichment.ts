import axios from 'axios';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import type { CanonicalMetadata, ResearchWorkRecord } from '../research-repository/repository.types.js';
import { normalizeDoi, normalizeOpenAlexId } from '../research-repository/research-repository.service.js';

interface CrossrefRecord {
  DOI?: string;
  title?: string[];
  abstract?: string;
  author?: Array<{ given?: string; family?: string; name?: string; ORCID?: string; affiliation?: Array<{ name?: string }> }>;
  publisher?: string;
  'container-title'?: string[];
  ISSN?: string[];
  volume?: string;
  issue?: string;
  page?: string;
  language?: string;
  type?: string;
  URL?: string;
  subject?: string[];
  published?: { 'date-parts'?: number[][] };
  'published-print'?: { 'date-parts'?: number[][] };
  'published-online'?: { 'date-parts'?: number[][] };
  issued?: { 'date-parts'?: number[][] };
}

interface OpenAlexRecord {
  id?: string;
  doi?: string | null;
  display_name?: string;
  title?: string;
  publication_year?: number | null;
  publication_date?: string | null;
  type?: string;
  abstract_inverted_index?: Record<string, number[]> | null;
  authorships?: Array<{ author?: { display_name?: string; orcid?: string | null }; institutions?: Array<{ display_name?: string }> }>;
  primary_location?: { source?: { display_name?: string | null; issn?: string[] | null } };
  open_access?: { is_oa?: boolean; oa_url?: string | null; oa_status?: string | null };
  best_oa_location?: { landing_page_url?: string | null; pdf_url?: string | null } | null;
  primary_topic?: { id?: string; display_name?: string; domain?: { id?: string; display_name?: string }; field?: { id?: string; display_name?: string }; subfield?: { id?: string; display_name?: string } };
  topics?: Array<{ id?: string; display_name?: string; domain?: { id?: string; display_name?: string }; field?: { id?: string; display_name?: string }; subfield?: { id?: string; display_name?: string } }>;
  keywords?: Array<{ display_name?: string }>;
  ids?: { pmid?: string | null };
}

export interface EnrichmentSource {
  provider: 'CROSSREF' | 'OPENALEX';
  externalId: string;
  sourceUrl: string;
  metadata: Record<string, unknown>;
}

export interface DoiMetadataLookup {
  metadata: Partial<CanonicalMetadata>;
  classification: Partial<ResearchWorkRecord['classification']>;
  sources: EnrichmentSource[];
}

const compact = <T>(values: Array<T | null | undefined | false | ''>) =>
  [...new Set(values.filter((value): value is T => Boolean(value)))];
const cleanText = (value?: string | null) => value?.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim() || undefined;
const logger = createLogger('REPOSITORY_METADATA');

function reconstructAbstract(index?: Record<string, number[]> | null): string | undefined {
  if (!index) return undefined;
  const text = Object.entries(index)
    .flatMap(([word, positions]) => positions.map((position) => ({ word, position })))
    .sort((left, right) => left.position - right.position)
    .map(({ word }) => word)
    .join(' ');
  return cleanText(text);
}

function crossrefMetadata(record: CrossrefRecord, doi: string): Partial<CanonicalMetadata> {
  const dateParts = record['published-online']?.['date-parts']?.[0]
    || record['published-print']?.['date-parts']?.[0]
    || record.published?.['date-parts']?.[0]
    || record.issued?.['date-parts']?.[0];
  const year = dateParts?.[0];
  const date = dateParts?.length ? dateParts.map((part) => String(part).padStart(2, '0')).join('-') : undefined;
  const journal = cleanText(record['container-title']?.find(Boolean));
  const authors = (record.author || []).flatMap((author) => {
    const name = cleanText(author.name) || cleanText([author.given, author.family].filter(Boolean).join(' '));
    if (!name) return [];
    const affiliation = compact((author.affiliation || []).map((item) => cleanText(item.name) || '')).join('; ');
    const orcid = cleanText(author.ORCID);
    return [{ name, ...(affiliation ? { affiliation } : {}), ...(orcid ? { orcid } : {}) }];
  });
  return {
    title: cleanText(record.title?.find(Boolean)),
    abstract: cleanText(record.abstract),
    authors,
    doi,
    normalizedDoi: doi,
    publicationYear: typeof year === 'number' ? year : undefined,
    publicationDate: date,
    journal,
    venue: journal || cleanText(record.publisher),
    journalIssn: cleanText(record.ISSN?.find(Boolean)),
    volume: cleanText(record.volume),
    issue: cleanText(record.issue),
    pages: cleanText(record.page),
    publisher: cleanText(record.publisher),
    language: cleanText(record.language),
    publicationType: cleanText(record.type),
    keywords: compact((record.subject || []).map((item) => cleanText(item) || '')),
  };
}

function openAlexMetadata(record: OpenAlexRecord, doi: string): Partial<CanonicalMetadata> {
  const journal = cleanText(record.primary_location?.source?.display_name);
  const pmid = record.ids?.pmid?.replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i, '').replace(/\/$/, '');
  return {
    title: cleanText(record.display_name || record.title),
    abstract: reconstructAbstract(record.abstract_inverted_index),
    authors: (record.authorships || []).flatMap((authorship) => {
      const name = cleanText(authorship.author?.display_name);
      if (!name) return [];
      const affiliation = compact((authorship.institutions || []).map((item) => cleanText(item.display_name) || '')).join('; ');
      const orcid = cleanText(authorship.author?.orcid);
      return [{ name, ...(affiliation ? { affiliation } : {}), ...(orcid ? { orcid } : {}) }];
    }),
    doi,
    normalizedDoi: doi,
    openAlexId: normalizeOpenAlexId(record.id),
    ...(typeof record.open_access?.is_oa === 'boolean' ? { isOpenAccess: record.open_access.is_oa } : {}),
    ...(record.open_access?.oa_url || record.best_oa_location?.pdf_url || record.best_oa_location?.landing_page_url
      ? { openAccessUrl: record.open_access?.oa_url || record.best_oa_location?.pdf_url || record.best_oa_location?.landing_page_url || undefined }
      : {}),
    publicationYear: typeof record.publication_year === 'number' ? record.publication_year : undefined,
    publicationDate: cleanText(record.publication_date),
    journal,
    venue: journal,
    journalIssn: cleanText(record.primary_location?.source?.issn?.find(Boolean)),
    publicationType: cleanText(record.type),
    keywords: compact((record.keywords || []).map((item) => cleanText(item.display_name) || '')),
    externalIdentifiers: pmid ? { pmid } : undefined,
  };
}

function normalizeTitle(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function taxonId(value?: string): string | undefined {
  const normalized = value?.trim().replace(/^https?:\/\/openalex\.org\//i, '');
  const match = normalized?.match(/^(?:domains\/([1-4])|D([1-4])|fields\/(\d+)|F(\d+)|subfields\/(\d+)|S(\d+)|T(\d+))$/i);
  if (!match) return undefined;
  if (match[1] || match[2]) return `https://openalex.org/domains/${match[1] || match[2]}`;
  if (match[3] || match[4]) return `https://openalex.org/fields/${match[3] || match[4]}`;
  if (match[5] || match[6]) return `https://openalex.org/subfields/${match[5] || match[6]}`;
  return `https://openalex.org/T${match[7]}`;
}

function openAlexClassification(record: OpenAlexRecord): ResearchWorkRecord['classification'] {
  const topics = [record.primary_topic, ...(record.topics || [])].filter(Boolean);
  const ids = (select: (topic: NonNullable<typeof topics[number]>) => string | undefined) => compact(topics.map((topic) => taxonId(select(topic!))));
  const primaryTopicId = taxonId(record.primary_topic?.id);
  const primary = record.primary_topic || topics[0];
  const taxonomyLabels = primary ? {
    ...(cleanText(primary.domain?.display_name) ? { domain: cleanText(primary.domain?.display_name) } : {}),
    ...(cleanText(primary.field?.display_name) ? { field: cleanText(primary.field?.display_name) } : {}),
    ...(cleanText(primary.subfield?.display_name) ? { subfield: cleanText(primary.subfield?.display_name) } : {}),
    ...(cleanText(primary.display_name) ? { topic: cleanText(primary.display_name) } : {}),
  } : undefined;
  return {
    ...(primaryTopicId ? { primaryTopicId } : {}),
    topicIds: ids((topic) => topic.id),
    subfieldIds: ids((topic) => topic.subfield?.id),
    fieldIds: ids((topic) => topic.field?.id),
    domainIds: ids((topic) => topic.domain?.id),
    ...(taxonomyLabels && Object.keys(taxonomyLabels).length ? { taxonomyLabels } : {}),
  };
}

function hasUsefulValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return Boolean(value.trim());
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length > 0;
  return true;
}

function omitUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitUndefined);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .map(([key, child]) => [key, omitUndefined(child)]));
  }
  return value;
}

export function hasMetadataGaps(metadata: CanonicalMetadata): boolean {
  const placeholders = /^(open access(?:\s*\(web\))?|unknown|n\/a|not available|none)$/i;
  return [
    metadata.abstract, metadata.authors, metadata.publicationYear, metadata.publicationDate,
    metadata.journal, metadata.venue, metadata.journalIssn, metadata.volume, metadata.issue,
    metadata.pages, metadata.publisher, metadata.language, metadata.publicationType,
    metadata.openAlexId, metadata.keywords,
  ].some((value) => !hasUsefulValue(value))
    || metadata.isOpenAccess === undefined
    || placeholders.test(metadata.journal || '')
    || placeholders.test(metadata.venue || '');
}

export function mergeMissingMetadata(current: CanonicalMetadata, incoming: Partial<CanonicalMetadata>): CanonicalMetadata {
  const result = { ...current };
  for (const [key, value] of Object.entries(incoming) as Array<[keyof CanonicalMetadata, CanonicalMetadata[keyof CanonicalMetadata]]>) {
    if (key === 'isOpenAccess' && typeof value === 'boolean') {
      if (result.isOpenAccess === undefined) result.isOpenAccess = value;
      continue;
    }
    if (!hasUsefulValue(value)) continue;
    const existing = result[key];
    const placeholder = (key === 'journal' || key === 'venue')
      && typeof existing === 'string'
      && /^(open access(?:\s*\(web\))?|unknown|n\/a|not available|none)$/i.test(existing.trim());
    if (!hasUsefulValue(existing) || placeholder) {
      (result as Record<keyof CanonicalMetadata, unknown>)[key] = value;
    } else if (key === 'externalIdentifiers' && typeof value === 'object' && !Array.isArray(value)) {
      result.externalIdentifiers = { ...current.externalIdentifiers, ...(value as Record<string, string>) };
    }
  }
  return omitUndefined(result) as CanonicalMetadata;
}

export async function lookupMetadataByDoi(rawDoi: string): Promise<DoiMetadataLookup> {
  const doi = normalizeDoi(rawDoi);
  if (!doi) return { metadata: {}, classification: {}, sources: [] };
  const crossrefUrl = `${env.CROSSREF_BASE_URL.replace(/\/$/, '')}/works/${encodeURIComponent(doi)}`;
  const openAlexUrl = `${env.OPENALEX_BASE_URL.replace(/\/$/, '')}/works/doi:${doi}`;
  const headers = (mailTo?: string) => ({
    Accept: 'application/json',
    'User-Agent': mailTo ? `SLR System (mailto:${mailTo})` : 'SLR System',
  });
  const [crossrefResult, openAlexResult] = await Promise.allSettled([
    axios.get<{ message?: CrossrefRecord }>(crossrefUrl, {
      headers: headers(env.CROSSREF_MAILTO), timeout: 8_000,
    }),
    axios.get<OpenAlexRecord>(openAlexUrl, {
      headers: headers(env.OPENALEX_MAILTO),
      params: { ...(env.OPENALEX_API_KEY ? { api_key: env.OPENALEX_API_KEY } : {}), ...(env.OPENALEX_MAILTO ? { mailto: env.OPENALEX_MAILTO } : {}) },
      timeout: 8_000,
    }),
  ]);
  const metadata: Partial<CanonicalMetadata> = {};
  let classification: Partial<ResearchWorkRecord['classification']> = {};
  const sources: EnrichmentSource[] = [];

  if (crossrefResult.status === 'rejected') logger.warn({ error: crossrefResult.reason instanceof Error ? crossrefResult.reason.message : String(crossrefResult.reason), doi }, 'Crossref DOI metadata lookup failed');
  if (openAlexResult.status === 'rejected') logger.warn({ error: openAlexResult.reason instanceof Error ? openAlexResult.reason.message : String(openAlexResult.reason), doi }, 'OpenAlex DOI metadata lookup failed');

  if (crossrefResult.status === 'fulfilled' && crossrefResult.value.data.message) {
    const record = crossrefResult.value.data.message;
    if (normalizeDoi(record.DOI) === doi) {
      Object.assign(metadata, crossrefMetadata(record, doi));
      sources.push({ provider: 'CROSSREF', externalId: doi, sourceUrl: crossrefUrl, metadata: crossrefMetadata(record, doi) as Record<string, unknown> });
    }
  }
  if (openAlexResult.status === 'fulfilled') {
    const record = openAlexResult.value.data;
    if (normalizeDoi(record.doi) === doi) {
      const mapped = openAlexMetadata(record, doi);
      classification = openAlexClassification(record);
      for (const [key, value] of Object.entries(mapped)) {
        const existing = metadata[key as keyof CanonicalMetadata];
        if (!hasUsefulValue(existing) && hasUsefulValue(value)) {
          (metadata as Record<keyof CanonicalMetadata, unknown>)[key as keyof CanonicalMetadata] = value;
        } else if (key === 'externalIdentifiers' && value && typeof value === 'object') {
          metadata.externalIdentifiers = { ...(metadata.externalIdentifiers || {}), ...(value as Record<string, string>) };
        }
      }
      sources.push({ provider: 'OPENALEX', externalId: record.id || doi, sourceUrl: openAlexUrl, metadata: { ...mapped, classification } as Record<string, unknown> });
    }
  }
  return { metadata, classification, sources };
}

export async function lookupMetadataByTitle(rawTitle: string): Promise<DoiMetadataLookup> {
  const title = rawTitle.trim();
  const normalizedTitle = normalizeTitle(title);
  if (!normalizedTitle) return { metadata: {}, classification: {}, sources: [] };

  const openAlexUrl = `${env.OPENALEX_BASE_URL.replace(/\/$/, '')}/works`;
  try {
    const response = await axios.get<{ results?: OpenAlexRecord[] }>(openAlexUrl, {
      params: {
        search: title,
        'per-page': 10,
        ...(env.OPENALEX_API_KEY ? { api_key: env.OPENALEX_API_KEY } : {}),
        ...(env.OPENALEX_MAILTO ? { mailto: env.OPENALEX_MAILTO } : {}),
      },
      headers: {
        Accept: 'application/json',
        'User-Agent': env.OPENALEX_MAILTO ? `SLR System (mailto:${env.OPENALEX_MAILTO})` : 'SLR System',
      },
      timeout: 8_000,
    });
    const record = response.data.results?.find((candidate) =>
      normalizeTitle(candidate.display_name || candidate.title || '') === normalizedTitle,
    );
    if (!record) return { metadata: {}, classification: {}, sources: [] };

    const doi = normalizeDoi(record.doi) || '';
    const metadata = openAlexMetadata(record, doi);
    const classification = openAlexClassification(record);
    return {
      metadata,
      classification,
      sources: [{
        provider: 'OPENALEX',
        externalId: record.id || doi || normalizedTitle,
        sourceUrl: `${openAlexUrl}?search=${encodeURIComponent(title)}`,
        metadata: { ...metadata, classification } as Record<string, unknown>,
      }],
    };
  } catch (error) {
    logger.warn({ error: error instanceof Error ? error.message : String(error), title }, 'OpenAlex title metadata lookup failed');
    return { metadata: {}, classification: {}, sources: [] };
  }
}
