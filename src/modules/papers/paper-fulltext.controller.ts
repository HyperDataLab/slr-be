import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { PapersService } from './papers.service.js';
import { createUploadSignature } from '../../config/cloudinary.js';
import { paperAssetBaseName, verifyPaperPdfAsset } from './paper-assets.js';
import { paperStagingPdfPublicId, paperUploadStagingFolder } from './paper-storage-paths.js';
import { db } from '../../config/firebase.js';
import { assertUploadablePdf } from '../grobid/pdf-validation.js';
import { retryPdfProcessing, tryEnqueuePdfProcessing } from '../pdf-processing/pdf-processing.service.js';
import { toExtractionStatus, type ExtractionStatus } from '../pdf-processing/extraction-status.js';
import type { PdfProcessingTicket } from '../pdf-processing/pdf-processing.types.js';
import type { Paper } from './papers.types.js';

import { papersForProject } from './paper-collection.js';
const pendingExtraction = (ticket: PdfProcessingTicket | null): ExtractionStatus | null =>
  ticket
    ? { requested: true, provider: 'GROBID', status: 'pending', message: 'Full-text extraction queued', retryToken: null }
    : null;

function uploadResponseData(projectId: string, paperId: string, paper: Paper, ticket: PdfProcessingTicket | null) {
  return {
    paperId,
    title: paper.title || '',
    doi: paper.doi || null,
    authors: paper.authors.map((author) => typeof author === 'string' ? author : author.name).join(', ') || null,
    publicationYear: paper.year || null,
    abstract: paper.abstract || null,
    pdfUrl: paper.pdfUrl,
    pdfFileName: paper.pdfFileName,
    metadataFile: paper.metadataFile || null,
    metadataUrl: paper.metadataFile?.url || null,
    fullTextMarkdownUrl: `/api/projects/${encodeURIComponent(projectId)}/papers/${encodeURIComponent(paperId)}/fulltext-markdown`,
    status: paper.status || 'IMPORTED',
    statusText: paper.status || 'Imported',
    fullTextRetrievalStatus: 2,
    fullTextRetrievalStatusText: 'Retrieved',
    decisions: [],
    resolution: null,
    extraction: pendingExtraction(ticket) ?? toExtractionStatus(paper.pdf),
    metadataSources: null,
    extractionResult: null,
    ...(ticket ? { processing: ticket } : {}),
  };
}

export class PaperFulltextController {
  private papersService = new PapersService();

  getUploadSignature = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = String(req.body.projectId || req.body.ProjectId || req.params.projectId || '').trim();
      const paperId = String(req.body.paperId || req.body.PaperId || req.params.paperId || '').trim();
      const fileName = String(req.body.fileName || req.body.FileName || req.query.fileName || '').trim();

      if (!projectId) throw new BadRequestError('ProjectId is required', 'PROJECT_ID_REQUIRED');
      if (!paperId) throw new BadRequestError('PaperId is required', 'PAPER_ID_REQUIRED');
      if (!fileName) throw new BadRequestError('FileName is required', 'FILE_NAME_REQUIRED');

      const paperDoc = await papersForProject(db
        .collection('projects')
        .doc(projectId))
        .doc(paperId)
        .get();

      if (!paperDoc.exists) {
        throw new NotFoundError('Paper not found');
      }

      const uploadTime = new Date();
      const baseName = paperAssetBaseName(projectId, fileName, uploadTime);
      const pdfName = baseName + '.pdf';
      const folder = paperUploadStagingFolder(projectId);

      const signatureData = createUploadSignature({
        folder,
        publicId: pdfName,
        resourceType: 'raw',
        deliveryType: 'authenticated',
      });

      return res.status(200).json({
        success: true,
        isSuccess: true,
        data: {
          ...signatureData,
          baseName,
          fileName,
          expectedPublicId: paperStagingPdfPublicId(projectId, baseName),
        },
        message: 'Direct upload signature generated successfully',
      });
    } catch (error) {
      next(error);
    }
  };

  finalizeUpload = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = String(req.body.projectId || req.body.ProjectId || req.params.projectId || '').trim();
      const paperId = String(req.body.paperId || req.body.PaperId || req.params.paperId || '').trim();
      const publicId = String(req.body.publicId || req.body.PublicId || '').trim();
      const secureUrl = String(req.body.secureUrl || req.body.SecureUrl || req.body.url || '').trim();
      const fileName = String(req.body.fileName || req.body.FileName || '').trim();
      const baseName = String(req.body.baseName || req.body.BaseName || '').trim();
      const sizeBytes = Number(req.body.bytes || req.body.sizeBytes || req.body.size || 0);

      if (!projectId || !paperId || !publicId || !secureUrl || !fileName || !baseName) {
        throw new BadRequestError('projectId, paperId, publicId, secureUrl, fileName, and baseName are required');
      }

      // `extractWithGrobid` is still accepted for compatibility, but full-text processing
      // now always runs in the background for every uploaded PDF.
      // The client supplied secureUrl is never fetched or stored; the asset is verified instead.
      const verified = await verifyPaperPdfAsset(projectId, baseName, publicId);

      const paper = await this.papersService.finalizeDirectPaperPdfUpload(
        projectId,
        paperId,
        {
          publicId: verified.publicId,
          secureUrl: verified.url,
          originalName: fileName,
          sizeBytes: verified.bytes || sizeBytes,
          baseName,
          deliveryType: verified.deliveryType,
        },
      );
      const ticket = await tryEnqueuePdfProcessing(projectId, paperId, paper.pdf?.storagePath);

      return res.status(200).json({
        success: true,
        isSuccess: true,
        data: uploadResponseData(projectId, paperId, paper, ticket),
        message: 'PDF uploaded; GROBID full-text extraction is queued. Refresh paper details for the completed Markdown URL.',
      });
    } catch (error) {
      next(error);
    }
  };

  /** Queues a new full-text extraction run for the paper's current PDF. */
  extractMetadata = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = String(req.body?.projectId || req.body?.ProjectId || req.query.projectId || '').trim();
      const paperId = String(req.params.paperId || '').trim();
      if (!projectId) throw new BadRequestError('ProjectId is required', 'PROJECT_ID_REQUIRED');
      if (!paperId) throw new BadRequestError('PaperId is required', 'PAPER_ID_REQUIRED');

      const ticket = await retryPdfProcessing(projectId, paperId);
      return res.status(202).json({
        success: true,
        isSuccess: true,
        data: { paperId, extraction: pendingExtraction(ticket), processing: ticket },
        message: 'Full-text extraction queued',
      });
    } catch (error) {
      next(error);
    }
  };

  uploadPdf = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      const { ProjectId: projectId, PaperId: paperId } = req.body;
      if (!file) throw new BadRequestError('No PDF file uploaded');
      if (!projectId || !paperId) throw new BadRequestError('ProjectId and PaperId are required in FormData');
      assertUploadablePdf(file.buffer);

      // `ExtractWithGrobid` is still accepted for compatibility; full-text processing always runs.
      const paper = await this.papersService.uploadPaperPdf(
        projectId,
        paperId,
        file.buffer,
        file.originalname,
        file.size,
      );
      const ticket = await tryEnqueuePdfProcessing(projectId, paperId, paper.pdf?.storagePath);

      res.status(200).json({
        success: true,
        isSuccess: true,
        data: uploadResponseData(projectId, paperId, paper, ticket),
        message: 'PDF uploaded; GROBID full-text extraction is queued. Refresh paper details for the completed Markdown URL.',
      });
    } catch (error) {
      next(error);
    }
  };
}
