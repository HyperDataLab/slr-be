import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { wakeQueue } from '../../shared/utils/queue-wakeup.js';
import { PAPER_AI_ANALYSIS_COLLECTION, type PaperAiAnalysisStatus } from './paper-ai-analysis.types.js';

import { papersForProject } from '../papers/paper-collection.js';
type Data = Record<string, unknown>;

const paperRef = (projectId: string, paperId: string) =>
  papersForProject(db.collection('projects').doc(projectId)).doc(paperId);

export function paperSourceRevision(paper: Data): string {
  const pdf = paper.pdf && typeof paper.pdf === 'object' ? paper.pdf as Data : {};
  const fullText = pdf.fullText && typeof pdf.fullText === 'object' ? pdf.fullText as Data : {};
  const metadataFile = paper.metadataFile && typeof paper.metadataFile === 'object' ? paper.metadataFile as Data : {};
  const identity = {
    title: paper.title ?? '',
    abstract: paper.abstract ?? '',
    doi: paper.doi ?? '',
    authors: paper.authors ?? [],
    year: paper.year ?? null,
    journal: paper.journal ?? '',
    sourceAssetId: metadataFile.publicId ?? null,
    pdfAssetId: pdf.storagePath ?? null,
    fullTextStatus: fullText.status ?? null,
    extractedAt: fullText.extractedAt ?? null,
  };
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}

function analysisRef(projectId: string, paperId: string) {
  return paperRef(projectId, paperId).collection(PAPER_AI_ANALYSIS_COLLECTION).doc('current');
}

export interface EnqueuePaperAnalysisResult {
  paper_id: string;
  status: PaperAiAnalysisStatus;
  queued: boolean;
}

/** Persist one project-scoped work item; a new source revision fences off stale model responses. */
export async function enqueuePaperAiAnalysis(
  projectId: string,
  paperId: string,
  options: { requestedBy?: string | null; force?: boolean } = {},
): Promise<EnqueuePaperAnalysisResult> {
  const ref = paperRef(projectId, paperId);
  const snapshot = await ref.get();
  if (!snapshot.exists) return { paper_id: paperId, status: 'FAILED', queued: false };

  const paper = (snapshot.data() ?? {}) as Data;
  if (paper.isDuplicate === true || paper.status === 'DUPLICATE') {
    return { paper_id: paperId, status: 'WAITING_FOR_SOURCE', queued: false };
  }

  const sourceRevision = paperSourceRevision(paper);
  const currentRef = analysisRef(projectId, paperId);
  const currentSnapshot = await currentRef.get();
  const current = (currentSnapshot.data() ?? {}) as Data;
  const currentStatus = String(current.status ?? '') as PaperAiAnalysisStatus;
  if (!options.force && current.sourceRevision === sourceRevision
      && ['QUEUED', 'PROCESSING', 'COMPLETED'].includes(currentStatus)) {
    return { paper_id: paperId, status: currentStatus, queued: false };
  }

  const status: PaperAiAnalysisStatus = 'QUEUED';
  const now = new Date().toISOString();
  await currentRef.set({
    projectId,
    paperId,
    status,
    sourceRevision,
    requestedBy: options.requestedBy ?? null,
    queuedAt: now,
    updatedAt: now,
    leaseUntilMs: 0,
    leaseToken: null,
    result: FieldValue.delete(),
    completedAt: FieldValue.delete(),
    error: null,
  }, { merge: true });
  await ref.set({
    aiPaperAnalysis: {
      status,
      sourceRevision,
      sourceLevel: null,
      updatedAt: now,
      argumentCount: 0,
      error: null,
    },
  }, { merge: true });
  const crossRef = db.collection('projects').doc(projectId).collection('paperAiCrossAnalyses').doc('current');
  const crossSnapshot = await crossRef.get();
  if (crossSnapshot.exists && ['COMPLETED', 'PROCESSING'].includes(String(crossSnapshot.get('status')))) {
    await crossRef.update({ status: 'STALE', updatedAt: now, generationLeaseUntilMs: Number.MAX_SAFE_INTEGER });
  }
  wakeQueue('paper-ai-analysis', currentRef.path);
  return { paper_id: paperId, status, queued: true };
}

export async function enqueueProjectPaperAiAnalysis(
  projectId: string,
  options: { requestedBy?: string | null; force?: boolean } = {},
): Promise<{ total: number; queued: number; waiting_for_source: number; already_current: number }> {
  const papers = await papersForProject(db.collection('projects').doc(projectId)).get();
  const candidates = papers.docs.filter((paper) => paper.get('isDuplicate') !== true && paper.get('status') !== 'DUPLICATE');
  const results: EnqueuePaperAnalysisResult[] = new Array(candidates.length);
  let next = 0;
  const queueWorker = async () => {
    while (next < candidates.length) {
      const index = next++;
      results[index] = await enqueuePaperAiAnalysis(projectId, candidates[index].id, options);
    }
  };
  await Promise.all(Array.from({ length: Math.min(12, candidates.length) }, queueWorker));
  return {
    total: candidates.length,
    queued: results.filter((result) => result.queued).length,
    waiting_for_source: results.filter((result) => result.status === 'WAITING_FOR_SOURCE').length,
    already_current: results.filter((result) => !result.queued && result.status !== 'WAITING_FOR_SOURCE').length,
  };
}
