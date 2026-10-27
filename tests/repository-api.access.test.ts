import { describe, expect, it } from 'vitest';
import { canReadArtifact, canReadWork } from '../src/modules/repository-api/repository-api.access.js';
import type { ArtifactRecord, ResearchWorkRecord } from '../src/modules/research-repository/repository.types.js';
import type { RepositoryApiClient } from '../src/modules/repository-api/repository-api.auth.js';

const client = (allowedProjectIds: string[]): RepositoryApiClient => ({
  clientId: 'test', apiKey: 'test-api-key-123456',
  scopes: ['repository:read', 'analysis:read', 'artifacts:download'], allowedProjectIds,
});

const work = (visibility: 'SYSTEM_WIDE' | 'PROJECT_SCOPED' | 'RESTRICTED', projects: string[]): ResearchWorkRecord => ({
  schemaVersion: 2,
  canonicalMetadata: { title: 'Test', normalizedTitle: 'test', authors: [], externalIdentifiers: {}, keywords: [] },
  identifiers: { external: {}, aliases: [] },
  classification: { topicIds: [], subfieldIds: [], fieldIds: [], domainIds: [] },
  storageLocation: 'test', currentArtifactIds: {},
  contentAvailability: { hasPdf: false, hasFullText: false, processingStatus: 'NOT_STARTED' },
  accessPolicy: { visibility, allowedProjectIds: projects },
  metadataProvenance: { source: 'test', sourcePriority: 0, retrievedAt: '2026-01-01', schemaVersion: 2 },
  createdAt: '2026-01-01', updatedAt: '2026-01-01',
});

const artifact = (visibility: 'SYSTEM_WIDE' | 'PROJECT_SCOPED' | 'RESTRICTED', projects: string[]): ArtifactRecord => ({
  artifactId: 'artifact-1', workId: 'work-1', kind: 'SOURCE_PDF', version: 1, checksum: null,
  contentType: 'application/pdf', storageProvider: 'CLOUDINARY', publicId: 'private-id',
  resourceType: 'raw', deliveryType: 'authenticated', sizeBytes: null, status: 'READY',
  sourceArtifactId: null, processingRunId: null, schemaVersion: 2,
  accessPolicy: { visibility, allowedProjectIds: projects }, createdAt: '2026-01-01', updatedAt: '2026-01-01',
});

describe('repository API project access grants', () => {
  it('allows explicit wildcard access to project-scoped Works and artifacts', () => {
    const globalClient = client(['*']);
    const projectWork = work('PROJECT_SCOPED', ['project-a']);
    expect(canReadWork(projectWork, globalClient)).toBe(true);
    expect(canReadArtifact(artifact('PROJECT_SCOPED', ['project-a']), projectWork, globalClient)).toBe(true);
  });

  it('keeps empty project grants limited to system-wide Works', () => {
    const noProjectGrants = client([]);
    expect(canReadWork(work('SYSTEM_WIDE', []), noProjectGrants)).toBe(true);
    expect(canReadWork(work('PROJECT_SCOPED', ['project-a']), noProjectGrants)).toBe(false);
  });

  it('does not let the wildcard grant bypass restricted Work or artifact policies', () => {
    const globalClient = client(['*']);
    const restrictedWork = work('RESTRICTED', ['project-a']);
    expect(canReadWork(restrictedWork, globalClient)).toBe(false);
    expect(canReadArtifact(artifact('RESTRICTED', ['project-a']), work('SYSTEM_WIDE', []), globalClient)).toBe(false);
    expect(canReadArtifact(artifact('RESTRICTED', ['project-a']), work('SYSTEM_WIDE', []), client(['project-a']))).toBe(true);
  });
});
