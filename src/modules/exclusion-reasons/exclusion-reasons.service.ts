import { db } from '../../config/firebase.js';

export interface ExclusionReasonLibrary {
  id: string;
  code: number;
  name: string;
  isActive: boolean;
  createdAt: string;
}

export interface GetExclusionReasonLibraryParams {
  search?: string;
  onlyActive?: boolean | string;
  pageNumber?: number;
  pageSize?: number;
}

export interface CreateExclusionReasonRequest {
  code: number;
  name: string;
}

const DEFAULT_REASONS: Array<{ code: number; name: string }> = [
  { code: 1, name: 'Not relevant to research questions' },
  { code: 2, name: 'Non-English publication' },
  { code: 3, name: 'Duplicate publication' },
  { code: 4, name: 'Short paper, extended abstract, or editorial' },
  { code: 5, name: 'Full text unavailable' },
  { code: 6, name: 'Out of target publication date range' },
];

export interface ExclusionReasonLibrariesResult {
  items: ExclusionReasonLibrary[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export class ExclusionReasonsService {
  private collection = db.collection('exclusionReasonLibraries');

  async getExclusionReasonLibraries(
    params?: GetExclusionReasonLibraryParams
  ): Promise<ExclusionReasonLibrariesResult> {
    const pageNumber = Math.max(1, Number(params?.pageNumber) || 1);
    const pageSize = Math.max(1, Number(params?.pageSize) || 10);

    const snapshot = await this.collection.get();
    if (snapshot.empty) {
      await this.seedDefaults();
      return this.getExclusionReasonLibraries(params);
    }

    let items: ExclusionReasonLibrary[] = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...(doc.data() as Omit<ExclusionReasonLibrary, 'id'>),
    }));

    if (params?.search && params.search.trim()) {
      const term = params.search.trim().toLowerCase();
      items = items.filter(
        (i) => i.name.toLowerCase().includes(term) || String(i.code).includes(term)
      );
    }

    if (params?.onlyActive !== undefined) {
      const onlyActiveBool = String(params.onlyActive) === 'true';
      if (onlyActiveBool) {
        items = items.filter((i) => i.isActive);
      }
    }

    items.sort((a, b) => a.code - b.code);

    const totalCount = items.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const startIndex = (pageNumber - 1) * pageSize;
    const pagedItems = items.slice(startIndex, startIndex + pageSize);

    return {
      items: pagedItems,
      pageNumber,
      pageSize,
      totalCount,
      totalPages,
    };
  }

  async getById(id: string): Promise<ExclusionReasonLibrary | null> {
    const doc = await this.collection.doc(id).get();
    if (!doc.exists) return null;
    return { id: doc.id, ...(doc.data() as Omit<ExclusionReasonLibrary, 'id'>) };
  }

  async createBulk(data: CreateExclusionReasonRequest[]): Promise<ExclusionReasonLibrary[]> {
    const now = new Date().toISOString();
    const batch = db.batch();
    const created: ExclusionReasonLibrary[] = [];

    for (const item of data) {
      const docRef = this.collection.doc();
      const entity: ExclusionReasonLibrary = {
        id: docRef.id,
        code: Number(item.code),
        name: item.name.trim(),
        isActive: true,
        createdAt: now,
      };
      batch.set(docRef, entity);
      created.push(entity);
    }

    await batch.commit();
    return created;
  }

  async delete(id: string): Promise<boolean> {
    const docRef = this.collection.doc(id);
    const doc = await docRef.get();
    if (!doc.exists) return false;
    await docRef.delete();
    return true;
  }

  async toggleActive(id: string): Promise<ExclusionReasonLibrary | null> {
    const docRef = this.collection.doc(id);
    const doc = await docRef.get();
    if (!doc.exists) return null;

    const current = doc.data() as ExclusionReasonLibrary;
    const updated = {
      ...current,
      id: doc.id,
      isActive: !current.isActive,
    };

    await docRef.update({ isActive: updated.isActive });
    return updated;
  }

  private async seedDefaults(): Promise<void> {
    const now = new Date().toISOString();
    const batch = db.batch();

    for (const item of DEFAULT_REASONS) {
      const docRef = this.collection.doc();
      batch.set(docRef, {
        id: docRef.id,
        code: item.code,
        name: item.name,
        isActive: true,
        createdAt: now,
      });
    }

    await batch.commit();
  }
}
