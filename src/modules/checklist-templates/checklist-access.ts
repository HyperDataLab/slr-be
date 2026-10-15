import { db } from '../../config/firebase.js';
import { resolveProjectId } from '../../middleware/project-resolver.middleware.js';
import { NotFoundError } from '../../shared/errors/app-error.js';

/** A checklist belongs to a review, which is a project (`:reviewId` is the project id). */
export const projectFromReview = resolveProjectId((req) => req.params.reviewId);

/** A checklist instance is found by its own id, and names its review. */
export const projectFromChecklist = resolveProjectId(async (req) => {
  const snapshot = await db.collection('reviewChecklists').doc(req.params.checkListId).get();
  const reviewId = snapshot.data()?.reviewId;
  if (typeof reviewId !== 'string' || !reviewId) {
    throw new NotFoundError('Checklist not found');
  }
  return reviewId;
});
