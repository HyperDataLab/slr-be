import axios from 'axios';
import { createHash } from 'node:crypto';
import { db } from '../config/firebase.js';
import { deleteFromCloudinary, uploadToCloudinary } from '../config/cloudinary.js';
import { paperArtifactDeliveryUrl } from '../modules/papers/paper-assets.js';
import { projectPapersPrefix, researchWorkFolder, researchWorkProcessingFolder } from '../modules/papers/paper-storage-paths.js';
import type { Paper } from '../modules/papers/papers.types.js';
import { serializePaperMetadata } from '../modules/papers/paper-assets.js';
import { ResearchRepositoryService } from '../modules/research-repository/research-repository.service.js';
import type { ArtifactKind, ArtifactRecord, ResearchWorkRecord } from '../modules/research-repository/repository.types.js';
import { buildRepositoryStorageLocation } from '../modules/research-repository/repository-storage-location.js';

import { papersForProject } from '../modules/papers/paper-collection.js';
const apply = process.argv.includes('--apply');
const deleteLegacyProjectAssets = process.argv.includes('--delete-legacy-project-assets');
const confirmCloudinaryDeletion = process.argv.includes('--confirm-cloudinary-deletion');
const projectIndex = process.argv.indexOf('--project');
const projectFilter = projectIndex >= 0 ? process.argv[projectIndex + 1] : undefined;
if (apply && !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Refusing to migrate repository files without FIRESTORE_EMULATOR_HOST. Production migration is disabled.');
}
if (deleteLegacyProjectAssets && projectFilter) {
  throw new Error('Legacy project asset deletion requires a full scan; do not use --project.');
}
if (apply && deleteLegacyProjectAssets && !confirmCloudinaryDeletion) {
  throw new Error('Cloudinary deletion requires --confirm-cloudinary-deletion in addition to --apply and --delete-legacy-project-assets.');
}

const repository = new ResearchRepositoryService(db);
const now = () => new Date().toISOString();
const sha256 = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');
const report = {
  mode: apply ? 'copy-verify-update-emulator' : 'dry-run-read-only',
  projects: 0,
  papers: 0,
  papersMissingWorkId: 0,
  works: 0,
  unregisteredPointers: 0,
  artifacts: 0,
  copied: 0,
  recoveredMetadata: 0,
  alreadyCanonical: 0,
  legacyProjectAssets: 0,
  deletedLegacyProjectAssets: 0,
  failed: 0,
  skipped: 0,
  details: [] as Array<Record<string, string>>,
};

type PaperRef = { projectId: string; paperId: string; ref: FirebaseFirestore.DocumentReference; paper: Paper };
const papersByWork = new Map<string, PaperRef[]>();
const legacyProjectAssetIds = new Set<string>();
const projects = projectFilter
  ? [await db.collection('projects').doc(projectFilter).get()].filter((snapshot) => snapshot.exists)
  : (await db.collection('projects').get()).docs;
report.projects = projects.length;

for (const project of projects) {
  const snapshots = await papersForProject(project.ref).get();
  for (const paperDoc of snapshots.docs) {
    report.papers++;
    const paper = paperDoc.data() as Paper;
    const pdfPublicId = paper.pdf?.storagePath;
    if (pdfPublicId?.startsWith(projectPapersPrefix(project.id))) legacyProjectAssetIds.add(pdfPublicId);
    const metadataPublicId = paper.metadataFile?.publicId;
    if (metadataPublicId?.startsWith(projectPapersPrefix(project.id))) legacyProjectAssetIds.add(metadataPublicId);
    if (!paper.workId) {
      report.papersMissingWorkId++;
      addDetail({ paper: `${project.id}/${paperDoc.id}`, result: 'missing workId; run repository backfill first' });
      continue;
    }
    const list = papersByWork.get(paper.workId) || [];
    list.push({ projectId: project.id, paperId: paperDoc.id, ref: paperDoc.ref, paper });
    papersByWork.set(paper.workId, list);
  }
}

report.legacyProjectAssets = legacyProjectAssetIds.size;

// Include repository Works that currently have no project membership as well.
const workIdsToMigrate = new Set(papersByWork.keys());
const allWorkDocs = await db.collection('researchWorks').get();
for (const workDoc of allWorkDocs.docs) {
  workIdsToMigrate.add(workDoc.id);
  if (!papersByWork.has(workDoc.id)) papersByWork.set(workDoc.id, []);
}

// Make the current project PDF/Markdown pointers resolvable through the Artifact Registry.
for (const [workId, memberships] of papersByWork) {
  const workSnapshot = await db.collection('researchWorks').doc(workId).get();
  if (!workSnapshot.exists) {
    report.failed++;
    addDetail({ workId, result: 'work document missing' });
    continue;
  }
  const existing = await repository.listArtifacts(workId);
  const byPublicId = new Set(existing.map((artifact) => `${artifact.kind}:${artifact.publicId}`));
  for (const membership of memberships) {
    const candidates: Array<{ publicId: string; kind: ArtifactKind; contentType: string; deliveryType: string; sizeBytes?: number; fileName: string }> = [];
    if (membership.paper.pdf?.storagePath) candidates.push({
      publicId: membership.paper.pdf.storagePath,
      kind: 'SOURCE_PDF',
      contentType: 'application/pdf',
      deliveryType: membership.paper.pdf.deliveryType || 'upload',
      sizeBytes: membership.paper.pdf.sizeBytes,
      fileName: membership.paper.pdf.fileName || 'source.pdf',
    });
    const metadata = membership.paper.metadataFile;
    if (metadata?.publicId) {
      const fullText = membership.paper.pdf?.processingStatus === 'COMPLETED' || Boolean(membership.paper.pdf?.fullText);
      candidates.push({
        publicId: metadata.publicId,
        kind: fullText ? 'FULLTEXT_MARKDOWN' : 'METADATA_SNAPSHOT',
        contentType: 'text/markdown',
        deliveryType: metadata.deliveryType || 'upload',
        sizeBytes: metadata.sizeBytes,
        fileName: metadata.fileName || 'paper.md',
      });
    }
    for (const candidate of candidates) {
      if (existing.some((artifact) => artifact.publicId === candidate.publicId)) continue;
      const key = `${candidate.kind}:${candidate.publicId}`;
      if (byPublicId.has(key)) continue;
      report.unregisteredPointers++;
      if (!apply) continue;
      try {
        const buffer = await downloadArtifact(candidate.publicId, candidate.deliveryType, candidate.fileName);
        const artifactId = await repository.registerArtifact({
          workId,
          kind: candidate.kind,
          publicId: candidate.publicId,
          contentType: candidate.contentType,
          checksum: sha256(buffer),
          sizeBytes: buffer.byteLength,
          deliveryType: candidate.deliveryType,
          processingRunId: candidate.kind === 'FULLTEXT_MARKDOWN' ? `legacy_${sha256(Buffer.from(candidate.publicId, 'utf8')).slice(0, 20)}` : null,
          projectId: membership.projectId,
        });
        byPublicId.add(key);
        addDetail({ workId, artifactId, result: 'registered legacy Paper pointer' });
      } catch (error) {
        report.failed++;
        addDetail({ workId, projectId: membership.projectId, paperId: membership.paperId, publicId: candidate.publicId, result: errorMessage(error) });
      }
    }
  }
}

for (const workId of workIdsToMigrate) {
  const workSnapshot = await db.collection('researchWorks').doc(workId).get();
  if (!workSnapshot.exists) continue;
  report.works++;
  const work = workSnapshot.data() as ResearchWorkRecord;
  const location = buildRepositoryStorageLocation(workId, work.canonicalMetadata, work.classification);
  if (apply && work.storageLocation !== location) {
    try { await db.collection('researchWorks').doc(workId).update({ storageLocation: location, updatedAt: now() }); } catch (error) {
      report.failed++;
      addDetail({ workId, result: `could not set compact repository location: ${errorMessage(error)}` });
      continue;
    }
  }
  const artifacts = await repository.listArtifacts(workId);
  for (const artifact of artifacts) {
    report.artifacts++;
    if (artifact.status !== 'READY' || artifact.storageProvider !== 'CLOUDINARY' || artifact.resourceType !== 'raw') {
      report.skipped++;
      addDetail({ workId, artifactId: artifact.artifactId, result: `unsupported state/type ${artifact.status}/${artifact.resourceType}` });
      continue;
    }
    let effectiveArtifact = artifact;
    let target = targetFor(workId, location, effectiveArtifact);
    if (artifact.publicId === target.publicId && artifact.deliveryType === 'authenticated') {
      report.alreadyCanonical++;
      continue;
    }
    report.copied++;
    if (!apply) {
      addDetail({ workId, artifactId: artifact.artifactId, from: artifact.publicId, to: target.publicId, result: 'would copy and verify' });
      continue;
    }
    let stage = 'download source';
    try {
      let source: Buffer;
      let recovered = false;
      try {
        source = await downloadArtifact(artifact.publicId, artifact.deliveryType, target.fileName);
      } catch (error) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status !== 404) throw error;
        const alternateDeliveryType = artifact.deliveryType === 'authenticated' ? 'upload' : 'authenticated';
        try {
          source = await downloadArtifact(artifact.publicId, alternateDeliveryType, target.fileName);
          effectiveArtifact = { ...artifact, deliveryType: alternateDeliveryType };
        } catch (alternateError) {
          const alternateStatus = (alternateError as { response?: { status?: number } })?.response?.status;
          if (alternateStatus !== 404 || artifact.kind !== 'METADATA_SNAPSHOT') throw alternateError;
        const metadata = work.canonicalMetadata;
        source = Buffer.from(serializePaperMetadata({
          title: metadata.title,
          normalizedTitle: metadata.normalizedTitle,
          abstract: metadata.abstract || '',
          authors: metadata.authors || [],
          doi: metadata.doi,
          normalizedDoi: metadata.normalizedDoi,
          year: metadata.publicationYear,
          journal: metadata.journal || metadata.venue || '',
          source: 'CANONICAL_REPOSITORY_MIGRATION',
        }), 'utf8');
        const recoveredId = `artifact_${sha256(Buffer.from(`${artifact.artifactId}:canonical-metadata-recovery`)).slice(0, 40)}`;
        effectiveArtifact = {
          ...artifact,
          artifactId: recoveredId,
          version: artifact.version + 1,
          checksum: null,
          publicId: `migration-source:${artifact.publicId}`,
          sourceArtifactId: artifact.artifactId,
          processingRunId: 'migration_metadata_recovery',
        };
        target = targetFor(workId, location, effectiveArtifact);
        recovered = true;
        }
      }
      const checksum = sha256(source);
      if (!recovered && artifact.checksum && artifact.checksum !== checksum) throw new Error('source SHA-256 does not match Artifact Registry');

      stage = 'check destination';
      const destination = await readTargetIfExists(target.publicId, target.fileName);
      if (destination && sha256(destination) !== checksum) throw new Error('target public_id exists with different content; refusing overwrite');
      if (!destination) {
        stage = 'upload destination';
        const uploaded = await uploadToCloudinary(source, {
          folder: target.folder,
          public_id: target.fileName,
          resource_type: 'raw',
          type: 'authenticated',
          overwrite: false,
          unique_filename: false,
          use_filename: false,
        });
        if (uploaded.public_id !== target.publicId) throw new Error(`Cloudinary returned unexpected public_id ${uploaded.public_id}`);
      }
      stage = 'verify destination';
      const verified = await downloadArtifact(target.publicId, 'authenticated', target.fileName);
      if (sha256(verified) !== checksum) throw new Error('destination SHA-256 verification failed');
      stage = 'update Firestore pointers';
      if (recovered) {
        await repository.registerArtifact({
          workId, artifactId: effectiveArtifact.artifactId, kind: artifact.kind, publicId: target.publicId,
          contentType: artifact.contentType, checksum, sizeBytes: source.byteLength, status: 'READY',
          sourceArtifactId: artifact.artifactId, processingRunId: 'migration_metadata_recovery',
          deliveryType: 'authenticated', resourceType: 'raw',
        });
      }
      await commitPointers(workId, effectiveArtifact, target.publicId, target.fileName, checksum, source.byteLength, papersByWork.get(workId) || []);
      if (recovered) {
        await db.collection('researchWorks').doc(workId).collection('artifacts').doc(artifact.artifactId).update({
          status: 'FAILED', failureReason: 'Source asset returned 404; replaced with a snapshot rendered from canonical Work metadata', updatedAt: now(),
        });
        report.recoveredMetadata++;
      }
      addDetail({ workId, artifactId: effectiveArtifact.artifactId, result: recovered ? 'recreated missing metadata snapshot from canonical Work metadata; uploaded, verified, and updated pointers' : destination ? 'verified existing destination and updated pointers' : 'copied, verified, and updated pointers' });
    } catch (error) {
      report.failed++;
      addDetail({ workId, artifactId: artifact.artifactId, source: artifact.publicId, target: target.publicId, result: `${stage}: ${errorMessage(error)}` });
    }
  }
}

if (deleteLegacyProjectAssets) {
  for (const publicId of legacyProjectAssetIds) {
    if (!apply) {
      addDetail({ publicId, result: 'would delete only after copy verification, pointer commit, and global reference scan' });
      continue;
    }
    try {
      const artifactRefs = await db.collectionGroup('artifacts').where('publicId', '==', publicId).get();
      let referenced = !artifactRefs.empty;
      if (!referenced) {
        const allProjects = await db.collection('projects').get();
        for (const project of allProjects.docs) {
          const papers = await papersForProject(project.ref).get();
          if (papers.docs.some((paperDoc) => {
            const paper = paperDoc.data() as Paper;
            return paper.pdf?.storagePath === publicId || paper.metadataFile?.publicId === publicId
              || paper.pdf?.url?.includes(publicId) || paper.metadataFile?.url?.includes(publicId);
          })) {
            referenced = true;
            break;
          }
        }
      }
      if (!referenced) {
        const analysisRuns = await db.collectionGroup('analysisRuns').get();
        referenced = analysisRuns.docs.some((runDoc) => {
          const artifacts = (runDoc.data() as { artifacts?: Record<string, { publicId?: string }> }).artifacts || {};
          return Object.values(artifacts).some((artifact) => artifact?.publicId === publicId);
        });
      }
      if (referenced) {
        report.skipped++;
        addDetail({ publicId, result: 'kept because a Firestore artifact or project pointer still references the legacy asset' });
        continue;
      }
      await deleteFromCloudinary(publicId, { resource_type: 'raw' });
      report.deletedLegacyProjectAssets++;
      addDetail({ publicId, result: 'deleted after canonical copy verification and pointer/reference checks' });
    } catch (error) {
      report.failed++;
      addDetail({ publicId, result: `legacy source cleanup: ${errorMessage(error)}` });
    }
  }
}

console.log(JSON.stringify(report, null, 2));
if (report.failed > 0 || report.papersMissingWorkId > 0) process.exitCode = 1;

function addDetail(detail: Record<string, string>) {
  if (report.details.length < 100) report.details.push(detail);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function extensionFor(artifact: ArtifactRecord): string {
  const existing = artifact.publicId.split('/').pop()?.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase();
  if (existing) return existing;
  const mime = artifact.contentType.toLowerCase();
  if (mime.includes('pdf')) return 'pdf';
  if (mime.includes('markdown')) return 'md';
  if (mime.includes('json')) return 'json';
  if (mime.includes('tei+xml') || mime.includes('xml')) return 'xml';
  return 'bin';
}

function targetFor(workId: string, location: string, artifact: ArtifactRecord): { folder: string; fileName: string; publicId: string } {
  const extension = extensionFor(artifact);
  let folder: string;
  if (artifact.kind === 'SOURCE_PDF') folder = researchWorkFolder(workId, 'originals', location);
  else if (artifact.kind === 'METADATA_SNAPSHOT') folder = researchWorkFolder(workId, 'metadata', location);
  else if (['STRUCTURED_SECTIONS', 'REFERENCES', 'TABLES', 'FIGURES'].includes(artifact.kind)) folder = researchWorkFolder(workId, 'structured', location);
  else {
    const runId = artifact.processingRunId || `migration_${artifact.artifactId}`;
    folder = `${researchWorkProcessingFolder(workId, runId, location)}/artifacts`;
  }
  const compactArtifactId = createHash('sha256').update(artifact.artifactId).digest('hex').slice(0, 16);
  let fileName = `a-${compactArtifactId}.${extension}`;
  let publicId = `${folder}/${fileName}`;
  // If an earlier public asset already occupies the canonical key, use a deterministic private copy name.
  if (artifact.publicId === publicId && artifact.deliveryType !== 'authenticated') {
    fileName = `${artifact.artifactId}__private.${extension}`;
    publicId = `${folder}/${fileName}`;
  }
  return { folder, fileName, publicId };
}

async function downloadArtifact(publicId: string, deliveryType: string, fileName: string): Promise<Buffer> {
  const response = await axios.get<ArrayBuffer>(paperArtifactDeliveryUrl({ publicId, deliveryType, fileName }), {
    responseType: 'arraybuffer', timeout: 60000, maxContentLength: 150 * 1024 * 1024,
  });
  return Buffer.from(response.data);
}

async function readTargetIfExists(publicId: string, fileName: string): Promise<Buffer | null> {
  try { return await downloadArtifact(publicId, 'authenticated', fileName); }
  catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    if (status === 404) return null;
    throw error;
  }
}

async function commitPointers(
  workId: string,
  artifact: ArtifactRecord,
  publicId: string,
  fileName: string,
  checksum: string,
  sizeBytes: number,
  memberships: PaperRef[],
): Promise<void> {
  const batch = db.batch();
  let writes = 1;
  const artifactRef = db.collection('researchWorks').doc(workId).collection('artifacts').doc(artifact.artifactId);
  batch.update(artifactRef, { publicId, deliveryType: 'authenticated', checksum, sizeBytes, resourceType: 'raw', updatedAt: now() });
  for (const membership of memberships) {
    const paper = membership.paper;
    const updates: Record<string, unknown> = {};
    if (artifact.kind === 'SOURCE_PDF' && (paper.pdf?.artifactId === artifact.artifactId || paper.pdf?.storagePath === artifact.publicId)) {
      const url = paperArtifactDeliveryUrl({ publicId, deliveryType: 'authenticated', fileName: paper.pdf.fileName || fileName });
      updates.pdf = { ...paper.pdf, artifactId: artifact.artifactId, storagePath: publicId, deliveryType: 'authenticated', url, checksum, sizeBytes };
      updates.pdfUrl = url;
    }
    if (['METADATA_SNAPSHOT', 'FULLTEXT_MARKDOWN'].includes(artifact.kind)
      && (paper.metadataFile?.artifactId === artifact.artifactId || paper.metadataFile?.publicId === artifact.publicId)) {
      const metadataFileName = paper.metadataFile.fileName || fileName;
      updates.metadataFile = {
        ...paper.metadataFile,
        artifactId: artifact.artifactId,
        publicId,
        deliveryType: 'authenticated',
        url: paperArtifactDeliveryUrl({ publicId, deliveryType: 'authenticated', fileName: metadataFileName }),
        checksum,
        sizeBytes,
      };
    }
    if (Object.keys(updates).length) {
      batch.update(membership.ref, { ...updates, updatedAt: now() });
      writes++;
    }

    const runs = await membership.ref.collection('analysisRuns').get();
    for (const runDoc of runs.docs) {
      const run = runDoc.data() as { artifacts?: Record<string, Record<string, unknown>> };
      const artifacts = run.artifacts || {};
      let changed = false;
      const next = { ...artifacts };
      for (const [key, value] of Object.entries(artifacts)) {
        if (value.artifactId !== artifact.artifactId && value.publicId !== artifact.publicId) continue;
        next[key] = { ...value, publicId, deliveryType: 'authenticated', checksum, byteSize: sizeBytes };
        changed = true;
      }
      if (changed) { batch.update(runDoc.ref, { artifacts: next, updatedAt: now() }); writes++; }
    }
  }
  if (artifact.kind === 'SOURCE_PDF') {
    const jobs = await db.collection('pdfProcessingJobs').where('pdfPublicId', '==', artifact.publicId).get();
    for (const job of jobs.docs) { batch.update(job.ref, { pdfPublicId: publicId, updatedAt: now() }); writes++; }
  }
  if (writes > 500) throw new Error('A single artifact has more than 499 dependent Firestore pointers; refusing non-atomic update');
  await batch.commit();
}

