import axios from 'axios';
import { FieldValue } from 'firebase-admin/firestore';
import { db, storage } from '../config/firebase.js';
import {
  paperAssetBaseName, paperBibliography, removePaperAsset,
  uploadPaperMetadata, uploadPaperPair,
} from '../modules/papers/paper-assets.js';
import type { Paper } from '../modules/papers/papers.types.js';
import { enqueuePdfProcessing } from '../modules/pdf-processing/pdf-processing.service.js';

/** Migrates legacy Firestore bibliography and PDF files to Cloudinary assets. */
async function readLegacyPdf(paper: Paper): Promise<Buffer> {
  const url = paper.pdfUrl || paper.pdf?.url;
  if (url) {
    const host = new URL(url).hostname;
    if (host === 'res.cloudinary.com') {
      const response = await axios.get<ArrayBuffer>(url, {
        responseType: 'arraybuffer',
        timeout: 30000,
        maxContentLength: 50 * 1024 * 1024,
      });
      return Buffer.from(response.data);
    }
  }
  if (!paper.pdf?.storagePath) throw new Error('Legacy PDF has no readable storage path');
  const [buffer] = await storage.bucket().file(paper.pdf.storagePath).download();
  return buffer;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const backfillFullText = process.argv.includes('--backfill-fulltext');
  let inspected = 0;
  let migrated = 0;
  let failed = 0;
  const projects = await db.collection('projects').get();

  for (const project of projects.docs) {
    const papers = await project.ref.collection('papers').get();
    for (const doc of papers.docs) {
      const paper = doc.data() as Paper;
      if (paper.metadataFile) {
        if (!backfillFullText || !paper.pdf?.storagePath?.startsWith(`slr-system/projects/${project.id}/papers/`)
          || paper.pdf.fullText?.status === 'COMPLETED'
          || paper.pdf.processingStatus === 'PROCESSING') continue;
        inspected++;
        if (!apply) continue;
        try {
          await enqueuePdfProcessing(project.id, doc.id, paper.pdf.storagePath);
          migrated++;
          console.log(`Queued full-text extraction for ${project.id}/${doc.id}`);
        } catch (error) {
          failed++;
          console.error(`Failed to queue ${project.id}/${doc.id}:`, error);
        }
        continue;
      }
      inspected++;
      if (!paper.title) {
        console.error(`Skipped ${project.id}/${doc.id}: missing title`);
        failed++;
        continue;
      }
      if (!apply) continue;

      let markdown: Awaited<ReturnType<typeof uploadPaperMetadata>> | undefined;
      let pdf: Awaited<ReturnType<typeof uploadPaperPair>>['pdf'] | undefined;
      let pdfSize = 0;
      let persisted = false;
      try {
        const originalName = paper.pdfFileName || paper.pdf?.fileName || paper.title;
        const baseName = paperAssetBaseName(project.id, originalName);
        const bibliography = paperBibliography(paper);
        const hasPdf = Boolean(paper.pdfUrl || paper.pdf?.storagePath);
        if (hasPdf) {
          const buffer = await readLegacyPdf(paper);
          pdfSize = buffer.length;
          ({ pdf, markdown } = await uploadPaperPair(project.id, baseName, buffer, bibliography));
        } else {
          markdown = await uploadPaperMetadata(project.id, baseName, bibliography);
        }
        await doc.ref.update({
          metadataFile: markdown,
          ...(pdf ? {
            pdfUrl: pdf.url,
            pdfFileName: originalName,
            pdf: {
              storagePath: pdf.publicId,
              url: pdf.url,
              fileName: originalName,
              sizeBytes: pdfSize,
              uploadedAt: new Date().toISOString(),
              processingStatus: 'PENDING',
              grobidExtracted: paper.pdf?.grobidExtracted || false,
            },
          } : {}),
          title: FieldValue.delete(),
          normalizedTitle: FieldValue.delete(),
          abstract: FieldValue.delete(),
          authors: FieldValue.delete(),
          doi: FieldValue.delete(),
          normalizedDoi: FieldValue.delete(),
          year: FieldValue.delete(),
          journal: FieldValue.delete(),
          source: FieldValue.delete(),
          updatedAt: new Date().toISOString(),
        });
        persisted = true;
        if (pdf) await enqueuePdfProcessing(project.id, doc.id, pdf.publicId);
        migrated++;
        console.log(`Migrated ${project.id}/${doc.id}`);
      } catch (error) {
        failed++;
        if (!persisted) await Promise.all([removePaperAsset(markdown), removePaperAsset(pdf)]);
        console.error(`Failed ${project.id}/${doc.id}:`, error);
      }
    }
  }
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', backfillFullText, inspected, migrated, failed }));
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
