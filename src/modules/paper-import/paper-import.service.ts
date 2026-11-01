import axios from 'axios';
import { XMLParser } from 'fast-xml-parser';
import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { DeduplicationService } from '../deduplication/deduplication.service.js';
import { PapersService } from '../papers/papers.service.js';
import type { Paper } from '../papers/papers.types.js';
import { parseBibTex, parseRis, type ParsedPaper } from './paper-parser.util.js';
import { assertUploadablePdf } from '../grobid/pdf-validation.js';
import { hydratePapers, removePaperAsset, verifyPaperPdfAsset } from '../papers/paper-assets.js';
import { tryEnqueuePdfProcessing } from '../pdf-processing/pdf-processing.service.js';
import { downloadPaperPdf } from '../pdf-processing/pdf-download.js';
import type { PdfProcessingTicket } from '../pdf-processing/pdf-processing.types.js';
import { SearchService } from '../search/search.service.js';

import { papersForProject } from '../papers/paper-collection.js';
const logger = createLogger('PAPER_IMPORT');

export interface CrossrefAuthor {
  given?: string;
  family?: string;
  ORCID?: string;
  affiliation?: Array<{ name: string }>;
}

export interface CrossrefDate {
  'date-parts'?: number[][];
  'date-time'?: string;
  timestamp?: number;
}

export interface CrossrefWork {
  openAlexId?: string;
  DOI?: string;
  title?: string[];
  author?: CrossrefAuthor[];
  abstract?: string;
  publisher?: string;
  'container-title'?: string[];
  ISSN?: string[];
  volume?: string;
  issue?: string;
  page?: string;
  classification?: { primaryTopicId?: string; topicIds: string[]; subfieldIds: string[]; fieldIds: string[]; domainIds: string[]; taxonomyVersion?: string };
  type?: string;
  URL?: string;
  score?: number;
  created?: CrossrefDate;
  issued?: CrossrefDate;
  published?: CrossrefDate;
  'published-print'?: CrossrefDate;
  'published-online'?: CrossrefDate;
  'is-referenced-by-count'?: number;
}

interface OpenAlexWork {
  id?: string;
  display_name?: string;
  title?: string;
  doi?: string;
  publication_year?: number;
  publication_date?: string;
  type?: string;
  primary_location?: {
    source?: {
      display_name?: string;
    };
  };
  primary_topic?: {
    id?: string;
    domain?: { id?: string };
    field?: { id?: string };
    subfield?: { id?: string };
  };
  topics?: Array<{ id?: string; domain?: { id?: string }; field?: { id?: string }; subfield?: { id?: string } }>;
  authorships?: Array<{
    author?: {
      display_name?: string;
      orcid?: string;
    };
    institutions?: Array<{ display_name?: string }>;
  }>;
  abstract_inverted_index?: Record<string, number[]>;
}

export interface CrossrefWorkDto extends CrossrefWork {
  DOI: string;
  title: string[];
  isImported: boolean;
}

interface CrossrefMessageList {
  'items-per-page': number;
  query?: {
    'start-index': number;
    'search-terms'?: string;
  };
  'total-results': number;
  'next-cursor'?: string;
  items: CrossrefWork[];
}

export interface PaperImportResult {
  importBatchId: string | null;
  totalRecords: number;
  importedRecords: number;
  duplicateRecords: number;
  skippedRecords: number;
  updatedRecords: number;
  errors: string[];
  importedPaperIds: string[];
  /** Present for PDF imports: background full-text processing that was queued. */
  processing?: PdfProcessingTicket;
  /** Stable authenticated route to the current Cloudinary Markdown after processing. */
  fullTextMarkdownUrl?: string;
}

export const MAX_PDF_BATCH_FILES = 10;
const PDF_BATCH_CONCURRENCY = 3;

export interface PdfBatchImportItem {
  fileName: string;
  status: 'IMPORTED' | 'FAILED';
  paperId?: string;
  error?: string;
  errorCode?: string;
  processing?: PdfProcessingTicket;
  fullTextMarkdownUrl?: string;
}

export interface PdfBatchImportResult extends PaperImportResult {
  items: PdfBatchImportItem[];
}

export interface CrossrefQuery {
  query?: string;
  queryAuthor?: string;
  queryTitle?: string;
  rows?: number;
  offset?: number;
  cursor?: string;
  sort?: string;
  order?: string;
}

const deduplicationService = new DeduplicationService();

export function normalizeDoiInput(doi: string): string {
  const normalized = deduplicationService.normalizeDoi(doi);
  if (!normalized || !/^10\.\d{4,9}\/\S+$/i.test(normalized)) {
    throw new BadRequestError('A valid DOI is required', 'INVALID_DOI');
  }
  return normalized;
}

function getYear(work: CrossrefWork): number | undefined {
  const date = work.published || work['published-print'] || work['published-online'] || work.issued || work.created;
  const year = date?.['date-parts']?.[0]?.[0];
  return typeof year === 'number' ? year : undefined;
}

function stripMarkup(value?: string): string {
  return (value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function authorName(author: CrossrefAuthor): string {
  return [author.given, author.family].filter(Boolean).join(' ').trim();
}

function reconstructOpenAlexAbstract(index?: Record<string, number[]>): string | undefined {
  if (!index) return undefined;

  return Object.entries(index)
    .flatMap(([word, positions]) => positions.map((position) => ({ word, position })))
    .sort((left, right) => left.position - right.position)
    .map(({ word }) => word)
    .join(' ');
}

export function mapOpenAlexWorkToCrossrefWork(work: OpenAlexWork, fallbackDoi: string): CrossrefWork {
  const normalizedDoi = deduplicationService.normalizeDoi(work.doi)
    || (fallbackDoi ? normalizeDoiInput(fallbackDoi) : undefined);
  const dateParts = work.publication_date?.split('-').map(Number).filter(Number.isFinite);

  return {
    openAlexId: work.id,
    DOI: normalizedDoi,
    title: work.display_name || work.title ? [work.display_name || work.title || ''] : [],
    abstract: reconstructOpenAlexAbstract(work.abstract_inverted_index),
    author: (work.authorships || []).map((authorship) => ({
      given: authorship.author?.display_name,
      affiliation: authorship.institutions?.map((institution) => ({ name: institution.display_name || '' })),
      ORCID: authorship.author?.orcid,
    })),
    'container-title': work.primary_location?.source?.display_name
      ? [work.primary_location.source.display_name]
      : undefined,
    classification: {
      primaryTopicId: work.primary_topic?.id,
      topicIds: [...new Set([work.primary_topic?.id, ...(work.topics || []).map((topic) => topic.id)].filter((id): id is string => Boolean(id)))],
      subfieldIds: [...new Set([work.primary_topic?.subfield?.id, ...(work.topics || []).map((topic) => topic.subfield?.id)].filter((id): id is string => Boolean(id)))],
      fieldIds: [...new Set([work.primary_topic?.field?.id, ...(work.topics || []).map((topic) => topic.field?.id)].filter((id): id is string => Boolean(id)))],
      domainIds: [...new Set([work.primary_topic?.domain?.id, ...(work.topics || []).map((topic) => topic.domain?.id)].filter((id): id is string => Boolean(id)))],
    },
    type: work.type,
    published: dateParts?.length ? { 'date-parts': [dateParts] } : work.publication_year ? { 'date-parts': [[work.publication_year]] } : undefined,
  };
}

export function mapCrossrefWorkToPaper(work: CrossrefWork, searchSourceId?: string) {
  const doi = work.DOI ? normalizeDoiInput(work.DOI) : undefined;
  const title = work.title?.find(Boolean)?.trim();

  if (!title) {
    throw new BadRequestError('Crossref returned a record without a title', 'INVALID_CROSSREF_METADATA');
  }

  return {
    title,
    openAlexId: work.openAlexId,
    abstract: stripMarkup(work.abstract),
    authors: (work.author || []).map((author) => ({
      name: authorName(author),
      affiliation: author.affiliation?.map((item) => item.name).filter(Boolean).join('; ') || undefined,
    })).filter((author) => author.name),
    doi,
    year: getYear(work),
    journal: work['container-title']?.find(Boolean) || work.publisher || '',
    journalIssn: work.ISSN?.[0],
    volume: work.volume,
    issue: work.issue,
    pages: work.page,
    classification: work.classification,
    source: 'CROSSREF',
    sourceId: searchSourceId,
  };
}

function normalizeWorkTitle(title: string): string {
  return title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function workYear(work: CrossrefWork): number | undefined {
  return getYear(work);
}

function workAuthorsMatch(referenceAuthors: string, work: CrossrefWork): boolean {
  const expected = referenceAuthors.split(/[,;]+/).map((name) => name.trim().split(/\s+/).pop()?.toLowerCase())
    .filter((name): name is string => Boolean(name));
  const actual = (work.author || []).map((author) => (author.family || author.given || '').trim().split(/\s+/).pop()?.toLowerCase())
    .filter((name): name is string => Boolean(name));
  return !expected.length || !actual.length || expected.some((name) => actual.includes(name));
}

function isMatchingWork(reference: { doi?: string; title: string; authors?: string; year?: number }, work: CrossrefWork): boolean {
  const referenceDoi = reference.doi ? deduplicationService.normalizeDoi(reference.doi) : '';
  const workDoi = work.DOI ? deduplicationService.normalizeDoi(work.DOI) : '';
  if (referenceDoi && workDoi === referenceDoi) return true;

  const referenceTitle = normalizeWorkTitle(reference.title);
  const workTitle = normalizeWorkTitle(work.title?.find(Boolean) || '');
  if (!referenceTitle || referenceTitle !== workTitle) return false;
  const year = workYear(work);
  if (reference.year && year && Math.abs(reference.year - year) > 1) return false;
  return workAuthorsMatch(reference.authors || '', work);
}

export function mapCrossrefWorkToDto(work: CrossrefWork, isImported = false): CrossrefWorkDto {
  return {
    ...work,
    DOI: normalizeDoiInput(work.DOI || ''),
    title: work.title || [],
    isImported,
  };
}

export class PaperImportService {
  private papersService = new PapersService();
  private searchService = new SearchService();

  async importPdf(
    projectId: string,
    file: { buffer: Buffer; originalname: string; size: number },
    searchSourceId?: string,
    importBatchId?: string,
  ): Promise<PaperImportResult> {
    assertUploadablePdf(file.buffer);
    // The title is provisional: background GROBID full-text processing replaces it.
    const title = file.originalname.replace(/\.pdf$/i, '').trim();
    if (!title) {
      throw new BadRequestError('The PDF does not contain importable metadata', 'NO_IMPORTABLE_PAPERS');
    }

    const paper = await this.papersService.createPaper(projectId, {
      title,
      source: 'PDF',
      sourceId: searchSourceId,
      importBatchId,
    }, { buffer: file.buffer, originalName: file.originalname, size: file.size, provisionalTitle: true });
    const processing = await tryEnqueuePdfProcessing(projectId, paper.id, paper.pdf?.storagePath);

    return {
      importBatchId: null,
      totalRecords: 1,
      importedRecords: 1,
      duplicateRecords: 0,
      skippedRecords: 0,
      updatedRecords: 0,
      errors: [],
      importedPaperIds: [paper.id],
      fullTextMarkdownUrl: `/api/projects/${encodeURIComponent(projectId)}/papers/${encodeURIComponent(paper.id)}/fulltext-markdown`,
      ...(processing ? { processing } : {}),
    };
  }

  /**
   * Imports up to MAX_PDF_BATCH_FILES PDFs in one request. Each file is imported independently:
   * a failing file is reported in `items`/`errors` and does not roll back the others.
   * Successful papers share one import batch so they can be filtered together in the paper pool.
   */
  async importPdfBatch(
    projectId: string,
    files: Array<{ buffer: Buffer; originalname: string; size: number }>,
    searchSourceId?: string,
  ): Promise<PdfBatchImportResult> {
    if (files.length === 0) {
      throw new BadRequestError('At least one PDF file is required', 'FILE_REQUIRED');
    }
    if (files.length > MAX_PDF_BATCH_FILES) {
      throw new BadRequestError(`You can import at most ${MAX_PDF_BATCH_FILES} PDF files at once`, 'TOO_MANY_FILES');
    }

    const batchRef = db.collection('projects').doc(projectId).collection('importBatches').doc();
    const items: PdfBatchImportItem[] = new Array(files.length);

    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const index = next++;
        const file = files[index];
        try {
          if (!file.originalname.toLowerCase().endsWith('.pdf')) {
            throw new BadRequestError('Only .pdf files are supported', 'INVALID_FILE_TYPE');
          }
          const result = await this.importPdf(projectId, file, searchSourceId, batchRef.id);
          items[index] = {
            fileName: file.originalname,
            status: 'IMPORTED',
            paperId: result.importedPaperIds[0],
            fullTextMarkdownUrl: result.fullTextMarkdownUrl,
            ...(result.processing ? { processing: result.processing } : {}),
          };
        } catch (error) {
          const known = error instanceof BadRequestError;
          if (!known) logger.error({ err: error, projectId, fileName: file.originalname }, 'PDF batch import failed for file');
          items[index] = {
            fileName: file.originalname,
            status: 'FAILED',
            error: known ? error.message : 'Failed to import PDF',
            errorCode: known ? error.code : 'IMPORT_FAILED',
          };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PDF_BATCH_CONCURRENCY, files.length) }, worker));

    const imported = items.filter((item) => item.status === 'IMPORTED');
    let importBatchId: string | null = null;
    if (imported.length > 0) {
      try {
        await batchRef.set({ id: batchRef.id, source: 'PDF', count: imported.length, createdAt: new Date().toISOString() });
        importBatchId = batchRef.id;
      } catch (error) {
        // Papers are already stored; a missing batch record only affects the pool's batch filter.
        logger.warn({ err: error, projectId, importBatchId: batchRef.id }, 'Failed to record PDF import batch');
      }
    }

    return {
      importBatchId,
      totalRecords: files.length,
      importedRecords: imported.length,
      duplicateRecords: 0,
      skippedRecords: files.length - imported.length,
      updatedRecords: 0,
      errors: items.filter((item) => item.status === 'FAILED').map((item) => `${item.fileName}: ${item.error}`),
      importedPaperIds: imported.map((item) => item.paperId!),
      items,
    };
  }

  async finalizeDirectPdfImport(
    projectId: string,
    asset: {
      publicId: string;
      /** Client supplied and never fetched or stored; the URL is recomputed server-side. */
      secureUrl: string;
      fileName: string;
      sizeBytes: number;
      baseName: string;
    },
    metadataOverride?: {
      title?: string;
      abstract?: string;
      doi?: string;
      authors?: Array<{ name: string }>;
      year?: number;
      journal?: string;
      journalIssn?: string;
      volume?: string;
      issue?: string;
      pages?: string;
      classification?: { primaryTopicId?: string; topicIds?: string[]; subfieldIds?: string[]; fieldIds?: string[]; domainIds?: string[]; taxonomyVersion?: string };
    },
    searchSourceId?: string,
    importBatchId?: string,
  ): Promise<PaperImportResult> {
    const verified = await verifyPaperPdfAsset(projectId, asset.baseName, asset.publicId);
    const pdfBuffer = await downloadPaperPdf(verified.publicId, verified.deliveryType);
    assertUploadablePdf(pdfBuffer);
    const metadata = metadataOverride;
    const hasTitle = Boolean(metadata?.title?.trim());
    const title = metadata?.title?.trim() || asset.fileName.replace(/\.pdf$/i, '').trim();
    if (!title) {
      throw new BadRequestError('The PDF does not contain importable metadata', 'NO_IMPORTABLE_PAPERS');
    }

    const paper = await this.papersService.createPaper(
      projectId,
      {
        title,
        abstract: metadata?.abstract,
        doi: metadata?.doi,
        authors: metadata?.authors,
        year: metadata?.year,
        journal: metadata?.journal,
        journalIssn: metadata?.journalIssn,
        volume: metadata?.volume,
        issue: metadata?.issue,
        pages: metadata?.pages,
        classification: metadata?.classification,
        source: 'PDF',
        sourceId: searchSourceId,
        importBatchId,
      },
      { buffer: pdfBuffer, originalName: asset.fileName, size: pdfBuffer.byteLength, provisionalTitle: !hasTitle },
    );
    const processing = await tryEnqueuePdfProcessing(projectId, paper.id, paper.pdf?.storagePath);
    if (paper.pdf?.storagePath && paper.pdf.storagePath !== verified.publicId) {
      await removePaperAsset({ publicId: verified.publicId });
    }

    return {
      importBatchId: null,
      totalRecords: 1,
      importedRecords: 1,
      duplicateRecords: 0,
      skippedRecords: 0,
      updatedRecords: 0,
      errors: [],
      importedPaperIds: [paper.id],
      fullTextMarkdownUrl: `/api/projects/${encodeURIComponent(projectId)}/papers/${encodeURIComponent(paper.id)}/fulltext-markdown`,
      ...(processing ? { processing } : {}),
    };
  }

  async finalizeDirectPdfImportBatch(
    projectId: string,
    assets: Array<{ publicId: string; fileName: string; sizeBytes: number; baseName: string }>,
    searchSourceId?: string,
  ): Promise<PdfBatchImportResult> {
    if (assets.length === 0) throw new BadRequestError('At least one PDF is required', 'FILE_REQUIRED');
    if (assets.length > MAX_PDF_BATCH_FILES) {
      throw new BadRequestError(`You can import at most ${MAX_PDF_BATCH_FILES} PDF files at once`, 'TOO_MANY_FILES');
    }

    const batchRef = db.collection('projects').doc(projectId).collection('importBatches').doc();
    const items: PdfBatchImportItem[] = new Array(assets.length);
    let next = 0;
    const worker = async () => {
      while (next < assets.length) {
        const index = next++;
        const asset = assets[index];
        try {
          if (!asset.fileName.toLowerCase().endsWith('.pdf')) {
            throw new BadRequestError('Only .pdf files are supported', 'INVALID_FILE_TYPE');
          }
          const result = await this.finalizeDirectPdfImport(
            projectId,
            { ...asset, secureUrl: '' },
            undefined,
            searchSourceId,
            batchRef.id,
          );
          items[index] = {
            fileName: asset.fileName,
            status: 'IMPORTED',
            paperId: result.importedPaperIds[0],
            fullTextMarkdownUrl: result.fullTextMarkdownUrl,
            ...(result.processing ? { processing: result.processing } : {}),
          };
        } catch (error) {
          const known = error instanceof BadRequestError;
          if (!known) logger.error({ err: error, projectId, fileName: asset.fileName }, 'Direct PDF batch finalization failed for file');
          items[index] = {
            fileName: asset.fileName,
            status: 'FAILED',
            error: known ? error.message : 'Failed to import PDF',
            errorCode: known ? error.code : 'IMPORT_FAILED',
          };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PDF_BATCH_CONCURRENCY, assets.length) }, worker));

    const imported = items.filter((item) => item.status === 'IMPORTED');
    let importBatchId: string | null = null;
    if (imported.length > 0) {
      try {
        await batchRef.set({ id: batchRef.id, source: 'PDF', count: imported.length, createdAt: new Date().toISOString() });
        importBatchId = batchRef.id;
      } catch (error) {
        logger.warn({ err: error, projectId, importBatchId: batchRef.id }, 'Failed to record direct PDF import batch');
      }
    }
    return {
      importBatchId,
      totalRecords: assets.length,
      importedRecords: imported.length,
      duplicateRecords: 0,
      skippedRecords: assets.length - imported.length,
      updatedRecords: 0,
      errors: items.filter((item) => item.status === 'FAILED').map((item) => `${item.fileName}: ${item.error}`),
      importedPaperIds: imported.map((item) => item.paperId!),
      items,
    };
  }

  async importBibliographyFile(
    projectId: string,
    content: string,
    format: 'RIS' | 'BIBTEX',
    searchSourceId?: string,
    searchExecutionId?: string,
  ): Promise<PaperImportResult> {
    let resolvedSearchSourceId = searchSourceId;
    if (searchExecutionId) {
      const executionSnapshot = await db.collection('projects').doc(projectId)
        .collection('searchExecutions').doc(searchExecutionId).get();
      if (!executionSnapshot.exists) {
        throw new NotFoundError('Search run not found in this project', 'SEARCH_EXECUTION_NOT_FOUND');
      }
      const execution = executionSnapshot.data() || {};
      resolvedSearchSourceId ||= String(execution.searchSourceId || execution.searchSource || '') || undefined;
    }

    const parsedPapers = format === 'RIS'
      ? parseRis(content.replace(/^\uFEFF/, ''), resolvedSearchSourceId)
      : parseBibTex(content.replace(/^\uFEFF/, ''), resolvedSearchSourceId);

    if (!parsedPapers.length) {
      throw new BadRequestError(`No valid papers found in the ${format} file`, 'NO_IMPORTABLE_PAPERS');
    }

    const existingSnapshot = await papersForProject(db
      .collection('projects')
      .doc(projectId))
      .get();
    const seenPapers = (await hydratePapers(existingSnapshot.docs.map((doc) => ({
      ...(doc.data() as Paper),
      id: String(doc.data().id || doc.id),
    }))));

    const papersToImport: ParsedPaper[] = [];
    const duplicatePaperIds: string[] = [];
    const duplicateImportedPaperIndexes: number[] = [];
    let duplicateRecords = 0;
    let skippedRecords = 0;

    for (const paper of parsedPapers) {
      if (!paper.title.trim()) {
        skippedRecords += 1;
        continue;
      }

      const duplicate = deduplicationService.findDuplicateInList(paper, seenPapers);
      if (duplicate) {
        duplicateRecords += 1;
        const importedMatch = /^import-(\d+)$/.exec(duplicate.duplicateOfId);
        if (importedMatch) {
          duplicateImportedPaperIndexes.push(Number(importedMatch[1]) - 1);
        } else {
          duplicatePaperIds.push(duplicate.duplicateOfId);
        }
        continue;
      }

      papersToImport.push(paper);
      seenPapers.push({
        id: `import-${papersToImport.length}`,
        projectId,
        title: paper.title,
        normalizedTitle: deduplicationService.normalizeTitle(paper.title),
        abstract: paper.abstract || '',
        authors: paper.authors,
        doi: paper.doi,
        normalizedDoi: deduplicationService.normalizeDoi(paper.doi),
        year: paper.year,
        journal: paper.journal || '',
        source: format,
        sourceId: paper.sourceId,
        status: 'IMPORTED',
        isDuplicate: false,
        createdAt: '',
        updatedAt: '',
      });
    }

    const importResult = papersToImport.length || searchExecutionId
      ? await this.papersService.importBatch(projectId, format, papersToImport, {
        searchExecutionId,
        searchSource: resolvedSearchSourceId,
        fileType: format,
        totalRecords: parsedPapers.length,
        duplicateRecords,
        skippedRecords,
        duplicatePaperIds,
        duplicateImportedPaperIndexes,
      })
      : null;

    return {
      importBatchId: importResult?.batchId || null,
      totalRecords: parsedPapers.length,
      importedRecords: importResult?.importedCount || 0,
      duplicateRecords,
      skippedRecords,
      updatedRecords: 0,
      errors: [],
      importedPaperIds: importResult?.importedPaperIds || [],
    };
  }

  private get headers(): Record<string, string> {
    return {
      Accept: 'application/json',
      'User-Agent': env.CROSSREF_MAILTO ? `SLR System (mailto:${env.CROSSREF_MAILTO})` : 'SLR System',
    };
  }

  private get openAlexHeaders(): Record<string, string> {
    return {
      Accept: 'application/json',
      'User-Agent': env.OPENALEX_MAILTO ? `SLR System (mailto:${env.OPENALEX_MAILTO})` : 'SLR System',
    };
  }

  private async getOpenAlexWork(doi: string): Promise<CrossrefWork> {
    const normalizedDoi = normalizeDoiInput(doi);
    const response = await axios.get<OpenAlexWork>(
      `${env.OPENALEX_BASE_URL}/works/https://doi.org/${normalizedDoi}`,
      { headers: this.openAlexHeaders, timeout: 15000 },
    );
    return mapOpenAlexWorkToCrossrefWork(response.data, normalizedDoi);
  }

  private async getWorkByDoi(doi: string): Promise<CrossrefWork> {
    const normalizedDoi = normalizeDoiInput(doi);

    try {
      const response = await axios.get<{ message: CrossrefWork }>(
        `${env.CROSSREF_BASE_URL}/works/${encodeURIComponent(normalizedDoi)}`,
        { headers: this.headers, timeout: 15000 },
      );
      const work = response.data.message;
      if (stripMarkup(work.abstract)) return work;

      try {
        const openAlexWork = await this.getOpenAlexWork(normalizedDoi);
        if (stripMarkup(openAlexWork.abstract)) {
          return { ...work, abstract: openAlexWork.abstract };
        }
      } catch (error) {
        logger.warn({ err: error, doi: normalizedDoi }, 'OpenAlex abstract fallback failed');
      }
      return work;
    } catch (error) {
      logger.error({ err: error, doi: normalizedDoi }, 'Crossref DOI lookup failed');
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        try {
          return await this.getOpenAlexWork(normalizedDoi);
        } catch (fallbackError) {
          logger.error({ err: fallbackError, doi: normalizedDoi }, 'OpenAlex DOI fallback failed');
          throw new NotFoundError(`No scholarly metadata found for DOI ${normalizedDoi}`, 'DOI_NOT_FOUND');
        }
      }
      throw new BadRequestError('Crossref lookup failed. Please try again later.', 'CROSSREF_LOOKUP_FAILED');
    }
  }

  /** Finds a reference's scholarly record and returns it only when identity and abstract are verified. */
  async findWorkWithAbstract(reference: {
    doi?: string;
    title: string;
    authors?: string;
    year?: number;
  }): Promise<CrossrefWork | null> {
    const candidates: CrossrefWork[] = [];

    if (reference.doi) {
      try {
        candidates.push(await this.getWorkByDoi(reference.doi));
      } catch (error) {
        logger.warn({ err: error, doi: reference.doi }, 'Reference DOI metadata lookup failed; trying title search');
      }
    }

    if (reference.title.trim()) {
      try {
        const response = await axios.get<{ message: CrossrefMessageList }>(
          `${env.CROSSREF_BASE_URL}/works`,
          { params: { 'query.title': reference.title, rows: 5 }, headers: this.headers, timeout: 15000 },
        );
        candidates.push(...(response.data.message.items || []));
      } catch (error) {
        logger.warn({ err: error, title: reference.title }, 'Crossref title lookup failed');
      }

      try {
        const response = await axios.get<{ results?: OpenAlexWork[] }>(
          `${env.OPENALEX_BASE_URL}/works`,
          { params: { search: reference.title, 'per-page': 5 }, headers: this.openAlexHeaders, timeout: 15000 },
        );
        candidates.push(...(response.data.results || []).map((work) => mapOpenAlexWorkToCrossrefWork(work, '')));
      } catch (error) {
        logger.warn({ err: error, title: reference.title }, 'OpenAlex title lookup failed');
      }

      const workWithAbstract = candidates.find((work) =>
        isMatchingWork(reference, work) && Boolean(stripMarkup(work.abstract)),
      );
      if (workWithAbstract) return workWithAbstract;

      const semanticScholar = await this.searchService.searchSemanticScholar(reference.title, 5);
      candidates.push(...semanticScholar.data.map((paper): CrossrefWork => ({
        DOI: paper.doi,
        title: paper.title ? [paper.title] : [],
        abstract: paper.abstract,
        author: paper.authors.map((name) => ({ given: name })),
        published: paper.year ? { 'date-parts': [[paper.year]] } : undefined,
      })));
    }

    return candidates.find((work) =>
      isMatchingWork(reference, work) && Boolean(stripMarkup(work.abstract)),
    ) || null;
  }

  private async getPubMedAbstract(doi: string): Promise<string | undefined> {
    const normalizedDoi = normalizeDoiInput(doi);
    const baseUrl = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
    const search = await axios.get<{ esearchresult?: { idlist?: string[] } }>(`${baseUrl}/esearch.fcgi`, {
      params: { db: 'pubmed', term: `${normalizedDoi}[DOI]`, retmode: 'json', retmax: 1 },
      timeout: 15000,
    });
    const pmid = search.data.esearchresult?.idlist?.[0];
    if (!pmid) return undefined;

    const response = await axios.get<string>(`${baseUrl}/efetch.fcgi`, {
      params: { db: 'pubmed', id: pmid, retmode: 'xml', rettype: 'abstract' },
      responseType: 'text',
      timeout: 15000,
    });
    type PubMedArticle = { MedlineCitation?: { Article?: { Abstract?: { AbstractText?: unknown } } } };
    const parsed = new XMLParser({ ignoreAttributes: true, trimValues: true, processEntities: true, parseTagValue: false })
      .parse(response.data) as { PubmedArticleSet?: { PubmedArticle?: PubMedArticle | PubMedArticle[] } };
    const rawArticles = parsed.PubmedArticleSet?.PubmedArticle;
    const articles = Array.isArray(rawArticles) ? rawArticles : rawArticles ? [rawArticles] : [];
    const extractText = (value: unknown): string => {
      if (typeof value === 'string' || typeof value === 'number') return String(value);
      if (Array.isArray(value)) return value.map(extractText).filter(Boolean).join(' ');
      if (value && typeof value === 'object') {
        return Object.values(value as Record<string, unknown>).map(extractText).filter(Boolean).join(' ');
      }
      return '';
    };
    const abstract = stripMarkup(articles.map((article) =>
      extractText(article.MedlineCitation?.Article?.Abstract?.AbstractText),
    ).filter(Boolean).join(' '));
    return abstract || undefined;
  }

  private async enrichMissingAbstract(work: CrossrefWork, doi: string): Promise<CrossrefWork> {
    const existingAbstract = stripMarkup(work.abstract);
    if (existingAbstract) return { ...work, abstract: existingAbstract };

    try {
      const pubMedAbstract = await this.getPubMedAbstract(doi);
      if (pubMedAbstract) return { ...work, abstract: pubMedAbstract };
    } catch (error) {
      logger.warn({ err: error, doi: normalizeDoiInput(doi) }, 'PubMed abstract fallback failed');
    }

    const title = work.title?.find(Boolean)?.trim() || '';
    const authors = (work.author || []).map(authorName).filter(Boolean).join('; ');
    const recovered = await this.findWorkWithAbstract({ doi, title, authors, year: getYear(work) });
    const abstract = stripMarkup(recovered?.abstract);
    return abstract ? { ...work, abstract } : work;
  }

  async importByDoi(projectId: string, doi: string, searchSourceId?: string): Promise<PaperImportResult> {
    const work = await this.enrichMissingAbstract(await this.getWorkByDoi(doi), doi);
    const paper = mapCrossrefWorkToPaper(work, searchSourceId);
    const result = await this.papersService.importBatch(projectId, 'CROSSREF', [paper]);

    return {
      importBatchId: result.batchId,
      totalRecords: 1,
      importedRecords: result.importedCount,
      duplicateRecords: 0,
      skippedRecords: 0,
      updatedRecords: 0,
      errors: [],
      importedPaperIds: result.importedPaperIds,
    };
  }

  async searchWorks(query: CrossrefQuery, projectId?: string) {
    const rows = Math.min(Math.max(query.rows || 20, 1), 100);
    const params: Record<string, string | number> = { rows };

    if (query.query) params['query.bibliographic'] = query.query;

    if (query.queryAuthor) params['query.author'] = query.queryAuthor;
    if (query.queryTitle) params['query.title'] = query.queryTitle;
    if (query.sort) params.sort = query.sort;
    if (query.order) params.order = query.order;
    if (query.cursor) {
      params.cursor = query.cursor;
    } else if (query.offset !== undefined) {
      params.offset = query.offset;
    }

    try {
      const response = await axios.get<{ message: CrossrefMessageList }>(
        `${env.CROSSREF_BASE_URL}/works`,
        { params, headers: this.headers, timeout: 15000 },
      );

      const importedDois = new Set<string>();
      if (projectId) {
        const papers = await papersForProject(db.collection('projects').doc(projectId)).get();
        for (const paper of await hydratePapers(papers.docs.map((doc) => doc.data() as Paper))) {
          const doi = deduplicationService.normalizeDoi(paper.doi);
          if (doi) importedDois.add(doi);
        }
      }

      const message = response.data.message;
      return {
        'items-per-page': message['items-per-page'],
        query: message.query,
        'total-results': message['total-results'],
        'next-cursor': message['next-cursor'],
        items: message.items.filter((work) => Boolean(work.DOI)).map((work) => {
          const doi = deduplicationService.normalizeDoi(work.DOI);
          return mapCrossrefWorkToDto(work, Boolean(doi && importedDois.has(doi)));
        }),
      };
    } catch (error) {
      logger.error({ err: error, query }, 'Crossref works search failed');
      throw new BadRequestError('Crossref search failed. Please try again later.', 'CROSSREF_SEARCH_FAILED');
    }
  }

  async getWorkDetail(doi: string, projectId?: string): Promise<CrossrefWorkDto> {
    const work = await this.enrichMissingAbstract(await this.getWorkByDoi(doi), doi);
    let isImported = false;

    if (projectId) {
      const normalizedDoi = normalizeDoiInput(work.DOI || doi);
      const papers = await papersForProject(db.collection('projects').doc(projectId)).get();
      isImported = (await hydratePapers(papers.docs.map((doc) => doc.data() as Paper)))
        .some((paper) => deduplicationService.normalizeDoi(paper.doi) === normalizedDoi);
    }

    return mapCrossrefWorkToDto(work, isImported);
  }
}
