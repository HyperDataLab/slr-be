import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { uploadToFirebaseStorage } from '../../config/firebase-storage.js';
import { db } from '../../config/firebase.js';
import { NotFoundError, BadRequestError } from '../../shared/errors/app-error.js';

export class PaperFulltextController {
  uploadPdf = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      const { ProjectId: projectId, PaperId: paperId, ExtractWithGrobid } = req.body;

      if (!file) {
        throw new BadRequestError('No PDF file uploaded');
      }
      if (!projectId || !paperId) {
        throw new BadRequestError('ProjectId and PaperId are required in FormData');
      }

      // 1. Upload to Firebase Storage
      const folderName = `slr-system/projects/${projectId}/papers`;
      const fileName = `${paperId}-${Date.now()}.pdf`;
      const uploadResult = await uploadToFirebaseStorage(
        file.buffer,
        folderName,
        fileName,
        file.mimetype || 'application/pdf'
      );

      const pdfUrl = uploadResult.secure_url;
      const pdfFileName = file.originalname;

      // 2. Update Firestore
      const paperRef = db.collection('projects').doc(projectId).collection('papers').doc(paperId);
      const paperDoc = await paperRef.get();
      if (!paperDoc.exists) {
        throw new NotFoundError('Paper not found');
      }

      const paperData = paperDoc.data() || {};
      
      const now = new Date().toISOString();
      const pdfMetadata = {
        storagePath: uploadResult.public_id,
        url: pdfUrl,
        fileName: pdfFileName,
        sizeBytes: file.size,
        uploadedAt: now,
        processingStatus: 'COMPLETED',
        grobidExtracted: false
      };

      await paperRef.update({
        pdfUrl,
        pdfFileName,
        pdf: pdfMetadata,
        updatedAt: now,
      });

      // 3. Optional: call GROBID if ExtractWithGrobid === 'true' (skipping full implementation here)
      // if (ExtractWithGrobid === 'true') { ... }

      // 4. Return mock/compatible response for FE (PaperWithDecisionsResponse)
      const responseData = {
        paperId,
        title: paperData.title || '',
        doi: paperData.doi || null,
        authors: paperData.authors ? (Array.isArray(paperData.authors) ? paperData.authors.join(', ') : paperData.authors) : null,
        publicationYear: paperData.year || null,
        abstract: paperData.abstract || null,
        pdfUrl,
        pdfFileName,
        status: paperData.status || 'IMPORTED',
        statusText: paperData.status || 'Imported',
        fullTextRetrievalStatus: 2, // 2: Retrieved
        fullTextRetrievalStatusText: 'Retrieved',
        decisions: [],
        resolution: null,
        extraction: null,
        metadataSources: null,
        extractionResult: null
      };

      res.status(200).json({
        success: true,
        isSuccess: true, // FE compatibility
        data: responseData,
        message: 'PDF uploaded successfully to Firebase Storage',
      });
    } catch (error) {
      next(error);
    }
  };
}
