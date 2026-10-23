import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { NotFoundError } from '../../shared/errors/app-error.js';

/**
 * Finds a paper when only its id is known, as in the endpoints that carry no project. Papers live under
 * their project, so this is a collection-group query on the `id` field; it needs the collection-group
 * index on `papers.id` declared in `firestore.indexes.json`.
 */
export async function findPaperById(paperId: string): Promise<{ projectId: string; doc: QueryDocumentSnapshot }> {
  const snapshot = await db.collectionGroup('papers').where('id', '==', paperId).limit(1).get();
  const doc = snapshot.docs[0];
  if (!doc) {
    throw new NotFoundError('Paper not found');
  }
  const projectId = doc.ref.parent.parent?.id;
  if (!projectId) {
    throw new NotFoundError('Project for paper not found');
  }
  return { projectId, doc };
}
