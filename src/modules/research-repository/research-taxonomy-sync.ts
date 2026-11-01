import { AppError } from '../../shared/errors/app-error.js';
import { createLogger } from '../../config/logger.js';
import { OpenAlexTaxonomyService } from '../picoc-wizard/openalex-taxonomy.service.js';
import type { TaxonomyItem, TaxonomyLevel } from '../picoc-wizard/openalex-taxonomy.schemas.js';
import { researchTaxonomy, type ResearchTaxonomyNode } from './research-taxonomy.service.js';

const logger = createLogger('RESEARCH_TAXONOMY_SYNC');
const TAXONOMY_VERSION = 'openalex-2026-10';
const PAGE_SIZE = 100;
const MAX_RATE_LIMIT_RETRIES = 20;
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type ResearchTaxonomySyncCounts = { domains: number; fields: number; subfields: number; topics: number };
export type ResearchTaxonomySyncState = {
  status: 'idle' | 'running' | 'completed' | 'failed';
  phase: string;
  counts: ResearchTaxonomySyncCounts;
  taxonomyVersion: string | null;
  synchronizedAt: string | null;
  error: string | null;
};

const emptyCounts = (): ResearchTaxonomySyncCounts => ({ domains: 0, fields: 0, subfields: 0, topics: 0 });
let state: ResearchTaxonomySyncState = {
  status: 'idle', phase: '', counts: emptyCounts(), taxonomyVersion: null, synchronizedAt: null, error: null,
};

export function getResearchTaxonomySyncState(): ResearchTaxonomySyncState {
  return { ...state, counts: { ...state.counts } };
}

export function startResearchTaxonomySync(): ResearchTaxonomySyncState {
  if (state.status === 'running') return getResearchTaxonomySyncState();
  state = { status: 'running', phase: 'Fetching domains', counts: emptyCounts(), taxonomyVersion: null, synchronizedAt: null, error: null };
  void synchronizeResearchTaxonomy((phase, counts) => {
    state = { ...state, phase, counts: { ...counts } };
  }).then((result) => {
    state = { status: 'completed', phase: 'Complete', counts: result.counts, taxonomyVersion: TAXONOMY_VERSION, synchronizedAt: result.synchronizedAt, error: null };
    logger.info({ ...result.counts, taxonomyVersion: TAXONOMY_VERSION, synchronizedAt: result.synchronizedAt }, 'Repository taxonomy sync completed');
  }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Taxonomy sync failed';
    state = { ...state, status: 'failed', phase: 'Failed', error: message };
    logger.error({ err: error }, 'Repository taxonomy sync failed');
  });
  return getResearchTaxonomySyncState();
}

function shortId(openAlexId: string): string {
  const match = openAlexId.match(/^https:\/\/openalex\.org\/(?:domains\/(\d+)|fields\/(\d+)|subfields\/(\d+)|(T\d+))$/);
  if (!match) throw new Error(`Unexpected OpenAlex taxonomy ID: ${openAlexId}`);
  if (match[1]) return `D${match[1]}`;
  if (match[2]) return `F${match[2]}`;
  if (match[3]) return `S${match[3]}`;
  return match[4]!;
}

async function browseAll(service: OpenAlexTaxonomyService, level: TaxonomyLevel, parentId?: string): Promise<TaxonomyItem[]> {
  const items: TaxonomyItem[] = [];
  let cursor: string | undefined;
  do {
    let page: Awaited<ReturnType<OpenAlexTaxonomyService['browse']>> | undefined;
    for (let attempt = 1; ; attempt += 1) {
      try {
        page = await service.browse({ level, ...(parentId ? { parentId } : {}), ...(cursor ? { cursor } : {}), limit: PAGE_SIZE });
        break;
      } catch (error) {
        if (!(error instanceof AppError) || error.code !== 'OPENALEX_RATE_LIMITED' || attempt >= MAX_RATE_LIMIT_RETRIES) {
          const message = error instanceof Error ? error.message : 'Unknown provider error';
          throw new Error(`OpenAlex ${level} request${parentId ? ` for ${parentId}` : ''} failed: ${message}`);
        }
        await delay(1100);
      }
    }
    if (!page) throw new Error(`OpenAlex returned no ${level} page`);
    items.push(...page.items);
    if (page.nextCursor && page.nextCursor === cursor) throw new Error(`OpenAlex cursor did not advance for ${level}`);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return items;
}

function toResearchNode(item: TaxonomyItem, synchronizedAt: string): ResearchTaxonomyNode {
  const parent = item.parent;
  if (item.level !== 'domain' && !parent) throw new Error(`OpenAlex ${item.level} ${item.id} is missing its parent`);
  return {
    id: shortId(item.id), openAlexId: item.id, label: item.label, level: item.level,
    ...(parent ? { parentId: shortId(parent.id), parentOpenAlexId: parent.id } : {}),
    taxonomyVersion: TAXONOMY_VERSION, synchronizedAt,
  };
}

export async function synchronizeResearchTaxonomy(
  onProgress?: (phase: string, counts: ResearchTaxonomySyncCounts) => void,
): Promise<{ counts: ResearchTaxonomySyncCounts; synchronizedAt: string; nodeCount: number }> {
  const service = new OpenAlexTaxonomyService();
  const allItems: TaxonomyItem[] = [];
  const counts = emptyCounts();
  const domains = await browseAll(service, 'domain');
  if (!domains.length) throw new Error('OpenAlex returned no domains; refusing to mark taxonomy as synchronized');
  allItems.push(...domains);
  counts.domains = domains.length;
  onProgress?.('Fetching fields', { ...counts });

  for (const [domainIndex, domain] of domains.entries()) {
    const fields = await browseAll(service, 'field', domain.id);
    allItems.push(...fields);
    counts.fields += fields.length;
    onProgress?.(`Fetching subfields (${domainIndex + 1}/${domains.length} domains)`, { ...counts });
    for (const field of fields) {
      const subfields = await browseAll(service, 'subfield', field.id);
      allItems.push(...subfields);
      counts.subfields += subfields.length;
      onProgress?.(`Fetching topics (${counts.subfields} subfields)`, { ...counts });
      for (const subfield of subfields) {
        const topics = await browseAll(service, 'topic', subfield.id);
        allItems.push(...topics);
        counts.topics += topics.length;
      }
    }
  }
  if (!counts.fields || !counts.subfields || !counts.topics) {
    throw new Error(`OpenAlex taxonomy is incomplete (fields=${counts.fields}, subfields=${counts.subfields}, topics=${counts.topics}); refusing to sync`);
  }
  const synchronizedAt = new Date().toISOString();
  const nodeCount = await researchTaxonomy.upsertNodes(allItems.map((item) => toResearchNode(item, synchronizedAt)), TAXONOMY_VERSION);
  return { counts, synchronizedAt, nodeCount };
}
