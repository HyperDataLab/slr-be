import { env } from '../../config/env.js';

/**
 * Single source of truth for Cloudinary paper asset locations.
 * Output is byte-identical to the previously hard-coded literals: existing assets and
 * public_id checks (verifyPaperPdfAsset, agent asset proxies) depend on it.
 */

/** Cloudinary folder holding every paper asset of a project (no trailing slash). */
export function projectPapersFolder(projectId: string): string {
  return `${env.CLOUDINARY_PAPER_ROOT.replace(/^\/+|\/+$/g, '')}/${projectId}/papers`;
}

/** Prefix a project-owned paper asset public_id must start with. */
export function projectPapersPrefix(projectId: string): string {
  return `${projectPapersFolder(projectId)}/`;
}

export function paperPdfPublicIdFor(projectId: string, baseName: string): string {
  return `${projectPapersPrefix(projectId)}${baseName}.pdf`;
}
