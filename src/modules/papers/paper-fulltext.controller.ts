import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { GrobidService } from '../grobid/grobid.service.js';
import { PapersService } from './papers.service.js';
import { createUploadSignature } from '../../config/cloudinary.js';
import { paperAssetBaseName } from './paper-assets.js';
import { db } from '../../config/firebase.js';
import axios from 'axios';
import { logger } from '../../config/logger.js';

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

      const paperDoc = await db
        .collection('projects')
        .doc(projectId)
        .collection('papers')
        .doc(paperId)
        .get();

      if (!paperDoc.exists) {
        throw new NotFoundError('Paper not found');
      }

      const uploadTime = new Date();
      const baseName = paperAssetBaseName(projectId, fileName, uploadTime);
      const pdfName = baseName + '.pdf';
      const folder = 'slr-system/projects/' + projectId + '/papers';

      const signatureData = createUploadSignature({
        folder,
        publicId: pdfName,
        resourceType: 'raw',
      });

      return res.status(200).json({
        success: true,
        isSuccess: true,
        data: {
          ...signatureData,
          baseName,
          fileName,
          expectedPublicId: folder + '/' + pdfName,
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
      const extractWithGrobid = req.body.extractWithGrobid === true || req.body.extractWithGrobid === 'true' || req.body.ExtractWithGrobid === true || req.body.ExtractWithGrobid === 'true';

      if (!projectId || !paperId || !publicId || !secureUrl || !fileName || !baseName) {
        throw new BadRequestError('projectId, paperId, publicId, secureUrl, fileName, and baseName are required');
      }

      let extracted = null;
      if (extractWithGrobid) {
        try {
          const resp = await axios.get(secureUrl, { responseType: 'arraybuffer', timeout: 15000 });
          extracted = await new GrobidService().processHeader(Buffer.from(resp.data));
        } catch (err) {
          logger.warn({ err }, 'Could not extract GROBID metadata from direct upload asset');
        }
      }

      const paper = await this.papersService.finalizeDirectPaperPdfUpload(
        projectId,
        paperId,
        {
          publicId,
          secureUrl,
          originalName: fileName,
          sizeBytes,
          baseName,
          grobidExtracted: Boolean(extracted),
        },
        extracted,
      );

      return res.status(200).json({
        success: true,
        isSuccess: true,
        data: {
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
          status: paper.status || 'IMPORTED',
          statusText: paper.status || 'Imported',
          fullTextRetrievalStatus: 2,
          fullTextRetrievalStatusText: 'Retrieved',
          decisions: [],
          resolution: null,
          extraction: null,
          metadataSources: null,
          extractionResult: null,
        },
        message: 'PDF finalized and metadata uploaded successfully to Cloudinary',
      });
    } catch (error) {
      next(error);
    }
  };

  uploadPdf = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      const { ProjectId: projectId, PaperId: paperId, ExtractWithGrobid } = req.body;
      if (!file) throw new BadRequestError('No PDF file uploaded');
      if (!projectId || !paperId) throw new BadRequestError('ProjectId and PaperId are required in FormData');

      const header = ExtractWithGrobid === 'true' || ExtractWithGrobid === true
        ? await new GrobidService().processHeader(file.buffer)
        : null;
      const paper = await this.papersService.uploadPaperPdf(
        projectId,
        paperId,
        file.buffer,
        file.originalname,
        file.size,
        header,
      );

      res.status(200).json({
        success: true,
        isSuccess: true,
        data: {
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
          status: paper.status || 'IMPORTED',
          statusText: paper.status || 'Imported',
          fullTextRetrievalStatus: 2,
          fullTextRetrievalStatusText: 'Retrieved',
          decisions: [],
          resolution: null,
          extraction: null,
          metadataSources: null,
          extractionResult: null,
        },
        message: 'PDF and metadata uploaded successfully to Cloudinary',
      });
    } catch (error) {
      next(error);
    }
  };
}
