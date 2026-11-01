import { Router, type NextFunction, type Request, type Response } from 'express';
import { FieldPath } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { AppError, BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { repositoryApiService } from '../repository-api/repository-api.service.js';
import type { RepositoryApiClient } from '../repository-api/repository-api.auth.js';
import { paperArtifactDeliveryUrl } from '../papers/paper-assets.js';
import type { ArtifactRecord, ResearchWorkRecord } from '../research-repository/repository.types.js';

const router = Router();
router.use(requireAuth, requireGlobalAdmin);

function fileNameFor(artifact: ArtifactRecord, fallback: string): string {
  const storedName = artifact.publicId.split('/').pop()?.split('?')[0];
  return storedName && storedName.includes('.') ? storedName : fallback;
}

function authorsFor(authors: unknown): string {
  if (!Array.isArray(authors)) return '';
  return authors.map((author) => {
    if (typeof author === 'string') return author;
    if (author && typeof author === 'object' && 'name' in author) return String(author.name || '');
    return '';
  }).filter(Boolean).join(', ');
}

function send(res: Response, data: unknown) {
  return res.status(200).json({ isSuccess: true, data, errors: null });
}

async function createGlobalAdminRepositoryClient(workId: string): Promise<RepositoryApiClient> {
  const workRef = db.collection('researchWorks').doc(workId);
  const workSnapshot = await workRef.get();
  if (!workSnapshot.exists) throw new NotFoundError('Research Work not found', 'WORK_NOT_FOUND');

  const work = workSnapshot.data() as ResearchWorkRecord;
  const projectIds = new Set(work.accessPolicy?.allowedProjectIds || []);
  const artifactSnapshot = await workRef.collection('artifacts').get();
  for (const artifactDoc of artifactSnapshot.docs) {
    const artifact = artifactDoc.data() as ArtifactRecord;
    for (const projectId of artifact.accessPolicy?.allowedProjectIds || []) projectIds.add(projectId);
  }

  return {
    clientId: 'global-admin-paper-assets',
    scopes: ['repository:read', 'analysis:read', 'artifacts:download'],
    allowedProjectIds: Array.from(projectIds),
  };
}
router.get('/repository', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const limitValue = req.query.limit === undefined ? 100 : Number(req.query.limit);
    if (!Number.isInteger(limitValue) || limitValue < 1 || limitValue > 200) {
      throw new BadRequestError('limit must be an integer between 1 and 200', 'INVALID_PAPER_ASSET_PAGE');
    }
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : undefined;
    if (req.query.cursor !== undefined && (!cursor || typeof req.query.cursor !== 'string')) {
      throw new BadRequestError('cursor must be a non-empty document ID', 'INVALID_PAPER_ASSET_CURSOR');
    }

    let query = db.collection('researchWorks').orderBy(FieldPath.documentId());
    if (cursor) query = query.startAfter(cursor);
    const snapshot = await query.limit(limitValue + 1).get();
    const hasMore = snapshot.docs.length > limitValue;
    const docs = snapshot.docs.slice(0, limitValue);

    const items = await Promise.all(docs.map(async (doc) => {
      const work = doc.data() as ResearchWorkRecord;
      const pdfId = work.currentArtifactIds?.sourcePdf;
      const markdownId = work.currentArtifactIds?.fullTextMarkdown;
      const [pdfSnapshot, markdownSnapshot] = await Promise.all([
        pdfId ? doc.ref.collection('artifacts').doc(pdfId).get() : Promise.resolve(null),
        markdownId ? doc.ref.collection('artifacts').doc(markdownId).get() : Promise.resolve(null),
      ]);
      const pdf = pdfSnapshot?.exists ? pdfSnapshot.data() as ArtifactRecord : undefined;
      const markdown = markdownSnapshot?.exists ? markdownSnapshot.data() as ArtifactRecord : undefined;
      const readyPdf = pdf?.status === 'READY' ? pdf : undefined;
      const readyMarkdown = markdown?.status === 'READY' ? markdown : undefined;
      const pdfFileName = readyPdf ? fileNameFor(readyPdf, 'paper.pdf') : undefined;
      const markdownFileName = readyMarkdown ? fileNameFor(readyMarkdown, 'full-text.md') : undefined;
      const pdfUrl = readyPdf ? paperArtifactDeliveryUrl({
        publicId: readyPdf.publicId,
        deliveryType: readyPdf.deliveryType,
        fileName: pdfFileName!,
      }) : undefined;
      const markdownUrl = readyMarkdown ? paperArtifactDeliveryUrl({
        publicId: readyMarkdown.publicId,
        deliveryType: readyMarkdown.deliveryType,
        fileName: markdownFileName!,
      }) : undefined;
      const processingStatus = work.contentAvailability?.processingStatus;
      const pdfProcessingStatus = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'].includes(String(processingStatus))
        ? processingStatus
        : null;
      const metadata = work.canonicalMetadata;

      return {
        workId: doc.id,
        paper: {
          id: doc.id,
          workId: doc.id,
          title: metadata?.title || '',
          authors: authorsFor(metadata?.authors),
          abstract: metadata?.abstract || '',
          doi: metadata?.doi || work.identifiers?.doi,
          publicationYear: metadata?.publicationYear?.toString(),
          publicationYearInt: metadata?.publicationYear,
          journal: metadata?.journal || metadata?.venue,
          keywords: Array.isArray(metadata?.keywords) ? metadata.keywords.join(', ') : '',
          source: 'SHARED_REPOSITORY',
          fullTextAvailable: Boolean(work.contentAvailability?.hasPdf || readyPdf),
          pdfUrl,
          pdfFileName,
          metadataFile: readyMarkdown ? {
            fileName: markdownFileName,
            url: markdownUrl,
            sizeBytes: readyMarkdown.sizeBytes || undefined,
            checksum: readyMarkdown.checksum || undefined,
            updatedAt: readyMarkdown.updatedAt,
          } : null,
          metadataUrl: markdownUrl,
          pdfProcessingStatus,
          pdfFullTextStatus: readyMarkdown ? 'COMPLETED' : null,
          pdfProcessingError: null,
        },
        accessPolicy: {
          visibility: work.accessPolicy?.visibility || 'SYSTEM_WIDE',
          allowedProjectIds: work.accessPolicy?.allowedProjectIds || [],
        },
        createdAt: work.createdAt,
        updatedAt: work.updatedAt,
      };
    }));

    return send(res, {
      items,
      nextCursor: hasMore ? docs[docs.length - 1]?.id || null : null,
    });
  } catch (error) {
    return next(error);
  }
});


router.get('/repository/:workId/analysis', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const workId = req.params.workId;
    const client = await createGlobalAdminRepositoryClient(workId);
    const runs = await repositoryApiService.getAnalysisRuns(workId, client, 100);
    const run = runs.find((candidate) => candidate.recommended && candidate.artifacts.analysisJson)
      ?? runs.find((candidate) => candidate.artifacts.analysisJson);
    const artifactId = run?.artifacts.analysisJson?.artifactId;
    if (!run || !artifactId) return send(res, null);

    const file = await repositoryApiService.downloadWorkArtifact(workId, artifactId, client);
    const maxBytes = 10 * 1024 * 1024;
    if (file.contentLength && file.contentLength > maxBytes) {
      throw new AppError('Analysis JSON exceeds the supported size limit', 413, 'ANALYSIS_TOO_LARGE');
    }
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    for await (const chunk of file.stream as AsyncIterable<Buffer | string>) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.byteLength;
      if (totalBytes > maxBytes) throw new AppError('Analysis JSON exceeds the supported size limit', 413, 'ANALYSIS_TOO_LARGE');
      chunks.push(buffer);
    }

    let analysis: unknown;
    try { analysis = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new AppError('Stored analysis artifact is not valid JSON', 502, 'INVALID_STORED_ANALYSIS'); }

    return send(res, {
      run: {
        runId: run.runId,
        schemaVersion: run.schemaVersion,
        reviewStatus: run.reviewStatus,
        provenance: run.provenance,
        createdAt: run.createdAt,
        completedAt: run.completedAt,
      },
      analysis,
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/repository/:workId/details', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const workId = req.params.workId;
    const client = await createGlobalAdminRepositoryClient(workId);
    const work = await repositoryApiService.getWorkDetails(workId, client);
    const metadataSources = await repositoryApiService.getWorkMetadataSources(workId, client);

    return send(res, {
      workId,
      metadata: work.canonicalMetadata,
      identifiers: work.identifiers,
      classification: work.classification,
      metadataProvenance: work.metadataProvenance,
      metadataEnrichmentAttemptedAt: work.metadataEnrichmentAttemptedAt || null,
      metadataSources: metadataSources.map(({ provider, externalId, sourceUrl, retrievedAt }) => ({
        provider,
        externalId,
        sourceUrl,
        retrievedAt,
      })),
      contentAvailability: work.contentAvailability,
      createdAt: work.createdAt,
      updatedAt: work.updatedAt,
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/repository/:workId/enrich-metadata', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const workId = req.params.workId;
    const client = await createGlobalAdminRepositoryClient(workId);
    const before = await repositoryApiService.getWork(workId, client);
    const after = await repositoryApiService.getWorkDetails(workId, client, { forceEnrichment: true });
    const metadataFields = Object.keys(after.canonicalMetadata) as Array<keyof typeof after.canonicalMetadata>;
    const updatedFields = metadataFields.filter((field) =>
      JSON.stringify(before.canonicalMetadata[field]) !== JSON.stringify(after.canonicalMetadata[field]),
    );

    return send(res, { workId, updatedFields });
  } catch (error) {
    return next(error);
  }
});
export default router;
