import type { ArtifactRecord, ResearchWorkRecord } from '../research-repository/repository.types.js';
import type { RepositoryApiClient } from './repository-api.auth.js';

function hasProjectIntersection(allowed: string[], projects: string[] | undefined, allowWildcard: boolean): boolean {
  if (allowWildcard && allowed.includes('*')) return Boolean(projects?.length);
  return Boolean(projects?.some((projectId) => allowed.includes(projectId)));
}

export function canReadWork(work: ResearchWorkRecord, client: RepositoryApiClient): boolean {
  const visibility = work.accessPolicy?.visibility;
  if (visibility === 'SYSTEM_WIDE') return true;
  return hasProjectIntersection(
    client.allowedProjectIds,
    work.accessPolicy?.allowedProjectIds,
    visibility === 'PROJECT_SCOPED',
  );
}

export function canReadArtifact(artifact: ArtifactRecord, work: ResearchWorkRecord, client: RepositoryApiClient): boolean {
  const visibility = artifact.accessPolicy?.visibility;
  if (visibility === 'RESTRICTED') {
    return hasProjectIntersection(client.allowedProjectIds, artifact.accessPolicy.allowedProjectIds, false);
  }
  if (visibility === 'PROJECT_SCOPED') {
    return hasProjectIntersection(client.allowedProjectIds, artifact.accessPolicy.allowedProjectIds, true)
      && canReadWork(work, client);
  }
  return canReadWork(work, client);
}
