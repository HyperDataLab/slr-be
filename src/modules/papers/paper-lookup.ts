import type { DocumentSnapshot } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { PAPERS_COLLECTION } from './paper-collection.js';

/**
 * Finds a paper when only its id is known, as in the endpoints that carry no project. Every paper is a
 * top-level document whose id is the paper id, and its `projectId` field names the project it belongs to.
 */
export async function findPaperById(paperId: string): Promise<{ projectId: string; doc: DocumentSnapshot }> {
  const doc = await db.collection(PAPERS_COLLECTION).doc(paperId).get();
  if (!doc.exists) {
    throw new NotFoundError('Paper not found');
  }
  const projectId = doc.data()?.projectId;
  if (typeof projectId !== 'string' || !projectId) {
    throw new NotFoundError('Project for paper not found');
  }
  return { projectId, doc };
}
