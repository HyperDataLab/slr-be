import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { GrobidService } from '../grobid/grobid.service.js';
import { PapersService } from './papers.service.js';

export class PaperFulltextController {
  private papersService = new PapersService();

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
