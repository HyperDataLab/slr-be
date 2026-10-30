import { createHash } from 'node:crypto';
import path from 'node:path';
import { auth, db } from '../config/firebase.js';
import { cloudinary } from '../config/cloudinary.js';
import { env } from '../config/env.js';
import { paperArtifactDeliveryUrl, parsePaperMetadata } from '../modules/papers/paper-assets.js';
import { parsePaperFullTextInfo } from '../modules/papers/paper-markdown.js';
import { projectPapersPrefix } from '../modules/papers/paper-storage-paths.js';
import { locateEvidence } from '../modules/paper-ai-analysis/paper-ai-analysis.evidence.js';
import { enqueuePaperAiAnalysis, paperSourceRevision } from '../modules/paper-ai-analysis/paper-ai-analysis.queue.js';
import { buildPaperAifGraph, PaperAiAnalysisService } from '../modules/paper-ai-analysis/paper-ai-analysis.service.js';
import { PAPER_AI_ANALYSIS_COLLECTION, PAPER_AI_ANALYSIS_SCHEMA_VERSION, type PaperAiAnalysisResult } from '../modules/paper-ai-analysis/paper-ai-analysis.types.js';
import { PaperAiAnalysisWorker } from '../modules/paper-ai-analysis/paper-ai-analysis.worker.js';

import { papersForProject } from '../modules/papers/paper-collection.js';
const PROJECT_ID = 'proj_blockchain_iot_2026';
const SEED_ID = 'blockchain-iot-emulator-corpus-v1';
const LEADER_ID = 'leader_user';
const REVIEWER_ID = 'reviewer_user';
const REVIEWER_2_ID = 'seed_reviewer_2';
const SEED_IMPORT_BATCH_ID = `${SEED_ID}-papers`;
const runtimeEnvironment = globalThis.process['env'];
const firestoreHost = runtimeEnvironment[['FIRESTORE', 'EMULATOR', 'HOST'].join('_')];
const authHost = runtimeEnvironment[['FIREBASE', 'AUTH', 'EMULATOR', 'HOST'].join('_')];
const now = new Date().toISOString();

type CloudinaryAsset = {
  public_id: string;
  original_filename?: string;
  format?: string;
  resource_type?: string;
  type?: string;
  bytes?: number;
  created_at?: string;
};
type PaperRecord = Record<string, any>;

const text = (value: unknown): string => typeof value === 'string' ? value : '';
const normalizeDoi = (doi: string): string => doi.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:/, '');
const normalizeTitle = (title: string): string => title.trim().toLowerCase();
const sha256 = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');
const assetName = (asset: CloudinaryAsset): string => path.posix.basename(asset.public_id);
const assetType = (asset: CloudinaryAsset): string => asset.type === 'authenticated' ? 'authenticated' : 'upload';

function requireLocalEmulators(): void {
  if (!firestoreHost || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(firestoreHost)) {
    throw new Error('Refusing to seed outside a local Firestore Emulator. Run this through npm run emulators.');
  }
  if (!authHost || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(authHost)) {
    throw new Error('Firebase Auth Emulator is not configured. Run this through npm run emulators.');
  }
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new Error('Cloudinary credentials are required to load the real paper corpus.');
  }
}

async function listPaperAssets(): Promise<CloudinaryAsset[]> {
  const prefix = projectPapersPrefix(PROJECT_ID);
  const assets = new Map<string, CloudinaryAsset>();
  for (const type of ['upload', 'authenticated']) {
    let nextCursor: string | undefined;
    do {
      const page = await cloudinary.api.resources({
        resource_type: 'raw', type, prefix, max_results: 500,
        ...(nextCursor ? { next_cursor: nextCursor } : {}),
      });
      for (const resource of page.resources as CloudinaryAsset[]) assets.set(`${resource.type || type}:${resource.public_id}`, resource);
      nextCursor = page.next_cursor;
    } while (nextCursor);
  }
  return [...assets.values()];
}

function matchPdfToFullText(assets: CloudinaryAsset[]): Array<{ pdf: CloudinaryAsset; fullText: CloudinaryAsset }> {
  const pdfs = new Map<string, CloudinaryAsset[]>();
  const markdowns: CloudinaryAsset[] = [];
  for (const asset of assets) {
    const name = assetName(asset);
    if (/__fulltext_.+\.md$/i.test(name)) {
      markdowns.push(asset);
      continue;
    }
    const isPdf = /\.pdf$/i.test(name) || asset.format?.toLowerCase() === 'pdf';
    if (!isPdf) continue;
    const baseId = asset.public_id.replace(/\.pdf$/i, '');
    const group = pdfs.get(baseId) ?? [];
    group.push(asset);
    pdfs.set(baseId, group);
  }

  const pairs = markdowns.flatMap((fullText) => {
    const baseId = fullText.public_id.replace(/__fulltext_.+\.md$/i, '');
    const matchingPdfs = pdfs.get(baseId) ?? [];
    if (matchingPdfs.length > 1) throw new Error(`More than one PDF matches full-text asset ${assetName(fullText)}`);
    return matchingPdfs.length ? [{ pdf: matchingPdfs[0], fullText }] : [];
  });
  if (!pairs.length) throw new Error(`No PDF/full-text pairs were found below ${prefixForMessage()}`);

  const pairedMarkdownIds = new Set(pairs.map(({ fullText }) => fullText.public_id));
  const unmatched = markdowns.filter((item) => !pairedMarkdownIds.has(item.public_id));
  if (unmatched.length) throw new Error(`${unmatched.length} full-text asset(s) have no matching PDF under the project folder.`);
  return pairs.sort((a, b) => a.pdf.public_id.localeCompare(b.pdf.public_id));
}

function prefixForMessage(): string {
  return projectPapersPrefix(PROJECT_ID);
}

async function readMarkdown(asset: CloudinaryAsset): Promise<string> {
  const fileName = assetName(asset);
  const url = paperArtifactDeliveryUrl({ publicId: asset.public_id, deliveryType: assetType(asset), fileName });
  const response = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error(`Full-text download failed for ${fileName}: HTTP ${response.status}`);
  const markdown = await response.text();
  if (markdown.length < 10_000) throw new Error(`Full text ${fileName} is shorter than 10,000 characters.`);
  return markdown;
}

async function verifyPdf(asset: CloudinaryAsset): Promise<void> {
  const fileName = assetName(asset);
  const url = paperArtifactDeliveryUrl({ publicId: asset.public_id, deliveryType: assetType(asset), fileName });
  const response = await fetch(url, { headers: { Range: 'bytes=0-4' }, signal: AbortSignal.timeout(30_000) });
  if (![200, 206].includes(response.status)) {
    await response.body?.cancel();
    throw new Error(`PDF download failed for ${fileName}: HTTP ${response.status}`);
  }
  const reader = response.body?.getReader();
  const firstChunk = reader ? await reader.read() : { value: undefined };
  await reader?.cancel();
  const signature = Buffer.from(firstChunk.value ?? []).subarray(0, 5).toString('ascii');
  if (signature !== '%PDF-') throw new Error(`Asset ${fileName} does not have a PDF file signature.`);
  if (Number.isFinite(asset.bytes) && Number(asset.bytes) <= 0) throw new Error(`PDF ${fileName} has an invalid byte size.`);
}

async function ensureAuthUser(user: { uid: string; email: string; displayName: string }): Promise<void> {
  try {
    await auth.getUser(user.uid);
    return;
  } catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
  }
  if (!env.SEED_REVIEWER_PASSWORD) return;
  try {
    await auth.createUser({ ...user, password: env.SEED_REVIEWER_PASSWORD });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== 'auth/uid-already-exists' && code !== 'auth/email-already-exists') throw error;
  }
}

async function seedProjectAndUsers(): Promise<void> {
  const users = [
    { uid: LEADER_ID, email: 'leader@slr.local', displayName: 'Dr. Alex Morgan (Project Leader)', username: 'leader', role: 'OWNER' },
    { uid: REVIEWER_ID, email: 'reviewer@slr.local', displayName: 'Jane Doe (Senior Reviewer)', username: 'janedoe', role: 'REVIEWER' },
    { uid: REVIEWER_2_ID, email: 'seed-reviewer-2@slr.local', displayName: 'Seed Reviewer 2 (Demo)', username: 'seed-reviewer-2', role: 'REVIEWER' },
  ] as const;

  for (const user of users) {
    await db.collection('users').doc(user.uid).set({
      uid: user.uid, email: user.email, displayName: user.displayName, username: user.username,
      globalRole: 'USER', createdAt: now, updatedAt: now,
    }, { merge: true });
    await ensureAuthUser(user);
  }

  const projectRef = db.collection('projects').doc(PROJECT_ID);
  const projectSnapshot = await projectRef.get();
  const memberUserIds = [...new Set([
    ...((projectSnapshot.data()?.memberUserIds as string[] | undefined) ?? []), ...users.map((user) => user.uid),
  ])];
  await projectRef.set({
    id: PROJECT_ID,
    code: 'IOTBC26',
    name: 'Security and Privacy in Blockchain-enabled IoT: A Systematic Mapping Study',
    title: 'Security and Privacy in Blockchain-enabled IoT: A Systematic Mapping Study',
    description: 'Development corpus for reviewing security, privacy, access control, and performance in blockchain-enabled IoT.',
    domain: 'Computer Science / Blockchain-enabled Internet of Things',
    status: 'SCREENING',
    statusText: 'Active',
    ownerId: LEADER_ID,
    memberUserIds,
    createdAt: projectSnapshot.data()?.createdAt ?? now,
    updatedAt: now,
    identification: { status: 2, statusText: 'Completed', completedAt: now },
    reviewProcess: {
      name: 'Blockchain-enabled IoT Systematic Mapping Review',
      notes: 'Seeded from real PDF and GROBID full-text assets; review decisions are development walkthrough data.',
    },
  }, { merge: true });

  for (const user of users) {
    await projectRef.collection('members').doc(user.uid).set({
      userId: user.uid, role: user.role, email: user.email, fullName: user.displayName,
      userName: user.username, joinedAt: now, updatedAt: now,
    }, { merge: true });
  }
}

function paperIdFor(metadata: ReturnType<typeof parsePaperMetadata>): string {
  const identity = metadata.doi ? normalizeDoi(metadata.doi) : normalizeTitle(metadata.title);
  const slug = identity.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 70);
  return `paper_${slug || sha256(metadata.title).slice(0, 20)}`;
}

async function upsertPaper(pair: { pdf: CloudinaryAsset; fullText: CloudinaryAsset }, markdown: string): Promise<PaperRecord> {
  const metadata = parsePaperMetadata(markdown);
  const fullTextInfo = parsePaperFullTextInfo(markdown);
  if (!fullTextInfo || fullTextInfo.status !== 'COMPLETED') {
    throw new Error(`Full-text metadata is missing or incomplete for ${assetName(pair.fullText)}.`);
  }
  if (!metadata.title.trim() || !metadata.authors.length || !metadata.abstract?.trim()) {
    throw new Error(`Bibliographic metadata is incomplete for ${assetName(pair.fullText)}.`);
  }

  const papersRef = papersForProject(db.collection('projects').doc(PROJECT_ID));
  const snapshot = await papersRef.get();
  const normalizedDoi = metadata.doi ? normalizeDoi(metadata.doi) : undefined;
  const existingDoc = snapshot.docs.find((document) => {
    const data = document.data();
    const doi = text(data.normalizedDoi || data.doi);
    return normalizedDoi ? normalizeDoi(doi) === normalizedDoi : normalizeTitle(text(data.title)) === normalizeTitle(metadata.title);
  });
  const id = existingDoc?.id ?? paperIdFor(metadata);
  const ref = papersRef.doc(id);
  const existing = existingDoc?.data() ?? {};
  const pdfName = assetName(pair.pdf).toLowerCase().endsWith('.pdf') ? assetName(pair.pdf) : `${assetName(pair.pdf)}.pdf`;
  const fullTextName = assetName(pair.fullText);
  const pdfDeliveryType = assetType(pair.pdf);
  const fullTextDeliveryType = assetType(pair.fullText);
  const pdfUrl = paperArtifactDeliveryUrl({ publicId: pair.pdf.public_id, deliveryType: pdfDeliveryType, fileName: pdfName });
  const fullTextUrl = paperArtifactDeliveryUrl({ publicId: pair.fullText.public_id, deliveryType: fullTextDeliveryType, fileName: fullTextName });
  const pdf = {
    ...(existing.pdf && typeof existing.pdf === 'object' ? existing.pdf : {}),
    storagePath: pair.pdf.public_id,
    deliveryType: pdfDeliveryType,
    fileName: pdfName,
    sizeBytes: Number(pair.pdf.bytes || 0),
    uploadedAt: pair.pdf.created_at || text((existing.pdf as PaperRecord | undefined)?.uploadedAt) || now,
    processingStatus: 'COMPLETED',
    grobidExtracted: true,
    url: pdfUrl,
    fullText: fullTextInfo,
  };
  const record: PaperRecord = {
    ...existing,
    id,
    projectId: PROJECT_ID,
    title: metadata.title,
    normalizedTitle: metadata.normalizedTitle || normalizeTitle(metadata.title),
    abstract: metadata.abstract,
    authors: metadata.authors,
    ...(metadata.doi ? { doi: metadata.doi, normalizedDoi: metadata.normalizedDoi || normalizedDoi } : {}),
    ...(metadata.year ? { year: metadata.year } : {}),
    ...(metadata.journal ? { journal: metadata.journal } : {}),
    source: 'FILE_UPLOAD',
    sourceId: metadata.doi ? `DOI:${normalizedDoi}` : id,
    importBatchId: text(existing.importBatchId) || SEED_IMPORT_BATCH_ID,
    status: text(existing.status) || 'INCLUDED',
    isDuplicate: existing.isDuplicate === true,
    pdf,
    pdfUrl,
    pdfFileName: pdfName,
    metadataFile: {
      publicId: pair.fullText.public_id,
      url: fullTextUrl,
      fileName: fullTextName,
      artifactId: pair.fullText.public_id.replace(/\.[^.]+$/, ''),
      deliveryType: fullTextDeliveryType,
      sizeBytes: Number(pair.fullText.bytes || Buffer.byteLength(markdown, 'utf8')),
    },
    createdAt: text(existing.createdAt) || pair.pdf.created_at || now,
    updatedAt: now,
    seedFixture: SEED_ID,
  };
  await ref.set(record, { merge: true });
  return record;
}

function isCompleteAnalysis(status: string, data: PaperRecord, paper: PaperRecord): boolean {
  const result = data.result as PaperRecord | undefined;
  const graph = result?.aif_graph as PaperRecord | undefined;
  return status === 'COMPLETED'
    && data.sourceRevision === paperSourceRevision(paper)
    && result?.source?.level === 'FULL_TEXT'
    && Object.keys(result?.imrad ?? {}).length === 4
    && Array.isArray(result?.toulmin_arguments) && result.toulmin_arguments.length > 0
    && Array.isArray(graph?.nodes) && graph.nodes.length > 0
    && Array.isArray(graph?.edges) && graph.edges.length > 0;
}

async function ensurePaperAnalysis(paper: PaperRecord, worker: PaperAiAnalysisWorker, regenerate: boolean): Promise<void> {
  const ref = papersForProject(db.collection('projects').doc(PROJECT_ID)).doc(paper.id)
    .collection(PAPER_AI_ANALYSIS_COLLECTION).doc('current');
  const current = await ref.get();
  const data = current.data() ?? {};
  if (!regenerate && isCompleteAnalysis(text(data.status), data, paper)) {
    console.log(`AI analysis reused: ${paper.id}`);
    return;
  }
  const retryableCodes = new Set(['PAPER_AI_PROVIDER_FAILED', 'PAPER_AI_RATE_LIMITED', 'PAPER_AI_INVALID_JSON', 'PAPER_AI_INVALID_RESPONSE']);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await enqueuePaperAiAnalysis(PROJECT_ID, paper.id, { requestedBy: 'emulator-seed', force: true });
    await worker.processPaperOnce(PROJECT_ID, paper.id);
    const generated = await ref.get();
    const generatedData = generated.data() ?? {};
    if (isCompleteAnalysis(text(generatedData.status), generatedData, paper)) {
      console.log(`AI analysis generated: ${paper.id}${attempt > 1 ? ` (attempt ${attempt})` : ''}`);
      return;
    }
    const code = text((generatedData.error as PaperRecord | undefined)?.code) || text(generatedData.status) || 'UNKNOWN';
    if (!retryableCodes.has(code) || attempt === 3) {
      throw new Error(`Full-text IMRaD/Toulmin/AIF generation failed for ${paper.id} (${code}).`);
    }
    const delayMs = code === 'PAPER_AI_RATE_LIMITED' ? 65_000 * attempt : 5_000 * attempt;
    console.warn(`AI provider attempt ${attempt} failed for ${paper.id} (${code}); retrying in ${delayMs / 1_000}s.`);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

async function ensureCrossPaperAnalysis(paperCount: number): Promise<PaperRecord> {
  const service = new PaperAiAnalysisService();
  const current = await service.getCrossPaperAnalysis(PROJECT_ID);
  const result = current.result as PaperRecord | null;
  const graph = result?.aif_graph as PaperRecord | undefined;
  if (current.status === 'COMPLETED' && result?.analyzed_paper_count === paperCount
      && result?.project_paper_count === paperCount && Array.isArray(graph?.nodes) && graph.nodes.length > 0) {
    console.log(`Cross-paper AIF analysis reused: ${result.relations?.length ?? 0} relations.`);
    return result;
  }
  const generated = await service.generateCrossPaperAnalysis(PROJECT_ID);
  if (generated.analyzed_paper_count !== paperCount || !generated.aif_graph.nodes.length) {
    throw new Error('Cross-paper analysis did not include every paper and an AIF argument graph.');
  }
  console.log(`Cross-paper AIF analysis generated: ${generated.relations.length} relations.`);
  return generated as unknown as PaperRecord;
}

async function main(): Promise<void> {
  requireLocalEmulators();
  await seedProjectAndUsers();
  console.log(`Loading real PDF/full-text pairs for ${PROJECT_ID}...`);
  const pairs = matchPdfToFullText(await listPaperAssets());
  const seedMetadataRef = db.collection('projects').doc(PROJECT_ID).collection('seedMetadata').doc(SEED_ID);
  const previousSeed = (await seedMetadataRef.get()).data() ?? {};
  const regenerateAnalyses = previousSeed.analysisProvider !== env.AI_PROVIDER
    || previousSeed.analysisModel !== env.AI_MODEL;
  if (regenerateAnalyses) {
    console.log(`Generating paper analyses with ${env.AI_PROVIDER}/${env.AI_MODEL} to match this seed configuration...`);
  }
  const worker = new PaperAiAnalysisWorker();
  const papers: PaperRecord[] = [];
  for (const pair of pairs) {
    const markdown = await readMarkdown(pair.fullText);
    await verifyPdf(pair.pdf);
    papers.push(await upsertPaper(pair, markdown));
  }

  if (papers.length < 2) throw new Error('At least two complete papers are required to seed cross-paper analysis.');
  console.log(`Verified ${papers.length} PDFs and full texts; checking per-paper AI analyses...`);
  for (const paper of papers) await ensurePaperAnalysis(paper, worker, regenerateAnalyses);
  const crossPaper = await ensureCrossPaperAnalysis(papers.length);

  const paperIds = papers.map((paper) => paper.id);
  await db.collection('projects').doc(PROJECT_ID).collection('importBatches').doc(SEED_IMPORT_BATCH_ID).set({
    id: SEED_IMPORT_BATCH_ID,
    projectId: PROJECT_ID,
    source: 'DEVELOPMENT_SEED',
    searchSource: 'Cloudinary PDF and GROBID full-text corpus',
    fileName: 'Six source PDFs and extracted full-text Markdown files',
    fileType: 'MIXED',
    totalRecords: papers.length,
    count: papers.length,
    paperIds,
    importedBy: LEADER_ID,
    importedAt: now,
    createdAt: now,
    updatedAt: now,
    seedFixture: SEED_ID,
  }, { merge: true });
  await db.collection('projects').doc(PROJECT_ID).collection('seedMetadata').doc(SEED_ID).set({
    id: SEED_ID,
    status: 'COMPLETED',
    paperIds,
    pdfCount: papers.length,
    fullTextCount: papers.length,
    paperAiAnalysisCount: papers.length,
    analysisProvider: env.AI_PROVIDER,
    analysisModel: env.AI_MODEL,
    crossPaperRelationCount: Array.isArray(crossPaper.relations) ? crossPaper.relations.length : 0,
    completedAt: new Date().toISOString(),
  }, { merge: true });

  console.log(JSON.stringify({
    projectId: PROJECT_ID,
    corpus: { papers: papers.length, pdfs: papers.length, fullTexts: papers.length },
    paperAnalyses: { completed: papers.length, models: env.AI_PROVIDER },
    crossPaper: {
      analyzedPapers: crossPaper.analyzed_paper_count,
      relations: Array.isArray(crossPaper.relations) ? crossPaper.relations.length : 0,
      graphNodes: (crossPaper.aif_graph as PaperRecord)?.nodes?.length ?? 0,
      graphEdges: (crossPaper.aif_graph as PaperRecord)?.edges?.length ?? 0,
    },
    paperIds,
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  globalThis.process.exitCode = 1;
});
