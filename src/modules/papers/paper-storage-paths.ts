import { env } from '../../config/env.js';
import { createHash } from 'node:crypto';

/**
 * Single source of truth for Cloudinary paper asset locations.
 * Legacy project path helpers preserve existing public_ids; Work assets use compact
 * taxonomy segments so the full Cloudinary public_id stays within provider limits.
 */

/** Cloudinary folder holding every paper asset of a project (no trailing slash). */
export function projectPapersFolder(projectId: string): string {
  return `${env.CLOUDINARY_PAPER_ROOT.replace(/^\/+|\/+$/g, '')}/${projectId}/papers`;
}

/** Prefix a project-owned paper asset public_id must start with. */
export function projectPapersPrefix(projectId: string): string {
  return `${projectPapersFolder(projectId)}/`;
}

/** Temporary landing area for direct uploads before they are validated and registered under a Work. */
export function paperUploadStagingFolder(projectId: string): string {
  const root = env.CLOUDINARY_PAPER_ROOT.replace(/^\/+|\/+$/g, '').replace(/\/projects$/, '');
  const safeProjectId = projectId.replace(/[^a-z0-9_-]/gi, '_');
  return `${root}/repository/staging/${safeProjectId}`;
}

export function paperStagingPdfPublicId(projectId: string, baseName: string): string {
  return `${paperUploadStagingFolder(projectId)}/${baseName}.pdf`;
}

export function paperPdfPublicIdFor(projectId: string, baseName: string): string {
  return `${projectPapersPrefix(projectId)}${baseName}.pdf`;
}

/** Work-first namespace for new canonical repository assets. */
export function researchWorkFolder(workId: string, area: 'originals' | 'metadata' | 'structured' = 'originals', storageLocation?: string): string {
  const root = env.CLOUDINARY_PAPER_ROOT.replace(/^\/+|\/+$/g, '').replace(/\/projects$/, '');
  const safeLocation = storageLocation?.split('/').filter((part) => /^[a-z0-9_-]+$/i.test(part)).join('/');
  return safeLocation
    ? `${root}/repository/${safeLocation}/${area}`
    : `${root}/repository/works/${workId}/${area}`;
}

export function researchWorkProcessingFolder(workId: string, processingRunId: string, storageLocation?: string): string {
  const root = env.CLOUDINARY_PAPER_ROOT.replace(/^\/+|\/+$/g, '').replace(/\/projects$/, '');
  const safeLocation = storageLocation?.split('/').filter((part) => /^[a-z0-9_-]+$/i.test(part)).join('/');
  const base = safeLocation ? `${root}/repository/${safeLocation}` : `${root}/repository/works/${workId}`;
  const safeRunId = `r-${createHash('sha256').update(processingRunId).digest('hex').slice(0, 16)}`;
  return `${base}/processing/${safeRunId}`;
}

/** Validates a Cloudinary address already loaded from a Work artifact record. */
export function isWorkRepositoryPublicId(workId: string | undefined, publicId: string | undefined): boolean {
  if (!workId || !publicId) return false;
  const root = env.CLOUDINARY_PAPER_ROOT.replace(/^\/+|\/+$/g, '').replace(/\/projects$/, '');
  const prefix = `${root}/repository/`;
  const compactWorkId = createHash('sha256').update(workId).digest('hex').slice(0, 12);
  return publicId.startsWith(prefix) && (
    publicId.includes(`/w/${compactWorkId}/`)
    || publicId.includes(`/works/${workId}/`)
  );
}
