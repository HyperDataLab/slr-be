import { db } from '../../config/firebase.js';
import { uploadToFirebaseStorage } from '../../config/firebase-storage.js';
import { Paper, PaperStatus } from './papers.types.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { DeduplicationService } from '../deduplication/deduplication.service.js';
import { PaginatedResult } from '../../shared/types/common.types.js';

export class PapersService {
  private deduplicationService = new DeduplicationService();

  async createPaper(
    projectId: string,
    data: {
      title: string;
      abstract?: string;
      authors?: any[];
      doi?: string;
      year?: number;
      journal?: string;
      source?: string;
    }
  ): Promise<Paper> {
    const papersRef = db.collection('projects').doc(projectId).collection('papers');
    const paperDoc = papersRef.doc();
    const now = new Date().toISOString();

    const normalizedTitle = this.deduplicationService.normalizeTitle(data.title);
    const normalizedDoi = this.deduplicationService.normalizeDoi(data.doi);

    const paper: Paper = {
      id: paperDoc.id,
      projectId,
      title: data.title,
      normalizedTitle,
      abstract: data.abstract || '',
      authors: data.authors || [],
      doi: data.doi,
      normalizedDoi,
      year: data.year,
      journal: data.journal || '',
      source: data.source || 'MANUAL',
      status: 'IMPORTED',
      isDuplicate: false,
      createdAt: now,
      updatedAt: now,
    };

    await paperDoc.set(paper);
    return paper;
  }

  async importBatch(
    projectId: string,
    source: string,
    papersList: Array<{
      title: string;
      abstract?: string;
      authors?: any[];
      doi?: string;
      year?: number;
      journal?: string;
      sourceId?: string;
    }>
  ): Promise<{ importedCount: number; batchId: string }> {
    const projectRef = db.collection('projects').doc(projectId);
    const batchDoc = projectRef.collection('importBatches').doc();
    const now = new Date().toISOString();

    const batch = db.batch();

    batch.set(batchDoc, {
      id: batchDoc.id,
      source,
      count: papersList.length,
      createdAt: now,
    });

    const papersRef = projectRef.collection('papers');

    for (const item of papersList) {
      const doc = papersRef.doc();
      const paper: Paper = {
        id: doc.id,
        projectId,
        title: item.title,
        normalizedTitle: this.deduplicationService.normalizeTitle(item.title),
        abstract: item.abstract || '',
        authors: item.authors || [],
        doi: item.doi,
        normalizedDoi: this.deduplicationService.normalizeDoi(item.doi),
        year: item.year,
        journal: item.journal || '',
        source,
        sourceId: item.sourceId,
        status: 'IMPORTED',
        isDuplicate: false,
        createdAt: now,
        updatedAt: now,
      };
      batch.set(doc, paper);
    }

    await batch.commit();

    return {
      importedCount: papersList.length,
      batchId: batchDoc.id,
    };
  }

  async listPapers(
    projectId: string,
    options: { status?: PaperStatus; limit?: number; cursor?: string }
  ): Promise<PaginatedResult<Paper>> {
    let query: FirebaseFirestore.Query = db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .orderBy('createdAt', 'desc');

    if (options.status) {
      query = query.where('status', '==', options.status);
    }

    const pageSize = options.limit || 50;
    query = query.limit(pageSize + 1);

    if (options.cursor) {
      const cursorDoc = await db
        .collection('projects')
        .doc(projectId)
        .collection('papers')
        .doc(options.cursor)
        .get();

      if (cursorDoc.exists) {
        query = query.startAfter(cursorDoc);
      }
    }

    const snapshot = await query.get();
    const hasMore = snapshot.docs.length > pageSize;
    const docs = hasMore ? snapshot.docs.slice(0, pageSize) : snapshot.docs;

    const items = docs.map((doc) => doc.data() as Paper);
    const nextCursor = hasMore && docs.length > 0 ? docs[docs.length - 1].id : undefined;

    return {
      items,
      nextCursor,
      hasMore,
    };
  }

  async getPaper(projectId: string, paperId: string): Promise<Paper> {
    const doc = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId)
      .get();

    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    return doc.data() as Paper;
  }

  async updatePaperStatus(projectId: string, paperId: string, status: PaperStatus): Promise<void> {
    const paperRef = db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId);

    const doc = await paperRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    await paperRef.update({
      status,
      updatedAt: new Date().toISOString(),
    });
  }

  async uploadPaperPdf(
    projectId: string,
    paperId: string,
    fileBuffer: Buffer,
    fileName: string,
    fileSize: number
  ): Promise<Paper> {
    const paperRef = db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId);

    const doc = await paperRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    const fileNameOnStorage = `${paperId}-${Date.now()}.pdf`;
    const uploadResult = await uploadToFirebaseStorage(
      fileBuffer,
      `slr-system/projects/${projectId}/papers`,
      fileNameOnStorage,
      'application/pdf'
    );

    const now = new Date().toISOString();
    const pdfMetadata = {
      storagePath: uploadResult.public_id,
      url: uploadResult.secure_url,
      fileName,
      sizeBytes: fileSize,
      uploadedAt: now,
      processingStatus: 'COMPLETED' as const,
      grobidExtracted: false,
    };

    await paperRef.update({
      pdf: pdfMetadata,
      pdfUrl: uploadResult.secure_url,
      pdfFileName: fileName,
      updatedAt: now,
    });

    const updatedDoc = await paperRef.get();
    return updatedDoc.data() as Paper;
  }

  async deletePaper(projectId: string, paperId: string): Promise<void> {
    const paperRef = db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .doc(paperId);

    const doc = await paperRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Paper not found');
    }

    await paperRef.delete();
  }
}
