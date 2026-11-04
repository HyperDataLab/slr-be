import axios from 'axios';
import { FieldPath, type DocumentData, type Query } from 'firebase-admin/firestore';
import type { ArtifactKind, ArtifactRecord, CanonicalMetadata, ResearchWorkRecord } from '../research-repository/repository.types.js';
import type { PaperAnalysisRun } from '../paper-analysis/paper-analysis.service.js';
import { resolveAnalysisSchemaVersion } from '../paper-analysis/analysis-schema-registry.js';
import { db } from '../../config/firebase.js';
import { createHash } from 'node:crypto';
import { cacheService } from '../../shared/cache/cache.service.js';
import { createLogger } from '../../config/logger.js';
import { paperArtifactDeliveryUrl } from '../papers/paper-assets.js';
import { AppError, BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { normalizeDoi, normalizeOpenAlexId } from '../research-repository/research-repository.service.js';
import type { RepositoryApiClient } from './repository-api.auth.js';
import { buildArtifactManifest } from './repository-api.manifest.js';
import { canReadArtifact, canReadWork } from './repository-api.access.js';
import { hasMetadataGaps, lookupMetadataByDoi, lookupMetadataByTitle, mergeMissingMetadata } from './repository-metadata-enrichment.js';
import type { AnalysisSummaryQuery, TaxonomyQuery, WorkFacetsQuery, WorkSearchQuery, WorkChangesQuery } from './repository-api.schemas.js';
import { buildAnalysisSummary } from './repository-analysis-summary.js';

const taxonomyCollections = {
  domain: 'researchTaxonomyDomains', field: 'researchTaxonomyFields',
  subfield: 'researchTaxonomySubfields', topic: 'researchTaxonomyTopics',
} as const;
const REPOSITORY_TAXONOMY_CACHE_PREFIX = 'repository-taxonomy:';
const REPOSITORY_TAXONOMY_CACHE_TTL_MS = 60 * 60 * 1000;
const REPOSITORY_QUERY_CACHE_TTL_MS = 5_000;
const REPOSITORY_ARTIFACT_LIST_CACHE_TTL_MS = 3_000;
const classificationFields = {
  domain: 'domainIds', field: 'fieldIds', subfield: 'subfieldIds', topic: 'topicIds',
} as const;
const taxonomyRank = { domain: 0, field: 1, subfield: 2, topic: 3 } as const;
const MAX_CANDIDATES_PER_SEARCH = 1000;
const SCAN_BATCH_SIZE = 200;
const MAX_CLASSIFICATION_ENRICHMENTS_PER_SEARCH = 8;
const METADATA_ENRICHMENT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const MAX_ANALYSIS_SUMMARY_ARTIFACT_BYTES = 50 * 1024 * 1024;
const logger = createLogger('REPOSITORY_API');

async function parseAnalysisJsonStream(stream: NodeJS.ReadableStream): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > MAX_ANALYSIS_SUMMARY_ARTIFACT_BYTES) {
      throw new AppError('Analysis JSON is too large to summarize', 413, 'ANALYSIS_SUMMARY_SOURCE_TOO_LARGE');
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new AppError('Stored analysis artifact is not valid JSON', 500, 'ANALYSIS_JSON_INVALID');
  }
}

export interface WorkArtifactDownload {
  artifact: ArtifactRecord;
  fileName: string;
  stream: NodeJS.ReadableStream;
  contentLength?: number;
  contentType: string;
}

function normalizeOpenAlexTaxonId(value: string): string {
  const normalized = value.trim().replace(/^https?:\/\/openalex\.org\//i, '').toUpperCase();
  const match = normalized.match(/^(?:D([1-4])|DOMAINS\/([1-4])|F(\d+)|FIELDS\/(\d+)|S(\d+)|SUBFIELDS\/(\d+)|T(\d+))$/);
  if (!match) throw new BadRequestError('Taxonomy ID must be an OpenAlex Domain, Field, Subfield, or Topic ID', 'INVALID_TAXONOMY_ID');
  if (match[1] || match[2]) return `https://openalex.org/domains/${match[1] || match[2]}`;
  if (match[3] || match[4]) return `https://openalex.org/fields/${match[3] || match[4]}`;
  if (match[5] || match[6]) return `https://openalex.org/subfields/${match[5] || match[6]}`;
  return `https://openalex.org/T${match[7]}`;
}

function taxonomyDocumentId(openAlexId: string): string {
  return openAlexId.replace(/^https?:\/\/openalex\.org\//i, '').replace(/[^A-Za-z0-9_-]/g, '_');
}

function bibliographyText(metadata: CanonicalMetadata): string {
  const authorNames = metadata.authors.map((author) => typeof author === 'string' ? author : author.name);
  return [
    metadata.title, metadata.normalizedTitle, metadata.abstract, metadata.doi, metadata.normalizedDoi,
    metadata.openAlexId, metadata.journal, metadata.venue, metadata.publisher, metadata.language,
    metadata.publicationType, metadata.articleGenre, ...metadata.keywords, ...metadata.authorKeywords,
    ...metadata.indexedTerms, ...authorNames,
  ].filter(Boolean).join(' ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function emptyRights(isOpenAccess?: boolean) {
  return {
    license: null, licenseUrl: null, licenseSource: null, isOpenAccess: typeof isOpenAccess === 'boolean' ? isOpenAccess : null,
    oaStatus: null, fullTextVersion: null, textMiningAllowed: null, displayAllowed: null,
  } as const;
}

function hasCompleteClassification(classification?: ResearchWorkRecord['classification']): boolean {
  return Boolean(classification?.topicIds?.length)
    && Boolean(classification?.subfieldIds?.length)
    && Boolean(classification?.fieldIds?.length)
    && Boolean(classification?.domainIds?.length)
    && Boolean(classification?.taxonomyLabels?.domain)
    && Boolean(classification?.taxonomyLabels?.field)
    && Boolean(classification?.taxonomyLabels?.subfield)
    && Boolean(classification?.taxonomyLabels?.topic)
    && Boolean(classification?.topics?.length)
    && classification!.topics!.length >= classification!.topicIds.length
    && classification!.topics!.every((topic) => typeof topic.score === 'number');
}

function normalizeIssn(value: string): string {
  return value.replace(/[^0-9x]/gi, '').toLowerCase();
}

function cursorFingerprint(query: WorkSearchQuery): string {
  const { cursor: _cursor, limit: _limit, ...filters } = query;
  return Buffer.from(JSON.stringify(filters)).toString('base64url');
}

function encodeCursor(lastId: string, fingerprint: string): string {
  return Buffer.from(JSON.stringify({ lastId, fingerprint })).toString('base64url');
}

function decodeCursor(cursor: string | undefined, fingerprint: string): string | undefined {
  if (!cursor) return undefined;
  try {
    const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { lastId?: unknown; fingerprint?: unknown };
    if (typeof decoded.lastId !== 'string' || !/^[A-Za-z0-9_-]{1,150}$/.test(decoded.lastId) || decoded.fingerprint !== fingerprint) {
      throw new Error('cursor does not match query');
    }
    return decoded.lastId;
  } catch {
    throw new BadRequestError('Cursor is invalid or belongs to a different query', 'INVALID_CURSOR');
  }
}

function repositoryQueryCacheKey(kind: string, query: unknown, client: RepositoryApiClient): string {
  const allowedProjectIds = [...client.allowedProjectIds].sort();
  const scope = createHash('sha256').update(JSON.stringify([client.clientId, allowedProjectIds])).digest('hex');
  const dimensions = createHash('sha256').update(JSON.stringify(query)).digest('hex');
  return `repository-api:${kind}:${scope}:${dimensions}`;
}

export class RepositoryApiService {
  async listTaxonomy(query: TaxonomyQuery) {
    const key = createHash('sha256').update(JSON.stringify([
      query.level,
      query.parentId || null,
      query.limit,
      query.cursor || null,
    ])).digest('hex');
    const cacheKey = `${REPOSITORY_TAXONOMY_CACHE_PREFIX}page:${key}`;
    const cached = await cacheService.get<Awaited<ReturnType<RepositoryApiService['listTaxonomyFromStore']>>>(cacheKey);
    if (cached) return cached;

    const data = await this.listTaxonomyFromStore(query);
    await cacheService.set(cacheKey, data, REPOSITORY_TAXONOMY_CACHE_TTL_MS);
    return data;
  }

  private async listTaxonomyFromStore(query: TaxonomyQuery) {
    const collectionName = taxonomyCollections[query.level];
    let ref = db.collection(collectionName).orderBy('id');
    if (query.parentId) ref = db.collection(collectionName)
      .where('parentOpenAlexId', '==', normalizeOpenAlexTaxonId(query.parentId)).orderBy('id');
    if (query.cursor) ref = ref.startAfter(query.cursor);
    const page = await ref.limit(query.limit + 1).get();
    const hasMore = page.docs.length > query.limit;
    const docs = page.docs.slice(0, query.limit);
    const sync = await db.collection('researchTaxonomySyncs').doc('openalex').get();
    return {
      items: docs.map((doc) => doc.data()),
      nextCursor: hasMore ? docs[docs.length - 1]?.id || null : null,
      taxonomyVersion: sync.data()?.taxonomyVersion || null,
      synchronizedAt: sync.data()?.synchronizedAt || null,
      isSynchronized: Boolean(sync.data()?.taxonomyVersion && sync.data()?.synchronizedAt),
      nodeCount: Number(sync.data()?.nodeCount || 0),
    };
  }

  async searchWorks(query: WorkSearchQuery, client: RepositoryApiClient) {
    const cacheKey = repositoryQueryCacheKey('work-search', query, client);
    const cached = await cacheService.get<Awaited<ReturnType<RepositoryApiService['searchWorksFromStore']>>>(cacheKey);
    if (cached !== null) return cached;
    const result = await this.searchWorksFromStore(query, client);
    await cacheService.set(cacheKey, result, REPOSITORY_QUERY_CACHE_TTL_MS);
    return result;
  }

  private async searchWorksFromStore(query: WorkSearchQuery, client: RepositoryApiClient) {
    const fingerprint = cursorFingerprint(query);
    let scanAfter = decodeCursor(query.cursor, fingerprint);
    const taxonomies = (['domain', 'field', 'subfield', 'topic'] as const)
      .filter((level) => query[`${level}Id`])
      .map((level) => ({ level, id: normalizeOpenAlexTaxonId(query[`${level}Id`]!) }))
      .sort((left, right) => taxonomyRank[right.level] - taxonomyRank[left.level]);
    const taxonomyFilters = taxonomies.map((item) => ({ field: classificationFields[item.level], id: item.id }));
    let baseQuery: Query<DocumentData> = db.collection('researchWorks');
    // Do not apply taxonomy filters in Firestore: old Works with incomplete hierarchy
    // would be hidden before they can be enriched from OpenAlex.

    const results: Array<{ docId: string; work: ResearchWorkRecord }> = [];
    const analysisAvailability = new Map<string, boolean>();
    let scanned = 0;
    let exhausted = false;
    let enrichmentPaused = false;
    let enrichmentsRemaining = query.openAccessOnly || taxonomyFilters.length > 0
      ? MAX_CLASSIFICATION_ENRICHMENTS_PER_SEARCH : 0;
    let lastScannedId = scanAfter;

    while (results.length <= query.limit && scanned < MAX_CANDIDATES_PER_SEARCH && !exhausted) {
      let pageQuery = baseQuery.orderBy(FieldPath.documentId());
      if (scanAfter) pageQuery = pageQuery.startAfter(scanAfter);
      const snapshot = await pageQuery.limit(SCAN_BATCH_SIZE).get();
      if (!snapshot.docs.length) { exhausted = true; break; }
      const remainingBudget = MAX_CANDIDATES_PER_SEARCH - scanned;
      const candidateDocs = snapshot.docs.slice(0, remainingBudget);
      const candidateWorks = candidateDocs.map((doc) => ({ id: doc.id, work: doc.data() as ResearchWorkRecord }));
      const visibleWorks = candidateWorks.filter(({ work }) => canReadWork(work, client));
      const worksNeedingOpenAccess = query.openAccessOnly === true || taxonomyFilters.length > 0 ? visibleWorks.filter(({ work }) => {
        if (query.openAccessOnly === true && work.canonicalMetadata.isOpenAccess === false && taxonomyFilters.length === 0) return false;
        const classification = work.classification || {};
        const needsClassification = !hasCompleteClassification(classification);
        if ((!query.openAccessOnly || work.canonicalMetadata.isOpenAccess === true) && !needsClassification) return false;
        if (query.openAccessOnly === true && work.canonicalMetadata.isOpenAccess === undefined && !needsClassification) {
          return Boolean(normalizeDoi(work.identifiers?.doi || work.canonicalMetadata.doi) || work.canonicalMetadata.title?.trim());
        }
        return Boolean(normalizeDoi(work.identifiers?.doi || work.canonicalMetadata.doi) || work.canonicalMetadata.title?.trim());
      }) : [];
      const firstUnprocessedWork = worksNeedingOpenAccess[enrichmentsRemaining];
      const processCount = firstUnprocessedWork
        ? candidateDocs.findIndex((doc) => doc.id === firstUnprocessedWork.id)
        : candidateDocs.length;
      const docs = candidateDocs.slice(0, processCount < 0 ? candidateDocs.length : processCount);
      if (firstUnprocessedWork) enrichmentPaused = true;
      if (!docs.length) break;

      const candidates = docs.map((doc) => ({ id: doc.id, work: doc.data() as ResearchWorkRecord }));
      const visibility = candidates.filter(({ work }) => canReadWork(work, client));
      const worksToEnrich = visibility.filter(({ work }) => {
        if (query.openAccessOnly !== true && taxonomyFilters.length === 0) return false;
        if (query.openAccessOnly === true && work.canonicalMetadata.isOpenAccess === false && taxonomyFilters.length === 0) return false;
        const classification = work.classification || {};
        const needsTaxonomyDetails = !hasCompleteClassification(classification);
        return ((query.openAccessOnly === true && work.canonicalMetadata.isOpenAccess === undefined) || needsTaxonomyDetails)
          && Boolean(normalizeDoi(work.identifiers?.doi || work.canonicalMetadata.doi) || work.canonicalMetadata.title?.trim());
      }).slice(0, enrichmentsRemaining);
      enrichmentsRemaining -= worksToEnrich.length;
      const enrichedWorks = new Map<string, ResearchWorkRecord>();
      await Promise.all(worksToEnrich.map(async ({ id, work }) => {
        try {
          enrichedWorks.set(id, await this.getWorkDetails(id, client));
        } catch (error) {
          logger.warn({ workId: id, err: error instanceof Error ? error.message : String(error) }, 'Open Access metadata enrichment failed during repository search');
          enrichedWorks.set(id, work);
        }
      }));
      for (const candidate of candidates) {
        const enriched = enrichedWorks.get(candidate.id);
        if (enriched) candidate.work = enriched;
      }

      scanned += docs.length;
      lastScannedId = docs[docs.length - 1]?.id || lastScannedId;
      scanAfter = lastScannedId;
      if (!enrichmentPaused && (snapshot.docs.length < SCAN_BATCH_SIZE || docs.length < snapshot.docs.length)) exhausted = true;

      const analysisIds = visibility.filter(({ work }) => work.contentAvailability?.hasAnalysis === undefined).map(({ id }) => id);
      await Promise.all(analysisIds.map(async (workId) => analysisAvailability.set(workId, await this.hasReadyAnalysis(workId, client))));

      for (const candidate of visibility) {
        candidate.work = enrichedWorks.get(candidate.id) || candidate.work;
        const hasAnalysis = candidate.work.contentAvailability?.hasAnalysis ?? analysisAvailability.get(candidate.id) ?? false;
        if (this.matchesWork(candidate.work, query, taxonomyFilters, hasAnalysis)) {
          results.push({ docId: candidate.id, work: candidate.work });
          if (results.length > query.limit) break;
        }
      }
      if (enrichmentPaused) break;
    }

    const hasExtra = results.length > query.limit;
    const pageResults = results.slice(0, query.limit);
    const nextCursor = hasExtra
      ? encodeCursor(pageResults[pageResults.length - 1].docId, fingerprint)
      : enrichmentPaused && lastScannedId
        ? encodeCursor(lastScannedId, fingerprint)
      : !exhausted && scanned >= MAX_CANDIDATES_PER_SEARCH && lastScannedId
        ? encodeCursor(lastScannedId, fingerprint)
        : null;
    return {
      items: pageResults.map(({ docId, work }) => this.workSummary(
        docId, work, work.contentAvailability?.hasAnalysis ?? analysisAvailability.get(docId) ?? false,
      )),
      page: { limit: query.limit, nextCursor, scanLimitReached: !exhausted && scanned >= MAX_CANDIDATES_PER_SEARCH },
    };
  }

  async getWork(workId: string, client: RepositoryApiClient): Promise<ResearchWorkRecord> {
    const snapshot = await db.collection('researchWorks').doc(workId).get();
    if (!snapshot.exists) throw new NotFoundError('Research Work not found', 'WORK_NOT_FOUND');
    const work = snapshot.data() as ResearchWorkRecord;
    if (!canReadWork(work, client)) throw new NotFoundError('Research Work not found', 'WORK_NOT_FOUND');
    return work;
  }

  async getWorksBatch(workIds: string[], client: RepositoryApiClient, includeArtifacts = false, enrichMetadata = false) {
    const uniqueIds = [...new Set(workIds)];
    const works = await Promise.all(uniqueIds.map(async (workId) => {
      try {
        const work = enrichMetadata
          ? await this.getWorkDetails(workId, client)
          : await this.getWork(workId, client);
        const artifacts = includeArtifacts ? await this.getWorkArtifacts(workId, client, undefined, 100) : undefined;
        return {
          workId,
          metadata: work.canonicalMetadata,
          identifiers: work.identifiers,
          classification: work.classification,
          rights: work.canonicalMetadata.rights || emptyRights(work.canonicalMetadata.isOpenAccess),
          availability: work.contentAvailability,
          metadataProvenance: work.metadataProvenance,
          createdAt: work.createdAt,
          updatedAt: work.updatedAt,
          ...(artifacts ? { artifacts: artifacts.map((artifact) => buildArtifactManifest(workId, artifact)) } : {}),
        };
      } catch (error) {
        if (error instanceof NotFoundError) return { workId, error: { code: 'WORK_NOT_FOUND', message: 'Work not found or not accessible' } };
        throw error;
      }
    }));
    return { items: works };
  }

  async listWorkChanges(since: string, limit: number, cursor: string | undefined, client: RepositoryApiClient) {
    const fingerprint = Buffer.from(since).toString('base64url');
    let after: { updatedAt: string; id: string } | undefined;
    if (cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { updatedAt?: unknown; id?: unknown; fingerprint?: unknown };
        if (typeof decoded.updatedAt !== 'string' || typeof decoded.id !== 'string' || decoded.fingerprint !== fingerprint) throw new Error('invalid cursor fields');
        after = { updatedAt: decoded.updatedAt, id: decoded.id };
      } catch {
        throw new BadRequestError('Cursor is invalid or belongs to a different since value', 'INVALID_CURSOR');
      }
    }
    let query = db.collection('researchWorks').where('updatedAt', '>=', since)
      .orderBy('updatedAt').orderBy(FieldPath.documentId());
    if (after) query = query.startAfter(after.updatedAt, after.id);
    const snapshot = await query.limit(limit + 1).get();
    const hasMore = snapshot.docs.length > limit;
    const docs = snapshot.docs.slice(0, limit);
    const items = docs.filter((doc) => canReadWork(doc.data() as ResearchWorkRecord, client)).map((doc) => {
      const work = doc.data() as ResearchWorkRecord;
      return this.workSummary(doc.id, work, Boolean(work.contentAvailability?.hasAnalysis));
    });
    const last = docs.at(-1);
    return {
      items,
      page: {
        limit,
        nextCursor: hasMore && last ? Buffer.from(JSON.stringify({ updatedAt: String(last.get('updatedAt')), id: last.id, fingerprint })).toString('base64url') : null,
      },
      deletionsSupported: false,
    };
  }

  async getWorkFacets(query: WorkFacetsQuery, client: RepositoryApiClient) {
    const cacheKey = repositoryQueryCacheKey('work-facets', query, client);
    const cached = await cacheService.get<Awaited<ReturnType<RepositoryApiService['getWorkFacetsFromStore']>>>(cacheKey);
    if (cached !== null) return cached;
    const result = await this.getWorkFacetsFromStore(query, client);
    await cacheService.set(cacheKey, result, REPOSITORY_QUERY_CACHE_TTL_MS);
    return result;
  }

  private async getWorkFacetsFromStore(query: WorkFacetsQuery, client: RepositoryApiClient) {
    const { fields: requestedFields, ...workQuery } = query;
    const taxonomyFilters = (['domain', 'field', 'subfield', 'topic'] as const)
      .filter((level) => workQuery[`${level}Id`])
      .map((level) => ({ level, id: normalizeOpenAlexTaxonId(workQuery[`${level}Id`]!) }));
    const values = new Map<string, Map<string, number>>();
    const facetFields = requestedFields;
    for (const field of facetFields) values.set(field, new Map());
    let scanned = 0;
    let cursor: string | undefined;
    let exhausted = false;
    while (!exhausted && scanned < MAX_CANDIDATES_PER_SEARCH) {
      let page: Query<DocumentData> = db.collection('researchWorks').orderBy(FieldPath.documentId());
      if (cursor) page = page.startAfter(cursor);
      const snapshot = await page.limit(SCAN_BATCH_SIZE).get();
      if (!snapshot.docs.length) break;
      const docs = snapshot.docs.slice(0, MAX_CANDIDATES_PER_SEARCH - scanned);
      scanned += docs.length;
      cursor = docs.at(-1)?.id;
      exhausted = snapshot.docs.length < SCAN_BATCH_SIZE || docs.length < snapshot.docs.length;
      for (const doc of docs) {
        const work = doc.data() as ResearchWorkRecord;
        if (!canReadWork(work, client)) continue;
        const metadata = work.canonicalMetadata;
        const classification = work.classification || { domainIds: [], fieldIds: [], subfieldIds: [], topicIds: [] };
        const hasAnalysis = workQuery.hasAnalysis === undefined
          ? Boolean(work.contentAvailability?.hasAnalysis)
          : await this.hasReadyAnalysis(doc.id, client);
        if (!this.matchesWork(work, workQuery, taxonomyFilters.map(({ level, id }) => ({ field: classificationFields[level], id })), hasAnalysis)) continue;
        const row: Record<string, unknown> = {
          language: metadata.language,
          publicationType: metadata.publicationType,
          articleGenre: metadata.articleGenre,
          fieldId: classification.fieldIds,
          subfieldId: classification.subfieldIds,
          domainId: classification.domainIds,
          license: metadata.rights?.license,
          oaStatus: metadata.rights?.oaStatus,
          textMiningAllowed: typeof metadata.rights?.textMiningAllowed === 'boolean' ? String(metadata.rights.textMiningAllowed) : undefined,
        };
        for (const field of facetFields) {
          const raw = row[field];
          const entries = Array.isArray(raw) ? raw : [raw];
          for (const item of entries) {
            if (typeof item !== 'string' || !item.trim()) continue;
            const bucket = values.get(field)!;
            bucket.set(item, (bucket.get(item) || 0) + 1);
          }
        }
      }
    }
    let bucketTruncated = false;
    const fields = Object.fromEntries([...values].map(([field, bucket]) => {
      const items = [...bucket.entries()].sort(([left], [right]) => left.localeCompare(right));
      if (items.length > query.limit) bucketTruncated = true;
      return [field, items.slice(0, query.limit).map(([value, count]) => ({ value, count }))];
    }));
    return {
      fields,
      scanned,
      truncated: !exhausted || bucketTruncated,
      semantics: { filtersCombinedWith: 'AND', valuesMatched: 'exact', missingValues: 'excluded' },
    };
  }

  async getWorkDetails(workId: string, client: RepositoryApiClient, options: { forceEnrichment?: boolean } = {}): Promise<ResearchWorkRecord> {
    const forceEnrichment = options.forceEnrichment === true;
    const work = await this.getWork(workId, client);
    const doi = normalizeDoi(work.identifiers?.doi || work.canonicalMetadata.doi);
    const title = work.canonicalMetadata.title?.trim();
    const classificationNeedsEnrichment = !hasCompleteClassification(work.classification);
    if ((!doi && !title) || (!hasMetadataGaps(work.canonicalMetadata) && !classificationNeedsEnrichment)) return work;
    const taxonomyLabelsMissing = !work.classification.taxonomyLabels?.domain
      || !work.classification.taxonomyLabels?.field
      || !work.classification.taxonomyLabels?.subfield
      || !work.classification.taxonomyLabels?.topic;
    const hasCompleteTaxonIds = Boolean(work.classification.topicIds?.length)
      && Boolean(work.classification.subfieldIds?.length)
      && Boolean(work.classification.fieldIds?.length)
      && Boolean(work.classification.domainIds?.length);
    const lastAttemptAt = classificationNeedsEnrichment
      ? (taxonomyLabelsMissing && hasCompleteTaxonIds
        ? work.taxonomyLabelsEnrichmentAttemptedAt
        : work.taxonomyEnrichmentAttemptedAt)
      : work.metadataEnrichmentAttemptedAt;
    const lastAttempt = lastAttemptAt ? Date.parse(lastAttemptAt) : 0;
    const cooldownMs = work.canonicalMetadata.isOpenAccess === undefined || classificationNeedsEnrichment
      ? Math.min(METADATA_ENRICHMENT_COOLDOWN_MS, 60 * 60 * 1000)
      : METADATA_ENRICHMENT_COOLDOWN_MS;
    if (!forceEnrichment && Number.isFinite(lastAttempt) && Date.now() - lastAttempt < cooldownMs) return work;

    let lookup = doi ? await lookupMetadataByDoi(doi) : await lookupMetadataByTitle(title || '');
    if (doi && lookup.metadata.isOpenAccess === undefined && title) {
      const titleLookup = await lookupMetadataByTitle(title);
      if (titleLookup.metadata.isOpenAccess !== undefined) {
        const hasDoiClassification = Boolean(
          lookup.classification.primaryTopicId
          || lookup.classification.topicIds?.length
          || lookup.classification.subfieldIds?.length
          || lookup.classification.fieldIds?.length
          || lookup.classification.domainIds?.length,
        );
        lookup = {
          metadata: {
            ...titleLookup.metadata,
            ...lookup.metadata,
            isOpenAccess: titleLookup.metadata.isOpenAccess,
            ...(lookup.metadata.openAccessUrl ? { openAccessUrl: lookup.metadata.openAccessUrl } : {}),
          },
          classification: hasDoiClassification ? lookup.classification : titleLookup.classification,
          sources: [...lookup.sources, ...titleLookup.sources],
        };
      }
    }
    if (lookup.sources.length === 0) {
      logger.warn({ workId, doi: doi || null, title: title || null }, 'No matching DOI or OpenAlex title metadata was found');
    }
    const workRef = db.collection('researchWorks').doc(workId);
    const attemptedAt = new Date().toISOString();
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(workRef);
      if (!snapshot.exists) return;
      const current = snapshot.data() as ResearchWorkRecord;
      const currentClassificationNeedsEnrichment = !hasCompleteClassification(current.classification);
      const currentTaxonomyLabelsMissing = !current.classification.taxonomyLabels?.domain
        || !current.classification.taxonomyLabels?.field
        || !current.classification.taxonomyLabels?.subfield
        || !current.classification.taxonomyLabels?.topic;
      const currentHasCompleteTaxonIds = Boolean(current.classification.topicIds?.length)
        && Boolean(current.classification.subfieldIds?.length)
        && Boolean(current.classification.fieldIds?.length)
        && Boolean(current.classification.domainIds?.length);
      const currentAttemptAt = currentClassificationNeedsEnrichment
        ? (currentTaxonomyLabelsMissing && currentHasCompleteTaxonIds
          ? current.taxonomyLabelsEnrichmentAttemptedAt
          : current.taxonomyEnrichmentAttemptedAt)
        : current.metadataEnrichmentAttemptedAt;
      const currentAttempt = currentAttemptAt ? Date.parse(currentAttemptAt) : 0;
      const currentCooldownMs = current.canonicalMetadata.isOpenAccess === undefined || currentClassificationNeedsEnrichment
        ? Math.min(METADATA_ENRICHMENT_COOLDOWN_MS, 60 * 60 * 1000)
        : METADATA_ENRICHMENT_COOLDOWN_MS;
      if (!forceEnrichment && Number.isFinite(currentAttempt) && Date.now() - currentAttempt < currentCooldownMs) return;

      const metadata = mergeMissingMetadata(current.canonicalMetadata, lookup.metadata);
      const classification = {
        ...current.classification,
        primaryTopicId: current.classification.primaryTopicId || lookup.classification.primaryTopicId,
        topicIds: [...new Set([...(current.classification.topicIds || []), ...(lookup.classification.topicIds || [])])],
        subfieldIds: [...new Set([...(current.classification.subfieldIds || []), ...(lookup.classification.subfieldIds || [])])],
        fieldIds: [...new Set([...(current.classification.fieldIds || []), ...(lookup.classification.fieldIds || [])])],
        domainIds: [...new Set([...(current.classification.domainIds || []), ...(lookup.classification.domainIds || [])])],
        topics: [...new Map([...(current.classification.topics || []), ...(lookup.classification.topics || [])].map((topic) => [topic.id, topic])).values()],
        taxonomyVersion: lookup.classification.taxonomyVersion || current.classification.taxonomyVersion,
        taxonomyLabels: lookup.classification.taxonomyLabels || current.classification.taxonomyLabels,
      };
      const metadataChanged = JSON.stringify(metadata) !== JSON.stringify(current.canonicalMetadata);
      const classificationChanged = JSON.stringify(classification) !== JSON.stringify(current.classification);
      transaction.update(workRef, {
        metadataEnrichmentAttemptedAt: attemptedAt,
        ...(currentClassificationNeedsEnrichment && currentTaxonomyLabelsMissing && currentHasCompleteTaxonIds
          ? { taxonomyLabelsEnrichmentAttemptedAt: attemptedAt }
          : currentClassificationNeedsEnrichment ? { taxonomyEnrichmentAttemptedAt: attemptedAt } : {}),
        ...(metadataChanged || classificationChanged ? {
          canonicalMetadata: metadata,
          classification,
          identifiers: {
            ...current.identifiers,
            openAlexId: metadata.openAlexId || current.identifiers.openAlexId,
            external: { ...(current.identifiers.external || {}), ...(metadata.externalIdentifiers || {}) },
          },
          updatedAt: attemptedAt,
        } : {}),
      });
      for (const source of lookup.sources) {
        transaction.set(workRef.collection('sourceRecords').doc(`doi_${source.provider.toLowerCase()}`), {
          provider: source.provider,
          externalId: source.externalId,
          sourceUrl: source.sourceUrl,
          retrievedAt: attemptedAt,
          originalMetadata: JSON.parse(JSON.stringify(source.metadata)),
        }, { merge: true });
      }
    });
    return this.getWork(workId, client);
  }

  async getWorkMetadataSources(workId: string, client: RepositoryApiClient) {
    await this.getWork(workId, client);
    const cacheKey = repositoryQueryCacheKey('metadata-sources', { workId }, client);
    const cached = await cacheService.get<Awaited<ReturnType<RepositoryApiService['getWorkMetadataSourcesFromStore']>>>(cacheKey);
    if (cached !== null) return cached;
    const sources = await this.getWorkMetadataSourcesFromStore(workId);
    await cacheService.set(cacheKey, sources, REPOSITORY_QUERY_CACHE_TTL_MS);
    return sources;
  }

  private async getWorkMetadataSourcesFromStore(workId: string) {
    const snapshot = await db.collection('researchWorks').doc(workId).collection('sourceRecords')
      .orderBy('retrievedAt', 'desc').limit(50).get();
    return snapshot.docs.map((doc) => {
      const source = doc.data();
      return {
        provider: source.provider || null,
        externalId: source.externalId || null,
        sourceUrl: source.sourceUrl || null,
        retrievedAt: source.retrievedAt || null,
        originalMetadata: source.originalMetadata || null,
      };
    });
  }

  async getWorkArtifacts(workId: string, client: RepositoryApiClient, kind?: ArtifactKind, limit = 50): Promise<ArtifactRecord[]> {
    const work = await this.getWork(workId, client);
    const cacheKey = repositoryQueryCacheKey('artifacts', { workId, kind: kind || null, limit }, client);
    const cached = await cacheService.get<ArtifactRecord[]>(cacheKey);
    if (cached !== null) return cached;
    const snapshot = await db.collection('researchWorks').doc(workId).collection('artifacts').orderBy('createdAt', 'desc').limit(500).get();
    const artifacts = snapshot.docs.map((doc) => doc.data() as ArtifactRecord)
      .filter((artifact) => artifact.status === 'READY' && (!kind || artifact.kind === kind) && canReadArtifact(artifact, work, client))
      .slice(0, limit);
    await cacheService.set(cacheKey, artifacts, REPOSITORY_ARTIFACT_LIST_CACHE_TTL_MS);
    return artifacts;
  }

  async getWorkArtifact(workId: string, artifactId: string, client: RepositoryApiClient): Promise<{ work: ResearchWorkRecord; artifact: ArtifactRecord }> {
    const work = await this.getWork(workId, client);
    const snapshot = await db.collection('researchWorks').doc(workId).collection('artifacts').doc(artifactId).get();
    if (!snapshot.exists) throw new NotFoundError('Artifact not found', 'ARTIFACT_NOT_FOUND');
    const artifact = snapshot.data() as ArtifactRecord;
    if (artifact.status !== 'READY' || !canReadArtifact(artifact, work, client)) throw new NotFoundError('Artifact not found', 'ARTIFACT_NOT_FOUND');
    return { work, artifact };
  }

  async downloadWorkArtifact(workId: string, artifactId: string, client: RepositoryApiClient): Promise<WorkArtifactDownload> {
    const { work, artifact } = await this.getWorkArtifact(workId, artifactId, client);
    return this.streamWorkArtifact(work, artifact);
  }

  private async streamWorkArtifact(work: ResearchWorkRecord, artifact: ArtifactRecord): Promise<WorkArtifactDownload> {
    const ext = artifact.contentType.includes('pdf') ? 'pdf'
      : artifact.contentType.includes('json') ? 'json'
        : artifact.contentType.includes('markdown') ? 'md'
          : artifact.contentType.includes('xml') ? 'xml' : 'bin';
    const fileName = `${this.safeFileBaseName(work.canonicalMetadata.title || artifact.workId)}.${ext}`;
    const url = paperArtifactDeliveryUrl({ publicId: artifact.publicId, deliveryType: artifact.deliveryType, fileName });
    const response = await axios.get<NodeJS.ReadableStream>(url, {
      responseType: 'stream', timeout: 60_000, maxRedirects: 3,
    });
    return { artifact, fileName, stream: response.data, contentLength: artifact.sizeBytes || undefined, contentType: artifact.contentType };
  }

  async getAnalysisRuns(workId: string, client: RepositoryApiClient, limit = 50, options: { schemaVersion?: string } = {}) {
    await this.getWork(workId, client);
    const [runsSnapshot, artifacts] = await Promise.all([
      db.collectionGroup('analysisRuns').where('workId', '==', workId).get(),
      this.getWorkArtifacts(workId, client, undefined, 500),
    ]);
    const accessibleArtifacts = new Map(artifacts.map((artifact) => [artifact.artifactId, artifact]));
    const runs = runsSnapshot.docs.map((doc) => doc.data() as PaperAnalysisRun)
      .filter((run) => run.status === 'READY' && run.workId === workId)
      .filter((run) => Object.values(run.artifacts || {}).some((artifact) => artifact && accessibleArtifacts.has(artifact.artifactId)))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map((run) => this.publicAnalysisRun(run, accessibleArtifacts))
      .filter((run) => !options.schemaVersion || run.schemaVersion === options.schemaVersion);
    // Newest run whose schema this API can describe; runs are already newest first.
    const recommendedRunId = runs.find((run) => run.schemaSupport === 'SUPPORTED')?.runId;
    return runs.slice(0, limit).map((run) => ({ ...run, recommended: run.runId === recommendedRunId }));
  }

  async getAnalysisRun(workId: string, runId: string, client: RepositoryApiClient) {
    const work = await this.getWork(workId, client);
    const [runsSnapshot, artifacts] = await Promise.all([
      db.collectionGroup('analysisRuns').where('workId', '==', workId).get(),
      this.getWorkArtifacts(workId, client, undefined, 500),
    ]);
    const accessibleArtifacts = new Map(artifacts.map((artifact) => [artifact.artifactId, artifact]));
    const matches = runsSnapshot.docs.map((doc) => doc.data() as PaperAnalysisRun)
      .filter((run) => run.runId === runId && run.status === 'READY' && run.workId === workId)
      .filter((run) => Object.values(run.artifacts || {}).some((item) => item && accessibleArtifacts.has(item.artifactId)));
    if (!matches.length || matches.length > 1) throw new NotFoundError('Analysis run not found', 'ANALYSIS_RUN_NOT_FOUND');
    return this.publicAnalysisRun(matches[0], accessibleArtifacts);
  }

  async getAnalysisRunArtifact(workId: string, runId: string, type: 'analysis-json' | 'fulltext-markdown' | 'fulltext-mapping' | 'source-pdf', client: RepositoryApiClient): Promise<ArtifactRecord> {
    const run = await this.getAnalysisRun(workId, runId, client);
    const artifactId = type === 'source-pdf'
      ? run.sourcePdfArtifactId
      : type === 'analysis-json'
        ? run.artifacts.analysisJson?.artifactId
        : type === 'fulltext-markdown'
          ? run.artifacts.fullTextMarkdown?.artifactId
          : run.artifacts.fullTextMapping?.artifactId;
    if (!artifactId) throw new NotFoundError('Analysis artifact not found', 'ARTIFACT_NOT_FOUND');
    return (await this.getWorkArtifact(workId, artifactId, client)).artifact;
  }

  async downloadLatestAnalysisJson(workId: string, client: RepositoryApiClient): Promise<WorkArtifactDownload> {
    const runs = await this.getAnalysisRuns(workId, client, 100);
    const artifactId = runs.find((run) => run.artifacts.analysisJson)?.artifacts.analysisJson?.artifactId;
    if (!artifactId) throw new NotFoundError('Analysis JSON is not available for this Work', 'ANALYSIS_NOT_FOUND');
    return this.downloadWorkArtifact(workId, artifactId, client);
  }

  async getAnalysisSummary(workId: string, client: RepositoryApiClient, query: AnalysisSummaryQuery) {
    const runs = await this.getAnalysisRuns(workId, client, 100);
    const run = runs.find((item) => item.recommended && item.artifacts.analysisJson)
      ?? runs.find((item) => item.artifacts.analysisJson);
    if (!run?.artifacts.analysisJson) throw new NotFoundError('Analysis JSON is not available for this Work', 'ANALYSIS_NOT_FOUND');

    const { work, artifact } = await this.getWorkArtifact(workId, run.artifacts.analysisJson.artifactId, client);
    if (artifact.sizeBytes && artifact.sizeBytes > MAX_ANALYSIS_SUMMARY_ARTIFACT_BYTES) {
      throw new AppError('Analysis JSON is too large to summarize', 413, 'ANALYSIS_SUMMARY_SOURCE_TOO_LARGE');
    }
    const file = await this.streamWorkArtifact(work, artifact);
    const payload = await parseAnalysisJsonStream(file.stream);
    return buildAnalysisSummary(workId, run, payload, query);
  }

  async getTaxonomyNode(level: TaxonomyQuery['level'], openAlexId: string) {
    const id = normalizeOpenAlexTaxonId(openAlexId);
    const cacheKey = `${REPOSITORY_TAXONOMY_CACHE_PREFIX}node:${level}:${id}`;
    const cached = await cacheService.get<Record<string, unknown>>(cacheKey);
    if (cached) return cached;
    const snapshot = await db.collection(taxonomyCollections[level]).doc(taxonomyDocumentId(id)).get();
    if (!snapshot.exists) throw new NotFoundError('Taxonomy node not found', 'TAXONOMY_NODE_NOT_FOUND');
    const data = snapshot.data();
    await cacheService.set(cacheKey, data, REPOSITORY_TAXONOMY_CACHE_TTL_MS);
    return data;
  }

  private matchesWork(work: ResearchWorkRecord, query: WorkSearchQuery, taxonomyFilters: Array<{ field: string; id: string }>, hasAnalysis: boolean): boolean {
    const metadata = work.canonicalMetadata;
    if (taxonomyFilters.some(({ field, id }) => !(work.classification as unknown as Record<string, string[]>)[field]?.includes(id))) return false;
    if (query.q && !bibliographyText(metadata).includes(query.q.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase())) return false;
    const doi = normalizeDoi(metadata.doi || metadata.normalizedDoi);
    if (query.doi && doi !== normalizeDoi(query.doi)) return false;
    if (query.openAlexId) {
      const requestedOpenAlexId = normalizeOpenAlexId(query.openAlexId);
      if (!requestedOpenAlexId) throw new BadRequestError('openAlexId must be a valid OpenAlex Work ID', 'INVALID_OPENALEX_ID');
      if (normalizeOpenAlexId(metadata.openAlexId || work.identifiers.openAlexId) !== requestedOpenAlexId) return false;
    }
    if (query.journal && !(metadata.journal || metadata.venue || '').toLowerCase().includes(query.journal.toLowerCase())) return false;
    if (query.journalIssn && normalizeIssn(metadata.journalIssn || '') !== normalizeIssn(query.journalIssn)) return false;
    if (query.language && (metadata.language || '').toLowerCase() !== query.language.toLowerCase()) return false;
    if (query.publicationType && (metadata.publicationType || '').toLowerCase() !== query.publicationType.toLowerCase()) return false;
    if (query.articleGenre && metadata.articleGenre !== query.articleGenre) return false;
    if (query.license && (metadata.rights?.license || '').toLowerCase() !== query.license.toLowerCase()) return false;
    if (query.textMiningAllowed !== undefined && (metadata.rights?.textMiningAllowed ?? null) !== query.textMiningAllowed) return false;
    if (query.updatedSince && (!work.updatedAt || work.updatedAt < query.updatedSince)) return false;
    if (query.yearFrom !== undefined && (metadata.publicationYear === undefined || metadata.publicationYear < query.yearFrom)) return false;
    if (query.yearTo !== undefined && (metadata.publicationYear === undefined || metadata.publicationYear > query.yearTo)) return false;
    if (query.hasPdf !== undefined && Boolean(work.contentAvailability?.hasPdf) !== query.hasPdf) return false;
    if (query.hasFullText !== undefined && Boolean(work.contentAvailability?.hasFullText) !== query.hasFullText) return false;
    if (query.hasAnalysis !== undefined && hasAnalysis !== query.hasAnalysis) return false;
    const classification = work.classification || {};
    const hasClassification = Boolean(classification.primaryTopicId || classification.topicIds?.length);
    if (query.hasClassification !== undefined && hasClassification !== query.hasClassification) return false;
    if (query.openAccessOnly !== undefined && (metadata.isOpenAccess ?? null) !== query.openAccessOnly) return false;
    if (query.needsFetcherProcessing !== undefined) {
      const hasCompleteClassification = Boolean(classification.topicIds?.length) && Boolean(classification.subfieldIds?.length) && Boolean(classification.fieldIds?.length) && Boolean(classification.domainIds?.length);
      const needsProcessing = !hasAnalysis || !hasCompleteClassification;
      if (needsProcessing !== query.needsFetcherProcessing) return false;
      if (query.needsFetcherProcessing && !work.contentAvailability?.hasPdf && !work.contentAvailability?.hasFullText) return false;
    }
    return true;
  }

  private async hasReadyAnalysis(workId: string, client: RepositoryApiClient): Promise<boolean> {
    const workSnapshot = await db.collection('researchWorks').doc(workId).get();
    if (!workSnapshot.exists) return false;
    const work = workSnapshot.data() as ResearchWorkRecord;
    const artifacts = await db.collection('researchWorks').doc(workId).collection('artifacts')
      .where('kind', '==', 'PAPER_ANALYSIS_JSON').get();
    return artifacts.docs.some((doc) => {
      const artifact = doc.data() as ArtifactRecord;
      return artifact.status === 'READY' && canReadArtifact(artifact, work, client);
    });
  }

  private workSummary(workId: string, work: ResearchWorkRecord, hasAnalysis: boolean) {
    return {
      workId,
      doi: work.identifiers?.doi || work.canonicalMetadata.doi || null,
      title: work.canonicalMetadata.title,
      metadata: work.canonicalMetadata,
      classification: work.classification,
      rights: work.canonicalMetadata.rights || emptyRights(work.canonicalMetadata.isOpenAccess),
      availability: { ...work.contentAvailability, hasAnalysis },
      updatedAt: work.updatedAt,
    };
  }

  private publicAnalysisRun(run: PaperAnalysisRun, artifacts: Map<string, ArtifactRecord>) {
    const analysis = run.artifacts['analysis-json'];
    const fullText = run.artifacts['fulltext-markdown'];
    const fullTextMapping = run.artifacts['fulltext-mapping'];
    // Resolve from the payload's own version so runs stored with an older constant still report the right schema.
    const schema = resolveAnalysisSchemaVersion(run.provenance?.sourceSchemaVersion, run.schemaVersion);
    return {
      runId: run.runId,
      workId: run.workId,
      status: run.status,
      reviewStatus: run.reviewStatus,
      schemaVersion: schema.schemaVersion,
      schemaSupport: schema.support,
      source: run.source,
      sourceRunId: run.sourceRunId || null,
      provenance: run.provenance || null,
      sourcePdfArtifactId: run.sourcePdfArtifactId || null,
      artifacts: {
        analysisJson: analysis ? this.analysisArtifactSummary(artifacts.get(analysis.artifactId)) : null,
        fullTextMarkdown: fullText ? this.analysisArtifactSummary(artifacts.get(fullText.artifactId)) : null,
        fullTextMapping: fullTextMapping ? this.analysisArtifactSummary(artifacts.get(fullTextMapping.artifactId)) : null,
        sourcePdf: run.sourcePdfArtifactId ? this.analysisArtifactSummary(artifacts.get(run.sourcePdfArtifactId)) : null,
      },
      createdAt: run.createdAt,
      completedAt: run.completedAt || null,
    };
  }

  private analysisArtifactSummary(artifact: ArtifactRecord | undefined) {
    return artifact ? buildArtifactManifest(artifact.workId, artifact) : null;
  }

  private safeFileBaseName(value: string): string {
    return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '').slice(0, 90) || 'research-work';
  }
}

export const repositoryApiService = new RepositoryApiService();
