import axios from 'axios';
import { createHash } from 'node:crypto';
import { db } from '../config/firebase.js';
import { hydratePaper, paperArtifactDeliveryUrl } from '../modules/papers/paper-assets.js';
import type { Paper } from '../modules/papers/papers.types.js';
import { identifierKey, normalizeDoi, ResearchRepositoryService } from '../modules/research-repository/research-repository.service.js';

import { papersForProject } from '../modules/papers/paper-collection.js';
const apply = process.argv.includes('--apply');
const verify = process.argv.includes('--verify');
const projectIndex = process.argv.indexOf('--project');
const projectFilter = projectIndex >= 0 ? process.argv[projectIndex + 1] : undefined;
if (apply && !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Refusing to apply migration without FIRESTORE_EMULATOR_HOST. Production migration is intentionally disabled.');
}

const repository = new ResearchRepositoryService(db);
const report = { mode: apply ? 'apply-emulator' : verify ? 'verify-read-only' : 'dry-run', scanned: 0, migrated: 0, skipped: 0, conflicts: 0, failures: 0, pointerChecks: 0, pointerMismatches: 0, checksumMatches: 0, checksumMismatches: 0, checksumSkipped: 0, details: [] as Array<Record<string, string>> };
const projects = projectFilter
  ? [await db.collection('projects').doc(projectFilter).get()].filter((doc) => doc.exists)
  : (await db.collection('projects').get()).docs;

for (const project of projects) {
  const papers = await papersForProject(project.ref).get();
  for (const paperDoc of papers.docs) {
    report.scanned++;
    const raw = paperDoc.data() as Paper;
    if (verify) {
      if (!raw.workId) {
        report.skipped++;
        report.details.push({ paper: `${project.id}/${paperDoc.id}`, result: 'missing workId' });
        continue;
      }
      try {
        const [workSnapshot, artifacts] = await Promise.all([
          db.collection('researchWorks').doc(raw.workId).get(), repository.listArtifacts(raw.workId),
        ]);
        const work = workSnapshot.data();
        if (raw.pdf?.storagePath) {
          report.pointerChecks++;
          const currentPdfId = String(work?.currentArtifactIds?.sourcePdf || '');
          const currentPdf = artifacts.find((artifact) => artifact.artifactId === currentPdfId);
          if (!currentPdf || currentPdf.publicId !== raw.pdf.storagePath) {
            report.pointerMismatches++;
            report.details.push({ paper: `${project.id}/${paperDoc.id}`, result: 'current PDF artifact pointer mismatch' });
          }
        }
        for (const artifact of artifacts.filter((item) => item.status === 'READY')) {
          if (!artifact.checksum) { report.checksumSkipped++; continue; }
          const response = await axios.get<ArrayBuffer>(paperArtifactDeliveryUrl({ publicId: artifact.publicId, deliveryType: artifact.deliveryType, fileName: artifact.publicId.split('/').pop() || 'artifact.bin' }), {
            responseType: 'arraybuffer', timeout: 30000, maxContentLength: 100 * 1024 * 1024,
          });
          const actual = createHash('sha256').update(Buffer.from(response.data)).digest('hex');
          if (actual === artifact.checksum) report.checksumMatches++;
          else {
            report.checksumMismatches++;
            report.details.push({ paper: `${project.id}/${paperDoc.id}`, artifactId: artifact.artifactId, result: 'SHA-256 mismatch' });
          }
        }
      } catch (error) {
        report.failures++;
        report.details.push({ paper: `${project.id}/${paperDoc.id}`, result: error instanceof Error ? error.message : String(error) });
      }
      continue;
    }
    if (raw.workId) { report.skipped++; continue; }
    try {
      const paper = await hydratePaper(raw);
      const doi = normalizeDoi(paper.doi || paper.normalizedDoi);
      if (doi) {
        const mapping = await db.collection('researchIdentifiers').doc(identifierKey('doi', doi)).get();
        if (mapping.exists && !mapping.data()?.workId) {
          report.conflicts++;
          report.details.push({ paper: `${project.id}/${paperDoc.id}`, result: 'identifier mapping has no workId' });
          continue;
        }
      }
      if (!apply) {
        report.migrated++;
        report.details.push({ paper: `${project.id}/${paperDoc.id}`, result: doi ? 'would resolve by DOI' : 'would create internal Work; title is candidate only' });
        continue;
      }
      const resolved = await repository.resolveOrCreateWork({
        metadata: { title: paper.title, normalizedTitle: paper.normalizedTitle, abstract: paper.abstract, authors: paper.authors, doi, normalizedDoi: doi, publicationYear: paper.year, venue: paper.journal },
        identifier: { doi },
        source: { provider: paper.source || 'LEGACY', externalId: paper.sourceId, originalMetadata: paper },
        projectId: project.id,
        internalIdentity: `${project.id}:${paperDoc.id}`,
      });
      if (paper.pdf?.storagePath) await repository.registerArtifact({ workId: resolved.workId, kind: 'SOURCE_PDF', publicId: paper.pdf.storagePath, contentType: 'application/pdf', sizeBytes: paper.pdf.sizeBytes || null, projectId: project.id });
      if (paper.metadataFile?.publicId) await repository.registerArtifact({ workId: resolved.workId, kind: 'METADATA_SNAPSHOT', publicId: paper.metadataFile.publicId, contentType: 'text/markdown', projectId: project.id });
      await repository.linkProjectPaper(project.id, paperDoc.id, resolved.workId, paper.sourceId, paper.importBatchId);
      report.migrated++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if ((error as { code?: string }).code === 'IDENTIFIER_CONFLICT') report.conflicts++;
      else report.failures++;
      report.details.push({ paper: `${project.id}/${paperDoc.id}`, result: message });
    }
  }
}

console.log(JSON.stringify(report, null, 2));
