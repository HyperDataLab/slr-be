import axios from 'axios';
import { createHash } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { AppError } from '../../shared/errors/app-error.js';
import { hydratePaper } from './paper-assets.js';
import { findPaperById } from './paper-lookup.js';
import type { Paper } from './papers.types.js';
import { cacheService } from '../../shared/cache/cache.service.js';

const logger = createLogger('PAPER_DISCOVERY');
const CACHE_COLLECTION = 'paperDiscoveryCache';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_RELATIONSHIPS = 100;
const MAX_CITATIONS = 100;
const MAX_GRAPH_NODES = 100;
const OPENALEX_FIELDS = 'id,display_name,title,doi,publication_year,cited_by_count,authorships,referenced_works,related_works';
const OPENALEX_ABSTRACT_FIELDS = 'id,doi,abstract_inverted_index';

interface OpenAlexAuthor {
  author?: { display_name?: string };
}

interface OpenAlexWork {
  id?: string;
  display_name?: string;
  title?: string;
  doi?: string | null;
  publication_year?: number | null;
  cited_by_count?: number;
  authorships?: OpenAlexAuthor[];
  referenced_works?: string[];
  related_works?: string[];
  abstract_inverted_index?: Record<string, number[]> | null;
}

interface CrossrefWorkResponse {
  message?: { abstract?: string };
}

export interface PaperAbstractDto {
  abstract: string | null;
  source: 'OPENALEX' | 'CROSSREF' | null;
}

interface OpenAlexListResponse {
  results?: OpenAlexWork[];
}

interface PaperNodeDto {
  id: string;
  title: string;
  year: number | null;
  authors: string | null;
  doi: string | null;
  citationCount: number;
}

interface CitationGraphDto {
  nodes: Array<PaperNodeDto & { depth: number; commonNeighborCount: number }>;
  edges: Array<{ sourcePaperId: string; targetPaperId: string; confidenceScore: number; relationType: 'REFERENCE' | 'CITATION' }>;
  intersections: Array<{ paperId: string; commonNeighborIds: string[] }>;
}

function cleanDoi(value?: string | null): string | undefined {
  const doi = value?.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  return doi || undefined;
}

function normalizeText(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function titleSimilarity(left: string, right: string): number {
  const a = new Set(normalizeText(left).split(/\s+/).filter((token) => token.length > 1));
  const b = new Set(normalizeText(right).split(/\s+/).filter((token) => token.length > 1));
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  return intersection / new Set([...a, ...b]).size;
}

function openAlexShortId(value?: string): string | undefined {
  const match = value?.match(/(?:openalex\.org\/)?(W\d+)\/?$/i);
  return match?.[1]?.toUpperCase();
}

function mapWork(work: OpenAlexWork): PaperNodeDto | undefined {
  const id = openAlexShortId(work.id);
  const title = (work.display_name || work.title || '').trim();
  if (!id || !title) return undefined;
  const authors = (work.authorships || [])
    .map((authorship) => authorship.author?.display_name?.trim())
    .filter((name): name is string => Boolean(name))
    .slice(0, 8)
    .join(', ');
  return {
    id: `openalex:${id}`,
    title,
    year: typeof work.publication_year === 'number' ? work.publication_year : null,
    authors: authors || null,
    doi: cleanDoi(work.doi) || null,
    citationCount: typeof work.cited_by_count === 'number' ? work.cited_by_count : 0,
  };
}

function cacheId(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function reconstructAbstract(index?: Record<string, number[]> | null): string | null {
  if (!index) return null;
  const words: Array<{ position: number; word: string }> = [];
  for (const [word, positions] of Object.entries(index)) {
    for (const position of positions) {
      if (Number.isInteger(position) && position >= 0) words.push({ position, word });
    }
  }
  words.sort((left, right) => left.position - right.position);
  const text = words.map(({ word }) => word).join(' ').replace(/\s+/g, ' ').trim();
  return text || null;
}

function cleanCrossrefAbstract(value?: string): string | null {
  if (!value) return null;
  const text = value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
  return text || null;
}

export class PaperDiscoveryService {
  private readonly baseUrl = env.OPENALEX_BASE_URL.replace(/\/$/, '');

  private async cached<T>(
    key: string,
    loader: () => Promise<T>,
    options: { readTimeoutMs?: number; writeTimeoutMs?: number; shouldWrite?: (value: T) => boolean } = {},
  ): Promise<T> {
    const id = cacheId(key);
    const redisKey = `paper-discovery:${id}`;
    const redisCached = await cacheService.get<{ value: T; expiresAtMs: number }>(redisKey);
    if (redisCached && redisCached.expiresAtMs > Date.now()) return redisCached.value;
    if (redisCached) await cacheService.delete(redisKey);

    const ref = db.collection(CACHE_COLLECTION).doc(id);
    try {
      const snapshot = options.readTimeoutMs
        ? await withTimeout(ref.get(), options.readTimeoutMs, 'Citation cache read timed out')
        : await ref.get();
      const data = snapshot.data();
      const expiresAt = data?.expiresAt?.toDate?.().getTime?.();
      if (snapshot.exists && typeof expiresAt === 'number' && expiresAt > Date.now() && data?.value !== undefined) {
        const value = data.value as T;
        await cacheService.set(redisKey, { value, expiresAtMs: expiresAt }, expiresAt - Date.now());
        return value;
      }
    } catch (error) {
      logger.warn({ err: error }, 'Could not read paper discovery cache; fetching provider data');
    }

    const value = await loader();
    if (options.shouldWrite && !options.shouldWrite(value)) return value;
    try {
      const now = Date.now();
      const write = ref.set({ value, createdAt: new Date(now), expiresAt: new Date(now + CACHE_TTL_MS) });
      if (options.writeTimeoutMs) await withTimeout(write, options.writeTimeoutMs, 'Citation cache write timed out');
      else await write;
    } catch (error) {
      logger.warn({ err: error }, 'Could not write paper discovery cache');
    }
    await cacheService.set(redisKey, { value, expiresAtMs: Date.now() + CACHE_TTL_MS }, CACHE_TTL_MS);
    return value;
  }

  private async request<T>(
    path: string,
    params: Record<string, string | number | undefined> = {},
    timeoutMs = 15000,
  ): Promise<T> {
    try {
      const response = await axios.get<T>(`${this.baseUrl}${path}`, {
        params: {
          ...params,
          ...(env.OPENALEX_API_KEY ? { api_key: env.OPENALEX_API_KEY } : {}),
          ...(env.OPENALEX_MAILTO ? { mailto: env.OPENALEX_MAILTO } : {}),
        },
        headers: { Accept: 'application/json', 'User-Agent': env.OPENALEX_MAILTO ? `SLR System (mailto:${env.OPENALEX_MAILTO})` : 'SLR System' },
        timeout: timeoutMs,
      });
      return response.data;
    } catch (error) {
      logger.warn({ err: error, path }, 'OpenAlex paper discovery request failed');
      const status = axios.isAxiosError(error) && error.response?.status === 429 ? 503 : 502;
      throw new AppError('OpenAlex paper discovery is temporarily unavailable', status, 'PAPER_DISCOVERY_UNAVAILABLE');
    }
  }

  async getAbstract(paperId: string, requestedDoi?: string): Promise<PaperAbstractDto> {
    const openAlexId = paperId.replace(/^openalex:/i, '');
    if (!/^W\d+$/i.test(openAlexId)) {
      throw new AppError('A valid OpenAlex work ID is required', 400, 'INVALID_OPENALEX_WORK_ID');
    }
    const doiHint = cleanDoi(requestedDoi);
    const validDoi = doiHint && /^10\.\d{4,9}\/\S+$/i.test(doiHint) ? doiHint : undefined;

    return this.cached(`abstract:v1:${openAlexId.toUpperCase()}:${validDoi?.toLowerCase() || ''}`, async () => {
      const lookupOpenAlex = async () => {
        try {
          const work = await this.request<OpenAlexWork>(`/works/${openAlexId.toUpperCase()}`, {
            select: OPENALEX_ABSTRACT_FIELDS,
          }, 4000);
          return {
            abstract: reconstructAbstract(work.abstract_inverted_index),
          };
        } catch (error) {
          logger.warn({ err: error, paperId: openAlexId }, 'Could not retrieve abstract from OpenAlex');
          return { abstract: null };
        }
      };

      const lookupCrossref = async (doi: string): Promise<string | null> => {
        try {
          const response = await axios.get<CrossrefWorkResponse>(
            `${env.CROSSREF_BASE_URL.replace(/\/$/, '')}/works/${encodeURIComponent(doi)}`,
            {
              ...(env.CROSSREF_MAILTO ? { params: { mailto: env.CROSSREF_MAILTO } } : {}),
              headers: { Accept: 'application/json', 'User-Agent': env.CROSSREF_MAILTO ? `SLR System (mailto:${env.CROSSREF_MAILTO})` : 'SLR System' },
              timeout: 4000,
            },
          );
          return cleanCrossrefAbstract(response.data.message?.abstract);
        } catch (error) {
          logger.warn({ err: error, doi }, 'Could not retrieve abstract from Crossref');
          return null;
        }
      };

      const openAlexPromise = lookupOpenAlex();
      const crossrefPromise = validDoi ? lookupCrossref(validDoi) : Promise.resolve(null);
      const [openAlex, crossrefAbstract] = await Promise.all([openAlexPromise, crossrefPromise]);
      if (openAlex.abstract) return { abstract: openAlex.abstract, source: 'OPENALEX' };
      if (crossrefAbstract) return { abstract: crossrefAbstract, source: 'CROSSREF' };

      return { abstract: null, source: null };
    }, {
      readTimeoutMs: 300,
      writeTimeoutMs: 300,
      shouldWrite: (value) => value.abstract !== null,
    });
  }

  private async resolveWork(paperId: string): Promise<OpenAlexWork | null> {
    const { doc } = await findPaperById(paperId);
    const paper = await hydratePaper({ id: doc.id, ...doc.data() } as Paper);
    const candidateDoi = cleanDoi(paper.doi || paper.normalizedDoi);
    const doi = candidateDoi && /^10\.\d{4,9}\/\S+$/i.test(candidateDoi) ? candidateDoi : undefined;
    const title = paper.title?.trim();
    if (!doi && !title) return null;

    const identity = doi ? `doi:${doi.toLowerCase()}` : `title:${normalizeText(title || '')}`;
    return this.cached(`resolve:${identity}`, async () => {
      if (doi) {
        const byDoi = await this.request<OpenAlexListResponse>('/works', {
          filter: `doi:https://doi.org/${doi}`,
          per_page: 1,
          select: OPENALEX_FIELDS,
        });
        if (byDoi.results?.[0]) return byDoi.results[0];
      }
      if (!title) return null;

      const search = await this.request<OpenAlexListResponse>('/works', {
        search: title,
        per_page: 10,
        select: OPENALEX_FIELDS,
      });
      const candidates = search.results || [];
      const exactMatches = candidates
        .filter((work) => normalizeText(work.display_name || work.title || '') === normalizeText(title))
        .sort((left, right) => {
          if (paper.year == null) return 0;
          const leftDistance = left.publication_year == null ? Number.MAX_SAFE_INTEGER : Math.abs(left.publication_year - paper.year);
          const rightDistance = right.publication_year == null ? Number.MAX_SAFE_INTEGER : Math.abs(right.publication_year - paper.year);
          return leftDistance - rightDistance;
        });
      if (exactMatches[0]) return exactMatches[0];

      const ranked = candidates
        .map((work) => {
          const similarity = titleSimilarity(title, work.display_name || work.title || '');
          const yearMatches = paper.year == null || work.publication_year == null || Math.abs(paper.year - work.publication_year) <= 2;
          return { work, similarity, yearMatches };
        })
        .filter((item) => item.yearMatches)
        .sort((left, right) => right.similarity - left.similarity);
      return ranked[0]?.similarity >= 0.72 ? ranked[0].work : null;
    });
  }

  private async worksByIds(ids: string[]): Promise<OpenAlexWork[]> {
    const uniqueIds = [...new Set(ids.map(openAlexShortId).filter((id): id is string => Boolean(id)))].slice(0, MAX_RELATIONSHIPS);
    if (!uniqueIds.length) return [];
    const chunks: string[][] = [];
    for (let index = 0; index < uniqueIds.length; index += 100) chunks.push(uniqueIds.slice(index, index + 100));
    const responses = await Promise.all(chunks.map((chunk) => this.request<OpenAlexListResponse>('/works', {
      filter: `ids.openalex:${chunk.join('|')}`,
      per_page: chunk.length,
      select: OPENALEX_FIELDS,
    })));
    return responses.flatMap((response) => response.results || []);
  }

  private async referencesFor(work: OpenAlexWork): Promise<PaperNodeDto[]> {
    return (await this.worksByIds(work.referenced_works || [])).map(mapWork).filter((node): node is PaperNodeDto => Boolean(node));
  }

  private async citationWorksFor(work: OpenAlexWork, limit = MAX_CITATIONS): Promise<OpenAlexWork[]> {
    const id = openAlexShortId(work.id);
    if (!id) return [];
    const response = await this.request<OpenAlexListResponse>('/works', {
      filter: `cites:${id}`,
      sort: 'publication_date:desc',
      per_page: limit,
      select: OPENALEX_FIELDS,
    });
    return response.results || [];
  }

  private async citationsFor(work: OpenAlexWork): Promise<PaperNodeDto[]> {
    return (await this.citationWorksFor(work))
      .map(mapWork)
      .filter((node): node is PaperNodeDto => Boolean(node));
  }

  async getReferences(paperId: string): Promise<PaperNodeDto[]> {
    const work = await this.resolveWork(paperId);
    if (!work) return [];
    const id = openAlexShortId(work.id);
    if (!id) return [];
    return this.cached(`references:${id}`, () => this.referencesFor(work));
  }

  async getCitations(paperId: string): Promise<PaperNodeDto[]> {
    const work = await this.resolveWork(paperId);
    if (!work) return [];
    const id = openAlexShortId(work.id);
    if (!id) return [];
    return this.cached(`citations:${id}`, () => this.citationsFor(work));
  }

  async getGraph(paperId: string, depth: number): Promise<CitationGraphDto> {
    const work = await this.resolveWork(paperId);
    const mappedRoot = work ? mapWork(work) : undefined;
    if (!work || !mappedRoot) return { nodes: [], edges: [], intersections: [] };
    const root = { ...mappedRoot, id: paperId };
    if (depth === 0) return { nodes: [{ ...root, depth: 0, commonNeighborCount: 0 }], edges: [], intersections: [] };
    const rootOpenAlexId = openAlexShortId(work.id);
    if (!rootOpenAlexId) return { nodes: [{ ...root, depth: 0, commonNeighborCount: 0 }], edges: [], intersections: [] };

    return this.cached(`graph:v2:${rootOpenAlexId}:${depth}`, async () => {
      type FrontierItem = { work: OpenAlexWork; graphId: string };
      const nodes = new Map<string, PaperNodeDto & { depth: number; commonNeighborCount: number }>([
        [paperId, { ...root, depth: 0, commonNeighborCount: 0 }],
      ]);
      const edges = new Map<string, CitationGraphDto['edges'][number]>();
      const visited = new Set<string>([rootOpenAlexId]);
      const firstLevelIds = new Set<string>();
      const commonNeighborCounts = new Map<string, number>();
      const intersections: CitationGraphDto['intersections'] = [];
      let frontier: FrontierItem[] = [{ work, graphId: paperId }];

      for (let level = 0; level < depth && frontier.length && nodes.size < MAX_GRAPH_NODES; level += 1) {
        const currentLayer = frontier.slice(0, level === 0 ? 1 : 50);
        const neighborsByNode: Array<{ current: FrontierItem; references: OpenAlexWork[]; citations: OpenAlexWork[] }> = [];
        for (let offset = 0; offset < currentLayer.length; offset += 5) {
          const batch = currentLayer.slice(offset, offset + 5);
          neighborsByNode.push(...await Promise.all(batch.map(async (current) => {
            const [references, citations] = await Promise.all([
              this.worksByIds(current.work.referenced_works || []),
              this.citationWorksFor(current.work, level === 0 ? 50 : 20),
            ]);
            return { current, references, citations };
          })));
        }

        const nextFrontier: FrontierItem[] = [];
        for (const { current, references, citations } of neighborsByNode) {
          const referenceLimit = level === 0 ? (depth === 1 ? 49 : 25) : 20;
          const citationLimit = level === 0 ? (depth === 1 ? 50 : 25) : 20;
          const commonNeighborIds = new Set<string>();
          const addNeighbor = (neighbor: OpenAlexWork, relationType: 'REFERENCE' | 'CITATION') => {
            const shortId = openAlexShortId(neighbor.id);
            const mapped = mapWork(neighbor);
            if (!shortId || !mapped) return;
            const graphId = shortId === rootOpenAlexId ? paperId : `openalex:${shortId}`;

            if (!nodes.has(graphId) && nodes.size < MAX_GRAPH_NODES) {
              nodes.set(graphId, { ...mapped, id: graphId, depth: level + 1, commonNeighborCount: 0 });
            }
            if (!nodes.has(graphId)) return;

            const sourcePaperId = relationType === 'REFERENCE' ? current.graphId : graphId;
            const targetPaperId = relationType === 'REFERENCE' ? graphId : current.graphId;
            edges.set(`${sourcePaperId}->${targetPaperId}`, {
              sourcePaperId,
              targetPaperId,
              confidenceScore: 1,
              relationType,
            });

            if (level === 0 && graphId !== paperId) firstLevelIds.add(graphId);
            else if (level === 1 && firstLevelIds.has(graphId) && graphId !== current.graphId && graphId !== paperId) {
              commonNeighborIds.add(graphId);
            }

            if (!visited.has(shortId)) {
              visited.add(shortId);
              nextFrontier.push({ work: neighbor, graphId });
            }
          };

          for (const neighbor of references.slice(0, referenceLimit)) addNeighbor(neighbor, 'REFERENCE');
          for (const neighbor of citations.slice(0, citationLimit)) addNeighbor(neighbor, 'CITATION');
          if (level === 1) {
            for (const id of commonNeighborIds) commonNeighborCounts.set(id, (commonNeighborCounts.get(id) || 0) + 1);
            intersections.push({ paperId: current.graphId, commonNeighborIds: [...commonNeighborIds] });
          }
        }
        frontier = nextFrontier;
      }

      for (const [id, count] of commonNeighborCounts) {
        const node = nodes.get(id);
        if (node) node.commonNeighborCount = count;
      }
      return { nodes: [...nodes.values()], edges: [...edges.values()], intersections };
    });
  }

  async getSuggestions(paperId: string, limit: number): Promise<PaperNodeDto[]> {
    const work = await this.resolveWork(paperId);
    if (!work) return [];
    const id = openAlexShortId(work.id);
    if (!id) return [];
    return this.cached(`suggestions:${id}:${limit}`, async () =>
      (await this.worksByIds((work.related_works || []).slice(0, limit)))
        .map(mapWork)
        .filter((node): node is PaperNodeDto => Boolean(node)),
    );
  }

  async getTopCited(limit: number): Promise<PaperNodeDto[]> {
    return this.cached(`top-cited:${limit}`, async () => {
      const response = await this.request<OpenAlexListResponse>('/works', {
        sort: 'cited_by_count:desc',
        per_page: limit,
        select: OPENALEX_FIELDS,
      });
      return (response.results || []).map(mapWork).filter((node): node is PaperNodeDto => Boolean(node));
    });
  }
}

export const paperDiscoveryService = new PaperDiscoveryService();
