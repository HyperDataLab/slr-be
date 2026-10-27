import axios from 'axios';
import { FieldPath, type DocumentData, type Query } from 'firebase-admin/firestore';
import type { ArtifactKind, ArtifactRecord, CanonicalMetadata, ResearchWorkRecord } from '../research-repository/repository.types.js';
import type { PaperAnalysisRun } from '../paper-analysis/paper-analysis.service.js';
import { resolveAnalysisSchemaVersion } from '../paper-analysis/analysis-schema-registry.js';
import { db } from '../../config/firebase.js';
import { paperArtifactDeliveryUrl } from '../papers/paper-assets.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { normalizeDoi, normalizeOpenAlexId } from '../research-repository/research-repository.service.js';
import type { RepositoryApiClient } from './repository-api.auth.js';
import { canReadArtifact, canReadWork } from './repository-api.access.js';
import type { TaxonomyQuery, WorkSearchQuery } from './repository-api.schemas.js';

const taxonomyCollections = {
  domain: 'researchTaxonomyDomains', field: 'researchTaxonomyFields',
  subfield: 'researchTaxonomySubfields', topic: 'researchTaxonomyTopics',
} as const;
const classificationFields = {
  domain: 'domainIds', field: 'fieldIds', subfield: 'subfieldIds', topic: 'topicIds',
} as const;
const taxonomyRank = { domain: 0, field: 1, subfield: 2, topic: 3 } as const;
const MAX_CANDIDATES_PER_SEARCH = 1000;
const SCAN_BATCH_SIZE = 200;

export interface WorkArtifactDownload {
  artifact: ArtifactRecord;
  fileName: string;
  stream: NodeJS.ReadableStream;
  contentLength?: number;
  contentType: string;
}

function normalizeOpenAlexTaxonId(value: string): string {
  const short = value.trim().replace(/^https?:\/\/openalex\.org\//i, '').toUpperCase();
  if (!/^[DFST]\d+$/.test(short)) throw new BadRequestError('Taxonomy ID must be an OpenAlex Domain, Field, Subfield, or Topic ID', 'INVALID_TAXONOMY_ID');
  return `https://openalex.org/${short}`;
}

function taxonomyDocumentId(openAlexId: string): string {
  return openAlexId.replace(/^https?:\/\/openalex\.org\//i, '').replace(/[^A-Za-z0-9_-]/g, '_');
}

function bibliographyText(metadata: CanonicalMetadata): string {
  const authorNames = metadata.authors.map((author) => typeof author === 'string' ? author : author.name);
  return [
    metadata.title, metadata.normalizedTitle, metadata.abstract, metadata.doi, metadata.normalizedDoi,
    metadata.openAlexId, metadata.journal, metadata.venue, metadata.publisher, metadata.language,
    metadata.publicationType, ...metadata.keywords, ...authorNames,
  ].filter(Boolean).join(' ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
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
    throw Object.assign(new Error('Cursor is invalid or belongs to a different query'), { code: 'INVALID_CURSOR' });
  }
}

export class RepositoryApiService {
  async listTaxonomy(query: TaxonomyQuery) {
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
    };
  }

  async searchWorks(query: WorkSearchQuery, client: RepositoryApiClient) {
    const fingerprint = cursorFingerprint(query);
    let scanAfter = decodeCursor(query.cursor, fingerprint);
    const taxonomies = (['domain', 'field', 'subfield', 'topic'] as const)
      .filter((level) => query[`${level}Id`])
      .map((level) => ({ level, id: normalizeOpenAlexTaxonId(query[`${level}Id`]!) }))
      .sort((left, right) => taxonomyRank[right.level] - taxonomyRank[left.level]);
    const baseTaxon = taxonomies[0];
    const taxonomyFilters = taxonomies.map((item) => ({ field: classificationFields[item.level], id: item.id }));
    let baseQuery: Query<DocumentData> = db.collection('researchWorks');
    if (baseTaxon) baseQuery = baseQuery.where(`classification.${classificationFields[baseTaxon.level]}`, 'array-contains', baseTaxon.id);

    const results: Array<{ docId: string; work: ResearchWorkRecord; hasAnalysis: boolean }> = [];
    const analysisAvailability = new Map<string, boolean>();
    let scanned = 0;
    let exhausted = false;
    let lastScannedId = scanAfter;

    while (results.length <= query.limit && scanned < MAX_CANDIDATES_PER_SEARCH && !exhausted) {
      let pageQuery = baseQuery.orderBy(FieldPath.documentId());
      if (scanAfter) pageQuery = pageQuery.startAfter(scanAfter);
      const snapshot = await pageQuery.limit(SCAN_BATCH_SIZE).get();
      if (!snapshot.docs.length) { exhausted = true; break; }
      const remainingBudget = MAX_CANDIDATES_PER_SEARCH - scanned;
      const docs = snapshot.docs.slice(0, remainingBudget);
      scanned += docs.length;
      lastScannedId = docs[docs.length - 1]?.id || lastScannedId;
      scanAfter = lastScannedId;
      if (snapshot.docs.length < SCAN_BATCH_SIZE || docs.length < snapshot.docs.length) exhausted = true;

      const candidates = docs.map((doc) => ({ id: doc.id, work: doc.data() as ResearchWorkRecord }));
      const visibility = candidates.filter(({ work }) => canReadWork(work, client));
      const analysisIds = visibility.filter(({ work }) => work.contentAvailability?.hasAnalysis === undefined).map(({ id }) => id);
      await Promise.all(analysisIds.map(async (workId) => analysisAvailability.set(workId, await this.hasReadyAnalysis(workId, client))));

      for (const candidate of visibility) {
        const hasAnalysis = candidate.work.contentAvailability?.hasAnalysis ?? analysisAvailability.get(candidate.id) ?? false;
        if (this.matchesWork(candidate.work, query, taxonomyFilters, hasAnalysis)) {
          results.push({ docId: candidate.id, work: candidate.work, hasAnalysis });
          if (results.length > query.limit) break;
        }
      }
    }

    const hasExtra = results.length > query.limit;
    const pageResults = results.slice(0, query.limit);
    const nextCursor = hasExtra
      ? encodeCursor(pageResults[pageResults.length - 1].docId, fingerprint)
      : !exhausted && scanned >= MAX_CANDIDATES_PER_SEARCH && lastScannedId
        ? encodeCursor(lastScannedId, fingerprint)
        : null;
    return {
      items: pageResults.map(({ docId, work, hasAnalysis }) => this.workSummary(docId, work, hasAnalysis)),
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

  async getWorkArtifacts(workId: string, client: RepositoryApiClient, kind?: ArtifactKind, limit = 50): Promise<ArtifactRecord[]> {
    const work = await this.getWork(workId, client);
    const snapshot = await db.collection('researchWorks').doc(workId).collection('artifacts').orderBy('createdAt', 'desc').limit(500).get();
    return snapshot.docs.map((doc) => doc.data() as ArtifactRecord)
      .filter((artifact) => artifact.status === 'READY' && (!kind || artifact.kind === kind) && canReadArtifact(artifact, work, client))
      .slice(0, limit);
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
    const ext = artifact.contentType.includes('pdf') ? 'pdf'
      : artifact.contentType.includes('json') ? 'json'
        : artifact.contentType.includes('markdown') ? 'md'
          : artifact.contentType.includes('xml') ? 'xml' : 'bin';
    const fileName = `${this.safeFileBaseName(work.canonicalMetadata.title || workId)}.${ext}`;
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

  async getAnalysisRunArtifact(workId: string, runId: string, type: 'analysis-json' | 'fulltext-markdown' | 'source-pdf', client: RepositoryApiClient): Promise<ArtifactRecord> {
    const run = await this.getAnalysisRun(workId, runId, client);
    const artifactId = type === 'source-pdf'
      ? run.sourcePdfArtifactId
      : type === 'analysis-json'
        ? run.artifacts.analysisJson?.artifactId
        : run.artifacts.fullTextMarkdown?.artifactId;
    if (!artifactId) throw new NotFoundError('Analysis artifact not found', 'ARTIFACT_NOT_FOUND');
    return (await this.getWorkArtifact(workId, artifactId, client)).artifact;
  }

  async getTaxonomyNode(level: TaxonomyQuery['level'], openAlexId: string) {
    const id = normalizeOpenAlexTaxonId(openAlexId);
    const snapshot = await db.collection(taxonomyCollections[level]).doc(taxonomyDocumentId(id)).get();
    if (!snapshot.exists) throw new NotFoundError('Taxonomy node not found', 'TAXONOMY_NODE_NOT_FOUND');
    return snapshot.data();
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
    if (query.yearFrom !== undefined && (metadata.publicationYear === undefined || metadata.publicationYear < query.yearFrom)) return false;
    if (query.yearTo !== undefined && (metadata.publicationYear === undefined || metadata.publicationYear > query.yearTo)) return false;
    if (query.hasPdf !== undefined && Boolean(work.contentAvailability?.hasPdf) !== query.hasPdf) return false;
    if (query.hasFullText !== undefined && Boolean(work.contentAvailability?.hasFullText) !== query.hasFullText) return false;
    if (query.hasAnalysis !== undefined && hasAnalysis !== query.hasAnalysis) return false;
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
      metadata: work.canonicalMetadata,
      identifiers: work.identifiers,
      classification: work.classification,
      availability: {
        hasPdf: Boolean(work.contentAvailability?.hasPdf),
        hasFullText: Boolean(work.contentAvailability?.hasFullText),
        hasAnalysis,
        processingStatus: work.contentAvailability?.processingStatus || 'NOT_STARTED',
      },
      updatedAt: work.updatedAt,
      links: {
        self: `/api/public/v1/repository/works/${encodeURIComponent(workId)}`,
        metadata: `/api/public/v1/repository/works/${encodeURIComponent(workId)}/metadata`,
        artifacts: `/api/public/v1/repository/works/${encodeURIComponent(workId)}/artifacts`,
        analyses: `/api/public/v1/repository/works/${encodeURIComponent(workId)}/analysis-runs`,
      },
    };
  }

  private publicAnalysisRun(run: PaperAnalysisRun, artifacts: Map<string, ArtifactRecord>) {
    const analysis = run.artifacts['analysis-json'];
    const fullText = run.artifacts['fulltext-markdown'];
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
        sourcePdf: run.sourcePdfArtifactId ? this.analysisArtifactSummary(artifacts.get(run.sourcePdfArtifactId)) : null,
      },
      createdAt: run.createdAt,
      completedAt: run.completedAt || null,
    };
  }

  private analysisArtifactSummary(artifact: ArtifactRecord | undefined) {
    if (!artifact) return null;
    return {
      artifactId: artifact.artifactId,
      kind: artifact.kind,
      version: artifact.version,
      contentType: artifact.contentType,
      sizeBytes: artifact.sizeBytes,
      checksum: artifact.checksum,
      checksumAlgorithm: artifact.checksum ? 'SHA-256' : null,
      downloadUrl: `/api/public/v1/repository/works/${encodeURIComponent(artifact.workId)}/artifacts/${encodeURIComponent(artifact.artifactId)}/download`,
    };
  }

  private safeFileBaseName(value: string): string {
    return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '').slice(0, 90) || 'research-work';
  }
}

export const repositoryApiService = new RepositoryApiService();
