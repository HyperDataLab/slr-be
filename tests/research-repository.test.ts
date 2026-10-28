import { describe, expect, it } from 'vitest';
import { canonicalMetadataSchema } from '../src/modules/research-repository/repository.types.js';
import { identifierKey, normalizeDoi, normalizeOpenAlexId, ResearchRepositoryService, workIdForIdentifiers } from '../src/modules/research-repository/research-repository.service.js';
import { buildRepositoryStorageLocation } from '../src/modules/research-repository/repository-storage-location.js';

class MemoryFirestore {
  readonly data = new Map<string, Record<string, any>>();
  collection(name: string) { return new MemoryCollection(this, name); }
  async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    return fn({
      get: (ref: any) => ref.get(),
      set: (ref: any, data: Record<string, any>, options?: { merge?: boolean }) => ref.set(data, options),
      update: (ref: any, data: Record<string, any>) => ref.update(data),
    });
  }
}
class MemoryCollection {
  constructor(private db: MemoryFirestore, private path: string) {}
  doc(id: string) { return new MemoryDoc(this.db, `${this.path}/${id}`); }
  where(field: string, _operator: string, value: unknown) { return new MemoryQuery(this.db, this.path, field, value); }
  orderBy(_field: string) { return new MemoryAllQuery(this.db, this.path); }
}
class MemoryAllQuery {
  constructor(private db: MemoryFirestore, private path: string) {}
  async get() {
    const refs = [...this.db.data.keys()].filter((path) => path.startsWith(`${this.path}/`) && !path.slice(this.path.length + 1).includes('/'))
      .map((path) => new MemoryDoc(this.db, path));
    const docs = await Promise.all(refs.map((ref) => ref.get()));
    return { docs };
  }
}
class MemoryQuery {
  constructor(private db: MemoryFirestore, private path: string, private field: string, private value: unknown) {}
  async get() {
    const refs = [...this.db.data.entries()].filter(([path, data]) => path.startsWith(`${this.path}/`) && !path.slice(this.path.length + 1).includes('/') && data[this.field] === this.value)
      .map(([path]) => new MemoryDoc(this.db, path));
    const docs = await Promise.all(refs.map((ref) => ref.get()));
    return { docs };
  }
}
class MemoryDoc {
  id: string;
  constructor(private db: MemoryFirestore, readonly path: string) { this.id = path.split('/').pop()!; }
  collection(name: string) { return new MemoryCollection(this.db, `${this.path}/${name}`); }
  async get() {
    const data = this.db.data.get(this.path);
    return { id: this.id, ref: this, exists: data !== undefined, data: () => data && structuredClone(data) };
  }
  async set(value: Record<string, any>, options?: { merge?: boolean }) {
    this.db.data.set(this.path, options?.merge ? { ...this.db.data.get(this.path), ...structuredClone(value) } : structuredClone(value));
  }
  async update(value: Record<string, any>) { this.db.data.set(this.path, { ...this.db.data.get(this.path), ...value }); }
}

describe('Research Repository identity and schema', () => {
  it('normalizes DOI resolver URLs and DOI prefixes', () => {
    expect(normalizeDoi('https://doi.org/10.1000/ABC.123')).toBe('10.1000/abc.123');
    expect(normalizeDoi(' DOI: 10.5555/Example ')).toBe('10.5555/example');
    expect(normalizeDoi('not-a-doi')).toBeUndefined();
  });

  it('normalizes canonical OpenAlex work identifiers', () => {
    expect(normalizeOpenAlexId('https://openalex.org/w12345')).toBe('https://openalex.org/W12345');
    expect(normalizeOpenAlexId('X123')).toBeUndefined();
  });

  it('derives stable opaque IDs from trusted identifiers, never raw DOI strings', () => {
    const id = workIdForIdentifiers('10.1000/example');
    expect(id).toMatch(/^work_[a-f0-9]{40}$/);
    expect(workIdForIdentifiers('10.1000/example')).toBe(id);
    expect(identifierKey('doi', '10.1000/example')).toBe(identifierKey('DOI', '10.1000/example'));
    expect(workIdForIdentifiers(undefined, undefined, {}, 'project-a:paper-1')).toBe(workIdForIdentifiers(undefined, undefined, {}, 'project-a:paper-1'));
  });

  it('validates canonical bibliography fields and accepts metadata-only Works', () => {
    const parsed = canonicalMetadataSchema.parse({ title: 'A study', normalizedTitle: 'a study' });
    expect(parsed.authors).toEqual([]);
    expect(parsed.keywords).toEqual([]);
    expect(() => canonicalMetadataSchema.parse({ title: '', normalizedTitle: '' })).toThrow();
  });

  it('builds a journal, volume and OpenAlex hierarchy with a single primary topic', () => {
    const metadata = canonicalMetadataSchema.parse({
      title: 'A study', normalizedTitle: 'a study', journal: 'Journal of Example', journalIssn: '1234-567X', volume: '12',
    });
    expect(buildRepositoryStorageLocation('work_abc', metadata, {
      primaryTopicId: 'https://openalex.org/T123', topicIds: ['https://openalex.org/T123', 'https://openalex.org/T456'],
      subfieldIds: ['https://openalex.org/S2'], fieldIds: ['https://openalex.org/F3'], domainIds: ['https://openalex.org/D4'],
    })).toBe('j/i-1234567x/v/12/d/d4/f/f3/s/s2/t/t123/w/ccb9c9a3b007');
  });

  it('resolves concurrent DOI imports to one Work and shares ready artifacts across projects', async () => {
    const memory = new MemoryFirestore();
    const repository = new ResearchRepositoryService(memory as any);
    const input = {
      metadata: { title: 'A study', normalizedTitle: 'a study', doi: '10.1000/example' },
      identifier: { doi: '10.1000/example' },
      source: { provider: 'CROSSREF', originalMetadata: { title: 'A study' } },
      projectId: 'project-a',
    };
    const [first, second] = await Promise.all([repository.resolveOrCreateWork(input), repository.resolveOrCreateWork(input)]);
    expect(first.workId).toBe(second.workId);
    await repository.registerArtifact({ workId: first.workId, kind: 'SOURCE_PDF', publicId: 'repo/a.pdf', contentType: 'application/pdf', projectId: 'project-a' });
    expect((await repository.listArtifactsForProject(first.workId, 'project-a'))).toHaveLength(1);
    expect(await repository.listArtifactsForProject(first.workId, 'project-b')).toHaveLength(1);

    const stableLocation = await repository.getStorageLocation(first.workId);
    await repository.resolveOrCreateWork({
      ...input,
      projectId: 'project-b',
      metadata: { ...input.metadata, journal: 'Renamed Journal', volume: '99' },
      source: { provider: 'CROSSREF_REFRESH' },
    });
    expect(await repository.getStorageLocation(first.workId)).toBe(stableLocation);
  });

  it('stores artifact provenance and keeps it when the artifact is registered again without one', async () => {
    const memory = new MemoryFirestore();
    const repository = new ResearchRepositoryService(memory as any);
    const { workId } = await repository.resolveOrCreateWork({
      metadata: { title: 'A study', normalizedTitle: 'a study', doi: '10.1000/provenance' }, identifier: { doi: '10.1000/provenance' },
      source: { provider: 'TEST' }, projectId: 'project-a',
    });
    const provenance = {
      producer: { type: 'SYSTEM_DERIVED' as const, name: 'slr-tei-parser', version: 'slr-tei-parser/1', model: null, promptVersions: null },
      parserVersion: 'slr-tei-parser/1',
    };
    await repository.registerArtifact({
      workId, kind: 'STRUCTURED_SECTIONS', artifactId: 'sections-1', publicId: 'repo/sections', contentType: 'application/json',
      sourceArtifactId: 'tei-1', processingRunId: 'run-1', provenance,
    });
    await repository.registerArtifact({ workId, kind: 'STRUCTURED_SECTIONS', artifactId: 'sections-1', publicId: 'repo/sections', contentType: 'application/json' });

    const [artifact] = await repository.listArtifacts(workId);
    expect(artifact).toMatchObject({ artifactId: 'sections-1', kind: 'STRUCTURED_SECTIONS', sourceArtifactId: null, provenance });
    await repository.registerArtifact({ workId, kind: 'SOURCE_PDF', artifactId: 'pdf-1', publicId: 'repo/a.pdf', contentType: 'application/pdf' });
    expect((await repository.listArtifacts(workId)).find((item) => item.artifactId === 'pdf-1')).not.toHaveProperty('provenance');
  });

  it('rejects conflicting identifier maps and records an unresolved conflict', async () => {
    const memory = new MemoryFirestore();
    memory.data.set(`researchIdentifiers/${identifierKey('doi', '10.1000/example')}`, { workId: 'work-one' });
    memory.data.set(`researchIdentifiers/${identifierKey('openalex', 'https://openalex.org/W123')}`, { workId: 'work-two' });
    const repository = new ResearchRepositoryService(memory as any);
    await expect(repository.resolveOrCreateWork({
      metadata: { title: 'A study', normalizedTitle: 'a study' },
      identifier: { doi: '10.1000/example', openAlexId: 'https://openalex.org/W123' },
      source: { provider: 'TEST' }, projectId: 'project-a',
    })).rejects.toMatchObject({ code: 'IDENTIFIER_CONFLICT' });
    expect([...memory.data.keys()].some((key) => key.startsWith('researchIdentityConflicts/'))).toBe(true);
  });
});
