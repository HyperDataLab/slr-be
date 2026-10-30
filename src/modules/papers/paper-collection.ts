import type { DocumentReference, Firestore, Query } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';

/**
 * Every paper of every project lives in one top-level collection. A paper belongs to a project through its
 * `projectId` field, so the same work imported into two projects is two paper documents.
 */
export const PAPERS_COLLECTION = 'papers';

export type ProjectPapers = Query & {
  /** Reference to a paper document; call without an id to allocate one. The document must carry `projectId`. */
  doc(paperId?: string): DocumentReference;
};

/**
 * Entry point for project-scoped access. Reads and queries are restricted to the project; `doc(id)` is the
 * global document reference; `requireProjectRole` rejects a `:paperId` that belongs to another project.
 */
export function papersForProject(project: DocumentReference | string, firestore: Firestore = db): ProjectPapers {
  const projectId = typeof project === 'string' ? project : project.id;
  const collection = firestore.collection(PAPERS_COLLECTION);
  const doc = (paperId?: string) => (paperId ? collection.doc(paperId) : collection.doc());
  // The project filter is applied when a query method is first used, so `doc()` alone never builds a query.
  return new Proxy({ doc } as unknown as ProjectPapers, {
    get(target, property) {
      if (property === 'doc') return target.doc;
      const scoped = collection.where('projectId', '==', projectId) as unknown as Record<PropertyKey, unknown>;
      const member = scoped[property];
      return typeof member === 'function' ? member.bind(scoped) : member;
    },
  });
}
