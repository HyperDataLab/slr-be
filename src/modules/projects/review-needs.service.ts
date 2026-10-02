import { db } from '../../config/firebase.js';
import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';

export type ReviewNeedInput = {
  projectId: string;
  description: string;
  justification: string;
  identifiedBy: string;
};

export class ReviewNeedsService {
  async list(projectId: string) {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('reviewNeeds')
      .orderBy('createdAt', 'desc')
      .get();

    return snapshot.docs.map((doc: QueryDocumentSnapshot) => ({ needId: doc.id, ...doc.data() }));
  }

  async create(input: ReviewNeedInput, createdBy: string) {
    const ref = db
      .collection('projects')
      .doc(input.projectId)
      .collection('reviewNeeds')
      .doc();
    const record = {
      needId: ref.id,
      projectId: input.projectId,
      description: input.description.trim(),
      justification: input.justification.trim(),
      identifiedBy: input.identifiedBy.trim(),
      createdBy,
      createdAt: new Date().toISOString(),
    };

    await ref.set(record);
    return record;
  }
}
