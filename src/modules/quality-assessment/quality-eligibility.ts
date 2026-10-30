import type { DocumentReference } from 'firebase-admin/firestore';

import { papersForProject } from '../papers/paper-collection.js';
const REVIEW_PROCESS_PAPERS = 'reviewProcessPapers';

export interface EligiblePaper {
  id: string;
  data: Record<string, unknown>;
}

/**
 * Papers that take part in Quality Assessment: in the review process, included by study selection
 * and not a duplicate. Bibliographic fields are not hydrated here.
 */
export const listEligiblePapers = async (projectRef: DocumentReference): Promise<EligiblePaper[]> => {
  const [papersSnapshot, processPapersSnapshot] = await Promise.all([
    papersForProject(projectRef).get(),
    projectRef.collection(REVIEW_PROCESS_PAPERS).get(),
  ]);

  const processPaperIds = new Set(
    processPapersSnapshot.docs
      .map((doc) => String(doc.data().paperId || doc.data().id || doc.id).trim())
      .filter(Boolean),
  );

  return papersSnapshot.docs
    .map((doc) => ({ id: String(doc.data().id || doc.id), data: doc.data() }))
    .filter(({ id, data }) =>
      processPaperIds.has(id) &&
      String(data.status || '').trim().toUpperCase() === 'INCLUDED' &&
      data.isDuplicate !== true);
};

/** Cheap single-paper version of `listEligiblePapers`. Returns the paper data when it is eligible. */
export const findEligiblePaper = async (
  projectRef: DocumentReference,
  paperId: string,
): Promise<Record<string, unknown> | null> => {
  const [paper, processPaper] = await Promise.all([
    papersForProject(projectRef).doc(paperId).get(),
    projectRef.collection(REVIEW_PROCESS_PAPERS).doc(paperId).get(),
  ]);
  const data = paper.data();
  if (!data || !processPaper.exists) return null;

  const eligible = String(data.status || '').trim().toUpperCase() === 'INCLUDED' && data.isDuplicate !== true;
  return eligible ? data : null;
};
