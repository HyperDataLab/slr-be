import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PaperImportService } from './paper-import.service.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { createUploadSignature } from '../../config/cloudinary.js';
import { paperAssetBaseName } from '../papers/paper-assets.js';
import { paperStagingPdfPublicId, paperUploadStagingFolder } from '../papers/paper-storage-paths.js';

export class PaperImportController {
  private paperImportService = new PaperImportService();

  createPdfUploadSignature = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = String(req.body.projectId || '').trim();
      const fileName = String(req.body.fileName || '').trim();
      if (!fileName || !fileName.toLowerCase().endsWith('.pdf')) {
        throw new BadRequestError('A PDF file name is required', 'INVALID_FILE_TYPE');
      }
      const baseName = paperAssetBaseName(projectId, fileName);
      const publicId = paperStagingPdfPublicId(projectId, baseName);
      const folder = paperUploadStagingFolder(projectId);
      const signature = createUploadSignature({ folder, publicId: `${baseName}.pdf`, resourceType: 'raw', deliveryType: 'authenticated' });
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: { ...signature, baseName, fileName, expectedPublicId: publicId },
        message: 'Direct upload signature generated successfully',
      });
    } catch (error) {
      next(error);
    }
  };

  finalizeDirectPdfBatch = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const assets = req.body.assets;
      if (!Array.isArray(assets)) throw new BadRequestError('An assets array is required', 'ASSETS_REQUIRED');
      const result = await this.paperImportService.finalizeDirectPdfImportBatch(
        String(req.body.projectId),
        assets.map((asset: Record<string, unknown>) => ({
          publicId: String(asset.publicId || ''),
          fileName: String(asset.fileName || ''),
          sizeBytes: Number(asset.sizeBytes || 0),
          baseName: String(asset.baseName || ''),
        })),
        typeof req.body.searchSourceId === 'string' && req.body.searchSourceId ? req.body.searchSourceId : undefined,
      );
      const failed = result.totalRecords - result.importedRecords;
      res.status(result.importedRecords > 0 ? 201 : 400).json({
        success: result.importedRecords > 0,
        isSuccess: result.importedRecords > 0,
        data: result,
        message: failed > 0
          ? `Imported ${result.importedRecords}/${result.totalRecords} PDF files (${failed} failed)`
          : `Imported ${result.importedRecords} paper${result.importedRecords === 1 ? '' : 's'} from PDF`,
        errors: result.errors.length > 0 ? result.errors : null,
      });
    } catch (error) {
      next(error);
    }
  };

  importPdfFile = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      if (!file) throw new BadRequestError('A PDF file is required', 'FILE_REQUIRED');
      if (file.mimetype !== 'application/pdf' && !file.originalname.toLowerCase().endsWith('.pdf')) {
        throw new BadRequestError('Only .pdf files are supported by this endpoint', 'INVALID_FILE_TYPE');
      }

      const result = await this.paperImportService.importPdf(
        String(req.body.projectId),
        file,
        typeof req.body.searchSourceId === 'string' ? req.body.searchSourceId : undefined,
      );
      res.status(201).json({
        isSuccess: true,
        data: result,
        message: 'Imported 1 paper from PDF',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  importPdfFiles = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const files = Array.isArray(req.files) ? req.files : [];
      if (files.length === 0) throw new BadRequestError('At least one PDF file is required', 'FILE_REQUIRED');

      const result = await this.paperImportService.importPdfBatch(
        String(req.body.projectId),
        files,
        typeof req.body.searchSourceId === 'string' && req.body.searchSourceId ? req.body.searchSourceId : undefined,
      );
      const failed = result.totalRecords - result.importedRecords;
      res.status(result.importedRecords > 0 ? 201 : 400).json({
        isSuccess: result.importedRecords > 0,
        data: result,
        message: failed > 0
          ? `Imported ${result.importedRecords}/${result.totalRecords} PDF files (${failed} failed)`
          : `Imported ${result.importedRecords} paper${result.importedRecords === 1 ? '' : 's'} from PDF`,
        errors: result.errors.length > 0 ? result.errors : null,
      });
    } catch (error) {
      next(error);
    }
  };

  importRisFile = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      if (!file) throw new BadRequestError('A RIS file is required', 'FILE_REQUIRED');
      if (!file.originalname.toLowerCase().endsWith('.ris')) {
        throw new BadRequestError('Only .ris files are supported by this endpoint', 'INVALID_FILE_TYPE');
      }

      const result = await this.paperImportService.importBibliographyFile(
        String(req.body.projectId),
        file.buffer.toString('utf8'),
        'RIS',
        typeof req.body.searchSourceId === 'string' ? req.body.searchSourceId : undefined,
        typeof req.body.searchExecutionId === 'string' ? req.body.searchExecutionId : undefined,
      );
      res.status(201).json({
        isSuccess: true,
        data: result,
        message: `Imported ${result.importedRecords} papers from RIS (${result.duplicateRecords} duplicates skipped)`,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  importBibTexFile = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      if (!file) throw new BadRequestError('A BibTeX file is required', 'FILE_REQUIRED');
      if (!file.originalname.toLowerCase().endsWith('.bib')) {
        throw new BadRequestError('Only .bib files are supported by this endpoint', 'INVALID_FILE_TYPE');
      }

      const result = await this.paperImportService.importBibliographyFile(
        String(req.body.projectId),
        file.buffer.toString('utf8'),
        'BIBTEX',
        typeof req.body.searchSourceId === 'string' ? req.body.searchSourceId : undefined,
        typeof req.body.searchExecutionId === 'string' ? req.body.searchExecutionId : undefined,
      );
      res.status(201).json({
        isSuccess: true,
        data: result,
        message: `Imported ${result.importedRecords} papers from BibTeX (${result.duplicateRecords} duplicates skipped)`,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  importByDoi = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { doi, projectId, searchSourceId } = req.body;
      const result = await this.paperImportService.importByDoi(projectId, doi, searchSourceId);
      res.status(201).json({ isSuccess: true, data: result, message: 'Paper imported successfully from DOI', errors: null });
    } catch (error) {
      next(error);
    }
  };

  importFromCrossref = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { query, projectId, searchSourceId } = req.body;
      const response = await this.paperImportService.searchWorks(query, projectId);
      const items = response.items.slice(0, 1);

      if (items.length === 0) {
        res.status(200).json({
          isSuccess: true,
          data: { importBatchId: null, totalRecords: 0, importedRecords: 0, duplicateRecords: 0, skippedRecords: 0, updatedRecords: 0, errors: [], importedPaperIds: [] },
          message: 'No Crossref works matched the query',
          errors: null,
        });
        return;
      }

      const result = await this.paperImportService.importByDoi(projectId, items[0].DOI, searchSourceId);
      res.status(201).json({ isSuccess: true, data: result, message: 'Paper imported successfully from Crossref', errors: null });
    } catch (error) {
      next(error);
    }
  };

  searchWorks = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, ...query } = req.query;
      const data = await this.paperImportService.searchWorks(query, typeof projectId === 'string' ? projectId : undefined);
      res.status(200).json({ isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  getWorkDetail = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { doi } = req.params;
      const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
      const data = await this.paperImportService.getWorkDetail(doi, projectId);
      res.status(200).json({ isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };
}
