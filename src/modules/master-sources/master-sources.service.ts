import { db } from '../../config/firebase.js';
import { ConflictError } from '../../shared/errors/app-error.js';
import { cacheService } from '../../shared/cache/cache.service.js';

const MASTER_SOURCES_CACHE_KEY = 'master-sources:all';
const MASTER_SOURCES_CACHE_TTL_MS = 15_000;
const MASTER_SOURCE_USAGE_CACHE_PREFIX = 'master-sources:usage:';

export interface MasterSearchSource {
  id: string;
  sourceName: string;
  baseUrl: string;
  isActive: boolean;
  logoUrl?: string;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateMasterSearchSourceRequest {
  sourceName: string;
  baseUrl: string;
  isActive?: boolean;
  logoUrl?: string;
}

export interface UpdateMasterSearchSourceRequest {
  sourceName?: string;
  baseUrl?: string;
  isActive?: boolean;
  logoUrl?: string;
}

export interface MasterSourceFilters {
  isActive?: boolean | string;
  sourceName?: string;
}

const DEFAULT_SOURCES: Array<Omit<MasterSearchSource, 'id' | 'createdAt' | 'updatedAt' | 'usageCount'>> = [
  { sourceName: 'IEEE Xplore', baseUrl: 'https://ieeexplore.ieee.org', isActive: true, logoUrl: '' },
  { sourceName: 'ACM Digital Library', baseUrl: 'https://dl.acm.org', isActive: true, logoUrl: '' },
  { sourceName: 'Scopus', baseUrl: 'https://www.scopus.com', isActive: true, logoUrl: '' },
  { sourceName: 'ScienceDirect', baseUrl: 'https://www.sciencedirect.com', isActive: true, logoUrl: '' },
  { sourceName: 'PubMed', baseUrl: 'https://pubmed.ncbi.nlm.nih.gov', isActive: true, logoUrl: '' },
  { sourceName: 'Web of Science', baseUrl: 'https://www.webofscience.com', isActive: true, logoUrl: '' },
  { sourceName: 'Crossref', baseUrl: 'https://api.crossref.org', isActive: true, logoUrl: '' },
  { sourceName: 'Semantic Scholar', baseUrl: 'https://api.semanticscholar.org', isActive: true, logoUrl: '' },
  { sourceName: 'OpenAlex', baseUrl: 'https://api.openalex.org', isActive: true, logoUrl: '' },
];

export class MasterSourcesService {
  private collection = db.collection('masterSearchSources');

  async getAll(filters?: MasterSourceFilters): Promise<MasterSearchSource[]> {
    let sources = await cacheService.get<MasterSearchSource[]>(MASTER_SOURCES_CACHE_KEY);
    if (!sources) {
      const snapshot = await this.collection.get();
      if (snapshot.empty) {
        await this.seedDefaults();
        return this.getAll(filters);
      }

      const usageCounts = await this.getUsageCounts();
      sources = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...(doc.data() as Omit<MasterSearchSource, 'id'>),
        usageCount: usageCounts.get(doc.id) || 0,
      })).sort((a, b) => a.sourceName.localeCompare(b.sourceName));
      await cacheService.set(MASTER_SOURCES_CACHE_KEY, sources, MASTER_SOURCES_CACHE_TTL_MS);
    }

    if (filters?.sourceName && filters.sourceName.trim()) {
      const term = filters.sourceName.trim().toLowerCase();
      sources = sources.filter((s) => s.sourceName.toLowerCase().includes(term));
    }

    if (filters?.isActive !== undefined) {
      const activeBool = String(filters.isActive) === 'true';
      sources = sources.filter((s) => s.isActive === activeBool);
    }

    return sources.sort((a, b) => a.sourceName.localeCompare(b.sourceName));
  }

  async getAvailable(): Promise<Array<{ id: string; name: string }>> {
    const sources = await this.getAll({ isActive: true });
    return sources.map((s) => ({ id: s.id, name: s.sourceName }));
  }

  async getById(id: string): Promise<MasterSearchSource | null> {
    const doc = await this.collection.doc(id).get();
    if (!doc.exists) return null;
    return { id: doc.id, ...(doc.data() as Omit<MasterSearchSource, 'id'>) };
  }

  async create(data: CreateMasterSearchSourceRequest): Promise<MasterSearchSource> {
    const now = new Date().toISOString();
    const docRef = this.collection.doc();
    const newSource: MasterSearchSource = {
      id: docRef.id,
      sourceName: data.sourceName.trim(),
      baseUrl: data.baseUrl.trim(),
      isActive: data.isActive !== undefined ? data.isActive : true,
      logoUrl: data.logoUrl || '',
      usageCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    await docRef.set(newSource);
    await this.invalidateCaches();
    return newSource;
  }

  async update(id: string, data: UpdateMasterSearchSourceRequest): Promise<MasterSearchSource | null> {
    const docRef = this.collection.doc(id);
    const existing = await this.getById(id);
    if (!existing) return null;

    const updated: MasterSearchSource = {
      ...existing,
      ...(data.sourceName !== undefined ? { sourceName: data.sourceName.trim() } : {}),
      ...(data.baseUrl !== undefined ? { baseUrl: data.baseUrl.trim() } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(data.logoUrl !== undefined ? { logoUrl: data.logoUrl } : {}),
      updatedAt: new Date().toISOString(),
    };

    await docRef.set(updated);
    await this.invalidateCaches();
    return updated;
  }

  async toggleStatus(id: string): Promise<MasterSearchSource | null> {
    const existing = await this.getById(id);
    if (!existing) return null;
    return this.update(id, { isActive: !existing.isActive });
  }

  async getUsageCount(id: string): Promise<number> {
    const cacheKey = `${MASTER_SOURCE_USAGE_CACHE_PREFIX}${id}`;
    const cached = await cacheService.get<{ count: number }>(cacheKey);
    if (cached) return cached.count;
    const count = await this.loadUsageCount(id);
    await cacheService.set(cacheKey, { count }, MASTER_SOURCES_CACHE_TTL_MS);
    return count;
  }

  private async loadUsageCount(id: string): Promise<number> {
    const snapshot = await db.collectionGroup('searchSources').get();
    return snapshot.docs.reduce(
      (count, doc) => count + (doc.data().masterSourceId === id ? 1 : 0),
      0,
    );
  }

  async delete(id: string): Promise<boolean> {
    const docRef = this.collection.doc(id);
    const doc = await docRef.get();
    if (!doc.exists) return false;
    // Deletion is guarded by a fresh usage scan; a short-lived count cache must never allow deleting an in-use source.
    if (await this.loadUsageCount(id)) {
      throw new ConflictError('Search source is in use and cannot be deleted');
    }
    await docRef.delete();
    await this.invalidateCaches();
    return true;
  }

  private async getUsageCounts(): Promise<Map<string, number>> {
    const snapshot = await db.collectionGroup('searchSources').get();
    const usageCounts = new Map<string, number>();
    for (const doc of snapshot.docs) {
      const masterSourceId = doc.data().masterSourceId;
      if (typeof masterSourceId === 'string') {
        usageCounts.set(masterSourceId, (usageCounts.get(masterSourceId) || 0) + 1);
      }
    }
    return usageCounts;
  }

  private async seedDefaults(): Promise<void> {
    const now = new Date().toISOString();
    const batch = db.batch();

    for (const item of DEFAULT_SOURCES) {
      const docRef = this.collection.doc();
      batch.set(docRef, {
        id: docRef.id,
        ...item,
        usageCount: 0,
        createdAt: now,
        updatedAt: now,
      });
    }

    await batch.commit();
    await this.invalidateCaches();
  }

  private async invalidateCaches(): Promise<void> {
    await Promise.all([
      cacheService.delete(MASTER_SOURCES_CACHE_KEY),
      cacheService.deleteByPrefix(MASTER_SOURCE_USAGE_CACHE_PREFIX),
    ]);
  }
}
