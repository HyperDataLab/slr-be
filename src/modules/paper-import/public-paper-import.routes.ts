import { Router, type NextFunction, type Request, type Response } from 'express';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { paperImportUpload } from '../../middleware/upload.middleware.js';
import { requirePublicApiKey, requirePublicApiScope } from '../../middleware/public-api-key.middleware.js';
import type { RepositoryApiRequest } from '../repository-api/repository-api.auth.js';
import { PaperImportService } from './paper-import.service.js';
import { db } from '../../config/firebase.js';
import { createUploadSignature } from '../../config/cloudinary.js';
import { paperAssetBaseName } from '../papers/paper-assets.js';
import { paperUploadStagingFolder } from '../papers/paper-storage-paths.js';

const router = Router();
const paperImportService = new PaperImportService();
const requireProjectRead = requirePublicApiScope('project:read');
const requireProjectWrite = requirePublicApiScope('project:write', (req) => req.body?.projectId);

router.get(
  '/projects',
  requirePublicApiKey,
  requireProjectRead,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const snapshot = await db.collection('projects').get();
      const client = (req as RepositoryApiRequest).repositoryApiClient;
      const allowedProjectIds = client?.allowedProjectIds || [];
      const projects = snapshot.docs
        .map((doc) => {
          const data = doc.data() as Record<string, any>;
          return {
            id: doc.id,
            name: data.name || data.title || doc.id,
            description: data.description || '',
            status: data.status || 'ACTIVE',
            createdAt: data.createdAt || null,
          };
        })
        .filter((p) => p.status !== 'ARCHIVED')
        .filter((p) => !client || allowedProjectIds.includes('*') || allowedProjectIds.includes(p.id));

      return res.status(200).json({
        isSuccess: true,
        data: projects,
        message: 'Active projects retrieved successfully',
      });
    } catch (error) {
      return next(error);
    }
  },
);

/**
 * Generate a signed upload signature for direct client-to-Cloudinary upload
 * POST /api/public/papers/upload-signature
 */
router.post(
  '/upload-signature',
  requirePublicApiKey,
  requireProjectWrite,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const projectId = typeof req.body.projectId === 'string' ? req.body.projectId.trim() : '';
      const fileName = typeof req.body.fileName === 'string' ? req.body.fileName.trim() : '';

      if (!projectId) {
        throw new BadRequestError('projectId is required', 'PROJECT_ID_REQUIRED');
      }
      if (!fileName) {
        throw new BadRequestError('fileName is required', 'FILE_NAME_REQUIRED');
      }

      // Check project exists
      const projectDoc = await db.collection('projects').doc(projectId).get();
      if (!projectDoc.exists) {
        throw new NotFoundError('Project not found');
      }

      const uploadTime = new Date();
      const baseName = paperAssetBaseName(projectId, fileName, uploadTime);
      const pdfName = `${baseName}.pdf`;
      const folder = paperUploadStagingFolder(projectId);

      const signatureData = createUploadSignature({
        folder,
        publicId: pdfName,
        resourceType: 'raw',
        deliveryType: 'authenticated',
      });

      return res.status(200).json({
        isSuccess: true,
        data: {
          ...signatureData,
          baseName,
          fileName,
          expectedPublicId: `${folder}/${pdfName}`,
        },
        message: 'Direct upload signature generated successfully',
      });
    } catch (error) {
      return next(error);
    }
  },
);

/**
 * Finalize paper import after direct upload to Cloudinary
 * POST /api/public/papers/finalize-upload
 */
router.post(
  '/finalize-upload',
  requirePublicApiKey,
  requireProjectWrite,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const projectId = typeof req.body.projectId === 'string' ? req.body.projectId.trim() : '';
      const baseName = typeof req.body.baseName === 'string' ? req.body.baseName.trim() : '';
      const publicId = typeof req.body.publicId === 'string' ? req.body.publicId.trim() : '';
      const secureUrl = typeof req.body.secureUrl === 'string' ? req.body.secureUrl.trim() : '';
      const fileName = typeof req.body.fileName === 'string' ? req.body.fileName.trim() : '';
      const sizeBytes = Number(req.body.bytes || req.body.sizeBytes || 0);
      const rawMetadata = req.body.metadata;

      if (!projectId || !baseName || !publicId || !secureUrl || !fileName) {
        throw new BadRequestError('projectId, baseName, publicId, secureUrl, and fileName are required');
      }

      // Format metadata if provided
      let formattedMetadata: any = undefined;
      if (rawMetadata && typeof rawMetadata === 'object') {
        const rawAuthors = rawMetadata.authors;
        const authors = Array.isArray(rawAuthors)
          ? rawAuthors.map((a: any) => typeof a === 'string' ? { name: a.trim() } : { name: a?.name || '' }).filter((a: any) => a.name)
          : undefined;

        formattedMetadata = {
          title: typeof rawMetadata.title === 'string' ? rawMetadata.title.trim() : undefined,
          doi: typeof rawMetadata.doi === 'string' ? rawMetadata.doi.trim() : undefined,
          abstract: typeof rawMetadata.abstract === 'string' ? rawMetadata.abstract.trim() : undefined,
          authors,
          year: typeof rawMetadata.year === 'number' ? rawMetadata.year : undefined,
          journal: typeof rawMetadata.journal === 'string' ? rawMetadata.journal.trim() : undefined,
          journalIssn: typeof rawMetadata.journalIssn === 'string' ? rawMetadata.journalIssn.trim() : undefined,
          volume: typeof rawMetadata.volume === 'string' ? rawMetadata.volume.trim() : undefined,
          issue: typeof rawMetadata.issue === 'string' ? rawMetadata.issue.trim() : undefined,
          pages: typeof rawMetadata.pages === 'string' ? rawMetadata.pages.trim() : undefined,
          classification: rawMetadata.classification && typeof rawMetadata.classification === 'object'
            ? {
                primaryTopicId: typeof rawMetadata.classification.primaryTopicId === 'string' ? rawMetadata.classification.primaryTopicId : undefined,
                topicIds: Array.isArray(rawMetadata.classification.topicIds) ? rawMetadata.classification.topicIds.filter((id: unknown): id is string => typeof id === 'string') : [],
                subfieldIds: Array.isArray(rawMetadata.classification.subfieldIds) ? rawMetadata.classification.subfieldIds.filter((id: unknown): id is string => typeof id === 'string') : [],
                fieldIds: Array.isArray(rawMetadata.classification.fieldIds) ? rawMetadata.classification.fieldIds.filter((id: unknown): id is string => typeof id === 'string') : [],
                domainIds: Array.isArray(rawMetadata.classification.domainIds) ? rawMetadata.classification.domainIds.filter((id: unknown): id is string => typeof id === 'string') : [],
                taxonomyVersion: typeof rawMetadata.classification.taxonomyVersion === 'string' ? rawMetadata.classification.taxonomyVersion : undefined,
              }
            : undefined,
        };
      }

      const result = await paperImportService.finalizeDirectPdfImport(
        projectId,
        {
          publicId,
          secureUrl,
          fileName,
          sizeBytes,
          baseName,
        },
        formattedMetadata,
      );

      return res.status(201).json({
        isSuccess: true,
        data: result,
        message: 'PDF imported; GROBID full-text extraction is queued. Refresh paper details for the completed Markdown URL.',
        errors: null,
      });
    } catch (error) {
      return next(error);
    }
  },
);

/**
 * Legacy proxy upload endpoint (retained for backward compatibility)
 * POST /api/public/papers/upload-pdf
 */
router.post(
  '/upload-pdf',
  requirePublicApiKey,
  paperImportUpload.single('file'),
  requireProjectWrite,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      const projectId = typeof req.body.projectId === 'string' ? req.body.projectId.trim() : '';

      if (!projectId) {
        throw new BadRequestError('projectId is required', 'PROJECT_ID_REQUIRED');
      }
      if (!file) {
        throw new BadRequestError('A PDF file is required', 'FILE_REQUIRED');
      }
      if (file.mimetype !== 'application/pdf' && !file.originalname.toLowerCase().endsWith('.pdf')) {
        throw new BadRequestError('Only .pdf files are supported', 'INVALID_FILE_TYPE');
      }

      const result = await paperImportService.importPdf(projectId, file);
      return res.status(201).json({
        isSuccess: true,
        data: result,
        message: 'PDF imported; GROBID full-text extraction is queued. Refresh paper details for the completed Markdown URL.',
        errors: null,
      });
    } catch (error) {
      return next(error);
    }
  },
);

export default router;
