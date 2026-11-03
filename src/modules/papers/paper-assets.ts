import axios from 'axios';
import type { UploadApiResponse } from 'cloudinary';
import { FieldValue } from 'firebase-admin/firestore';
import { cloudinary, deleteFromCloudinary, uploadToCloudinary } from '../../config/cloudinary.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { AppError, BadRequestError } from '../../shared/errors/app-error.js';
import { paperPdfPublicIdFor, paperStagingPdfPublicId, projectPapersFolder, researchWorkFolder } from './paper-storage-paths.js';
import { createHash, randomUUID } from 'node:crypto';
import { renderPaperMarkdown } from './paper-markdown.js';

const logger = createLogger('PAPER_ASSETS');
import type { Paper } from './papers.types.js';

export type PaperBibliography = Pick<
  Paper,
  'title' | 'normalizedTitle' | 'abstract' | 'authors' | 'doi' | 'normalizedDoi' |
  'year' | 'journal' | 'source'
>;

export interface PaperAsset {
  publicId: string;
  url: string;
  fileName: string;
  artifactId?: string;
  deliveryType?: string;
  checksum?: string;
  sizeBytes?: number;
}

const metadataCache = new Map<string, { expiresAt: number; value: Promise<PaperBibliography> }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 1000;
const METADATA_FIELDS = [
  'title', 'normalizedTitle', 'abstract', 'authors', 'doi', 'normalizedDoi',
  'year', 'journal', 'source',
] as const;

function slug(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 90) || 'paper';
}

/** Both assets share exactly the same base: projectId_originalName_UTC-upload-time. */
export function paperAssetBaseName(projectId: string, name: string, uploadedAt = new Date()): string {
  const withoutExtension = name.replace(/\.(?:pdf|md|markdown|ris|bib|bibtex)$/i, '');
  const timestamp = uploadedAt.toISOString().replace(/[-:]/g, '').replace('.', '');
  return `[${slug(projectId)}][${slug(withoutExtension)}][${timestamp}]`;
}

export function paperBibliography(paper: Paper): PaperBibliography {
  const rawAuthors: unknown = paper.authors;
  const authors: Paper['authors'] = Array.isArray(rawAuthors)
    ? rawAuthors
    : typeof rawAuthors === 'string' && rawAuthors.trim()
      ? rawAuthors.split(',').map((name) => ({ name: name.trim() })).filter((author) => author.name)
      : [];
  return {
    title: paper.title,
    normalizedTitle: paper.normalizedTitle,
    abstract: paper.abstract || '',
    authors,
    doi: paper.doi,
    normalizedDoi: paper.normalizedDoi,
    year: paper.year,
    journal: paper.journal || '',
    source: paper.source || 'MANUAL',
  };
}

/** Firestore record for a paper: bibliography stays inline only when PAPER_BIBLIOGRAPHY_INLINE is on. */
export function paperRecord(paper: Paper): Omit<Paper, keyof PaperBibliography> | Paper {
  if (env.PAPER_BIBLIOGRAPHY_INLINE) return { ...paper, ...paperBibliography(paper) };
  const record = { ...paper };
  for (const field of METADATA_FIELDS) delete (record as Record<string, unknown>)[field];
  return record;
}

/** Defined bibliography values only, as plain Firestore fields (used by the backfill script). */
export function inlineBibliographyFields(metadata: PaperBibliography): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const field of METADATA_FIELDS) if (metadata[field] !== undefined) fields[field] = metadata[field];
  return fields;
}

/**
 * Update fields for the bibliography of an existing paper doc: the values when the flag is on,
 * otherwise deletes (legacy behaviour, Markdown is the only copy).
 */
export function bibliographyPatch(metadata: PaperBibliography): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const field of METADATA_FIELDS) {
    patch[field] = env.PAPER_BIBLIOGRAPHY_INLINE && metadata[field] !== undefined
      ? metadata[field]
      : FieldValue.delete();
  }
  return patch;
}

export function serializePaperMetadata(metadata: PaperBibliography): string {
  return renderPaperMarkdown(metadata);
}

export function parsePaperMetadata(markdown: string): PaperBibliography {
  const match = /^```json\r?\n([\s\S]*?)\r?\n```(?:\r?\n|$)/.exec(markdown.replace(/^\uFEFF/, ''));
  if (!match) throw new Error('Paper metadata file has no JSON block');
  const parsed: unknown = JSON.parse(match[1]);
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid paper metadata');
  const data = parsed as Record<string, unknown>;
  if (data.schema !== 'slr-paper-metadata-v1' || typeof data.title !== 'string' || !Array.isArray(data.authors)) {
    throw new Error('Unsupported paper metadata format');
  }
  return {
    title: data.title,
    normalizedTitle: typeof data.normalizedTitle === 'string' ? data.normalizedTitle : '',
    abstract: typeof data.abstract === 'string' ? data.abstract : '',
    authors: data.authors as Paper['authors'],
    doi: typeof data.doi === 'string' ? data.doi : undefined,
    normalizedDoi: typeof data.normalizedDoi === 'string' ? data.normalizedDoi : undefined,
    year: typeof data.year === 'number' ? data.year : undefined,
    journal: typeof data.journal === 'string' ? data.journal : '',
    source: typeof data.source === 'string' ? data.source : 'MANUAL',
  };
}

function asset(result: UploadApiResponse, fileName: string, content?: Buffer, deliveryType?: string): PaperAsset {
  const type = deliveryType || (result as UploadApiResponse & { type?: string }).type || 'upload';
  return {
    publicId: result.public_id,
    url: type === 'authenticated'
      ? paperArtifactDeliveryUrl({ publicId: result.public_id, deliveryType: type, fileName })
      : result.secure_url,
    fileName, artifactId: fileName.replace(/\.[^.]+$/, ''), deliveryType: type,
    ...(content ? { checksum: createHash('sha256').update(content).digest('hex'), sizeBytes: content.byteLength } : {}),
  };
}

export async function uploadPaperMetadata(
  projectId: string,
  baseName: string,
  metadata: PaperBibliography,
  workId?: string,
  storageLocation?: string,
): Promise<PaperAsset> {
  const fileName = workId ? `${randomUUID()}.md` : `${baseName}.md`;
  const content = Buffer.from(serializePaperMetadata(metadata), 'utf8');
  const result = await uploadToCloudinary(content, {
    folder: workId ? researchWorkFolder(workId, 'metadata', storageLocation) : projectPapersFolder(projectId),
    public_id: fileName,
    resource_type: 'raw',
    ...(workId ? { type: 'authenticated' as const } : {}),
    overwrite: false,
  });
  metadataCache.set(result.public_id, { expiresAt: Date.now() + CACHE_TTL_MS, value: Promise.resolve(metadata) });
  return asset(result, fileName, content, workId ? 'authenticated' : undefined);
}

/** Publish an immutable full-text asset; the paper pointer changes only after processing succeeds. */
export async function uploadProcessedPaperMarkdown(
  publicId: string,
  fileName: string,
  markdown: string,
  metadata: PaperBibliography,
): Promise<PaperAsset> {
  const content = Buffer.from(markdown, 'utf8');
  const result = await uploadToCloudinary(content, {
    public_id: publicId,
    resource_type: 'raw',
    type: 'authenticated',
    overwrite: false,
  });
  metadataCache.set(result.public_id, { expiresAt: Date.now() + CACHE_TTL_MS, value: Promise.resolve(metadata) });
  return asset(result, fileName, content, 'authenticated');
}

export function paperPdfPublicId(projectId: string, baseName: string): string {
  return paperPdfPublicIdFor(projectId, baseName);
}

/** Delivery URL computed server-side from a public id; never from client input. */
export function paperPdfDeliveryUrl(publicId: string, deliveryType = 'upload'): string {
  const fileName = publicId.split('/').pop() || 'paper.pdf';
  const format = fileName.split('.').pop() || 'pdf';
  return cloudinary.utils.private_download_url(publicId, format, {
    resource_type: 'raw',
    type: deliveryType === 'authenticated' ? 'authenticated' : 'upload',
    expires_at: Math.floor(Date.now() / 1000) + 300,
  });
}

export function paperArtifactDeliveryUrl(file: Pick<PaperAsset, 'publicId' | 'deliveryType' | 'fileName'>): string {
  if (file.deliveryType !== 'authenticated') return paperPdfDeliveryUrl(file.publicId);
  const format = file.fileName.split('.').pop() || 'bin';
  return cloudinary.utils.private_download_url(file.publicId, format, {
    resource_type: 'raw', type: 'authenticated', expires_at: Math.floor(Date.now() / 1000) + 300,
  });
}

/**
 * Verifies a direct-to-Cloudinary upload: the public id must be exactly the one we signed for
 * and the asset must exist. The client supplied secureUrl is never trusted or fetched.
 */
export async function verifyPaperPdfAsset(
  projectId: string,
  baseName: string,
  publicId: string,
): Promise<{ publicId: string; url: string; bytes: number; deliveryType: string }> {
  const isProjectLegacy = publicId === paperPdfPublicId(projectId, baseName);
  const isStaged = publicId === paperStagingPdfPublicId(projectId, baseName);
  if (!baseName || /[\\/]/.test(baseName) || (!isProjectLegacy && !isStaged)) {
    throw new BadRequestError('The uploaded asset does not match the expected upload target', 'INVALID_ASSET');
  }
  const deliveryType = isStaged ? 'authenticated' : 'upload';
  const url = paperPdfDeliveryUrl(publicId, deliveryType);
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    logger.warn({ publicId }, 'Cloudinary is not configured; skipping upload verification');
    return { publicId, url, bytes: 0, deliveryType };
  }
  let response;
  try {
    response = await axios.head(url, { timeout: 10000, maxRedirects: 0, validateStatus: () => true });
  } catch (error) {
    logger.warn({ err: error, publicId }, 'Could not verify uploaded PDF asset');
    throw new AppError('Could not verify the uploaded PDF', 502, 'ASSET_VERIFICATION_FAILED');
  }
  if (response.status === 404) {
    throw new BadRequestError('The uploaded PDF was not found in storage', 'ASSET_NOT_FOUND');
  }
  if (response.status !== 200) {
    throw new AppError(`Could not verify the uploaded PDF (HTTP ${response.status})`, 502, 'ASSET_VERIFICATION_FAILED');
  }
  const bytes = Number(response.headers['content-length'] || 0);
  if (bytes > env.PDF_PROCESSING_MAX_BYTES) {
    throw new BadRequestError('The uploaded PDF exceeds the size limit', 'INVALID_ASSET');
  }
  return { publicId, url, bytes, deliveryType };
}

export async function uploadPaperPair(
  projectId: string,
  baseName: string,
  pdfBuffer: Buffer,
  metadata: PaperBibliography,
  workId?: string,
  storageLocation?: string,
): Promise<{ pdf: PaperAsset; markdown: PaperAsset }> {
  const pdfName = workId ? `${randomUUID()}.pdf` : `${baseName}.pdf`;
  const pdfResult = await uploadToCloudinary(pdfBuffer, {
    folder: workId ? researchWorkFolder(workId, 'originals', storageLocation) : projectPapersFolder(projectId),
    public_id: pdfName,
    resource_type: 'raw',
    ...(workId ? { type: 'authenticated' as const } : {}),
    overwrite: false,
  });
  const pdf = asset(pdfResult, pdfName, pdfBuffer, workId ? 'authenticated' : undefined);
  try {
    const markdown = await uploadPaperMetadata(projectId, baseName, metadata, workId, storageLocation);
    return { pdf, markdown };
  } catch (error) {
    await removePaperAsset(pdf);
    throw error;
  }
}

export async function removePaperAsset(file?: Pick<PaperAsset, 'publicId'>): Promise<void> {
  if (!file?.publicId) return;
  metadataCache.delete(file.publicId);
  try {
    await deleteFromCloudinary(file.publicId, { resource_type: 'raw' });
  } catch (error) {
    logger.warn({ err: error, publicId: file.publicId }, 'Could not remove paper asset');
  }
}

async function loadPaperMetadata(file: PaperAsset): Promise<PaperBibliography> {
  const existing = metadataCache.get(file.publicId);
  if (existing && existing.expiresAt > Date.now()) return existing.value;
  // Build the URL from the trusted public ID, but retain the numeric Cloudinary
  // version so processed Markdown resolves to the exact immutable asset.
  let version: number | undefined;
  if (file.url) {
    try {
      const match = new URL(file.url).pathname.match(/\/v(\d+)\//);
      if (match) version = Number(match[1]);
    } catch { /* Older records may contain a non-URL placeholder. */ }
  }
  const url = file.deliveryType === 'authenticated'
    ? paperArtifactDeliveryUrl(file)
    : cloudinary.url(file.publicId, {
    resource_type: 'raw',
    secure: true,
    ...(version ? { version } : {}),
    });
  const value = axios.get<string>(url, {
    responseType: 'text',
    timeout: 20000,
    maxContentLength: 15 * 1024 * 1024,
  }).then((response) => parsePaperMetadata(response.data));
  metadataCache.set(file.publicId, { expiresAt: Date.now() + CACHE_TTL_MS, value });
  if (metadataCache.size > CACHE_MAX_ENTRIES) metadataCache.delete(metadataCache.keys().next().value!);
  try {
    return await value;
  } catch (error) {
    metadataCache.delete(file.publicId);
    throw error;
  }
}

/** Legacy Firestore papers without metadataFile continue to read as before. */
export async function hydratePaper<T extends object>(paper: T): Promise<T & PaperBibliography> {
  const record = paper as T & Partial<PaperBibliography> & {
    metadataFile?: PaperAsset;
    pdfFileName?: string;
    pdf?: { fileName?: string };
  };
  // Inline bibliography wins when PAPER_BIBLIOGRAPHY_INLINE is on, or when there is no Markdown
  // to read. With the flag off, a doc that has both reads the Markdown, so turning the flag off
  // after inline writes cannot surface stale inline values.
  const hasInline = typeof record.title === 'string' && record.title.trim() && Array.isArray(record.authors);
  if (hasInline && (env.PAPER_BIBLIOGRAPHY_INLINE || !record.metadataFile)) {
    return addSignedArtifactUrls(paper as T & PaperBibliography);
  }
  const file = (paper as T & { metadataFile?: PaperAsset }).metadataFile;
  if (!file) return addSignedArtifactUrls(paper as T & PaperBibliography);
  try {
    const metadata = await loadPaperMetadata(file);
    return addSignedArtifactUrls({ ...paper, ...metadata } as T & PaperBibliography);
  } catch (error) {
    logger.warn({ err: error, publicId: file.publicId }, 'Paper metadata asset unavailable; using Firestore fallback');
    const fallbackTitle = record.title || record.pdfFileName || record.pdf?.fileName || 'Metadata unavailable';
    return addSignedArtifactUrls({
      ...paper,
      title: fallbackTitle,
      normalizedTitle: record.normalizedTitle || '',
      abstract: record.abstract || '',
      authors: Array.isArray(record.authors) ? record.authors : [],
      doi: record.doi,
      normalizedDoi: record.normalizedDoi,
      year: record.year,
      journal: record.journal || '',
      source: record.source || 'MANUAL',
    } as T & PaperBibliography);
  }
}

function addSignedArtifactUrls<T extends object>(paper: T): T {
  const record = paper as T & { pdf?: { storagePath?: string; url?: string; fileName?: string; deliveryType?: string }; pdfUrl?: string; metadataFile?: PaperAsset };
  const pdf = record.pdf?.storagePath
    ? { ...record.pdf, url: paperPdfDeliveryUrl(record.pdf.storagePath, record.pdf.deliveryType || 'upload') }
    : record.pdf;
  const metadataFile = record.metadataFile?.deliveryType === 'authenticated'
    ? { ...record.metadataFile, url: paperArtifactDeliveryUrl(record.metadataFile) }
    : record.metadataFile;
  return { ...paper, ...(pdf ? { pdf, pdfUrl: pdf.url || record.pdfUrl } : {}), ...(metadataFile ? { metadataFile } : {}) };
}

export async function hydratePapers<T extends object>(papers: T[]): Promise<Array<T & PaperBibliography>> {
  const results: Array<T & PaperBibliography> = new Array(papers.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, papers.length) }, async () => {
    while (next < papers.length) {
      const index = next++;
      results[index] = await hydratePaper(papers[index]);
    }
  }));
  return results;
}
