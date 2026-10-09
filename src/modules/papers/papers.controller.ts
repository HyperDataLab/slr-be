import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PapersService } from './papers.service.js';
import { PaperStatus } from './papers.types.js';
import { assertUploadablePdf } from '../grobid/pdf-validation.js';
import { tryEnqueuePdfProcessing } from '../pdf-processing/pdf-processing.service.js';

export class PapersController {
  private papersService = new PapersService();

  create = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const paper = await this.papersService.createPaper(projectId, req.body);
      res.status(201).json({ success: true, data: paper });
    } catch (error) {
      next(error);
    }
  };

  importBatch = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const { source, papers } = req.body;
      const result = await this.papersService.importBatch(projectId, source, papers);
      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  list = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const {
        status, limit, cursor, pageNumber, pageSize, searchText, keyword,
        yearFrom, yearTo, searchSourceId, importBatchId, doiState,
        fullTextState, onlyUnused, recentlyImported,
      } = req.query;

      if (pageNumber !== undefined || pageSize !== undefined || searchText !== undefined || keyword !== undefined) {
        const result = await this.papersService.listPaperPool(projectId, {
          pageNumber: pageNumber ? Number(pageNumber) : undefined,
          pageSize: pageSize ? Number(pageSize) : undefined,
          searchText: searchText as string | undefined,
          keyword: keyword as string | undefined,
          yearFrom: yearFrom ? Number(yearFrom) : undefined,
          yearTo: yearTo ? Number(yearTo) : undefined,
          searchSourceId: searchSourceId as string | undefined,
          importBatchId: importBatchId as string | undefined,
          doiState: doiState as 'all' | 'has' | 'missing' | undefined,
          fullTextState: fullTextState as 'all' | 'has' | 'missing' | undefined,
          onlyUnused: String(onlyUnused).toLowerCase() === 'true',
          recentlyImported: String(recentlyImported).toLowerCase() === 'true',
        });
        res.status(200).json({ success: true, isSuccess: true, data: result, message: '', errors: null });
        return;
      }

      const result = await this.papersService.listPapers(projectId, {
        status: status as PaperStatus | undefined,
        limit: limit ? Number(limit) : undefined,
        cursor: cursor as string | undefined,
      });

      res.status(200).json({ success: true, isSuccess: true, data: result, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const paper = await this.papersService.getPaper(projectId, paperId);
      res.status(200).json({ success: true, data: paper });
    } catch (error) {
      next(error);
    }
  };

  assign = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await this.papersService.assignPapers(
        req.user!.uid,
        req.user?.roles?.includes('ADMIN') ?? false,
        req.body,
      );
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: null,
        message: `${result.assignedCount} paper(s) assigned to ${result.memberIds.length} reviewers`,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getByIdGlobal = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const paper = await this.papersService.getPaperByIdGlobal(
        req.params.paperId,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json({ isSuccess: true, success: true, data: paper, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  uploadPdf = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const file = req.file;
      if (!file) {
        res.status(400).json({ success: false, message: 'No PDF file uploaded' });
        return;
      }
      assertUploadablePdf(file.buffer);
      const updatedPaper = await this.papersService.uploadPaperPdf(
        projectId,
        paperId,
        file.buffer,
        file.originalname,
        file.size
      );
      const processing = await tryEnqueuePdfProcessing(projectId, paperId, updatedPaper.pdf?.storagePath);
      res.status(200).json({ success: true, isSuccess: true, data: processing ? { ...updatedPaper, processing } : updatedPaper, message: 'PDF and metadata uploaded successfully to Cloudinary' });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      await this.papersService.deletePaper(projectId, paperId);
      res.status(200).json({ success: true, isSuccess: true, data: null, message: 'Paper deleted successfully', errors: null });
    } catch (error) {
      next(error);
    }
  };

  deleteGlobal = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { paperId } = req.params;
      await this.papersService.deletePaperByIdGlobal(
        paperId,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json({ success: true, isSuccess: true, data: null, message: 'Paper deleted successfully', errors: null });
    } catch (error) {
      next(error);
    }
  };
}
