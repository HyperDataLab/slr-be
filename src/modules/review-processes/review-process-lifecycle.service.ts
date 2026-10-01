import { db } from '../../config/firebase.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import {
  getLifecycleTransition,
  type ReviewProcessLifecycle,
  type ReviewProcessLifecycleAction,
  type ReviewProcessLifecycleStatus,
} from './review-process-lifecycle.types.js';

const LIFECYCLE_ID = 'current';

function defaultLifecycle(projectId: string, createdAt = new Date().toISOString()): ReviewProcessLifecycle {
  return {
    id: LIFECYCLE_ID,
    projectId,
    status: 'DRAFT',
    version: 0,
    createdAt,
    updatedAt: createdAt,
  };
}

export class ReviewProcessLifecycleService {
  private lifecycleRef(projectId: string) {
    return db.collection('projects').doc(projectId).collection('reviewProcesses').doc(LIFECYCLE_ID);
  }

  async get(projectId: string): Promise<ReviewProcessLifecycle> {
    const projectRef = db.collection('projects').doc(projectId);
    const [projectDoc, lifecycleDoc] = await Promise.all([projectRef.get(), this.lifecycleRef(projectId).get()]);
    if (!projectDoc.exists) throw new NotFoundError('Project not found');
    if (lifecycleDoc.exists) return lifecycleDoc.data() as ReviewProcessLifecycle;
    return defaultLifecycle(projectId, String(projectDoc.data()?.createdAt || new Date().toISOString()));
  }

  async ensure(projectId: string, actorId: string): Promise<ReviewProcessLifecycle> {
    const projectRef = db.collection('projects').doc(projectId);
    const lifecycleRef = this.lifecycleRef(projectId);
    const projectDoc = await projectRef.get();
    if (!projectDoc.exists) throw new NotFoundError('Project not found');
    const existing = await lifecycleRef.get();
    if (existing.exists) return existing.data() as ReviewProcessLifecycle;
    const lifecycle = defaultLifecycle(projectId, String(projectDoc.data()?.createdAt || new Date().toISOString()));
    await lifecycleRef.set({ ...lifecycle, createdBy: actorId });
    return lifecycle;
  }

  async transition(
    projectId: string,
    actorId: string,
    action: ReviewProcessLifecycleAction,
  ): Promise<ReviewProcessLifecycle & { transitioned: boolean; idempotent: boolean }> {
    const projectRef = db.collection('projects').doc(projectId);
    const lifecycleRef = this.lifecycleRef(projectId);
    const auditRef = projectRef.collection('auditLogs').doc();

    return db.runTransaction(async (transaction) => {
      const [projectDoc, lifecycleDoc] = await Promise.all([
        transaction.get(projectRef),
        transaction.get(lifecycleRef),
      ]);
      if (!projectDoc.exists) throw new NotFoundError('Project not found');

      const current = lifecycleDoc.exists
        ? lifecycleDoc.data() as ReviewProcessLifecycle
        : defaultLifecycle(projectId, String(projectDoc.data()?.createdAt || new Date().toISOString()));
      const targetStatus = getLifecycleTransition(current.status, action);

      // Repeating a transition that already reached its target is safe for
      // retries and does not create duplicate audit events.
      const idempotentStatus = action === 'start' && ['ACTIVE'].includes(current.status)
        || action === 'complete' && current.status === 'COMPLETED'
        || action === 'reopen' && current.status === 'REOPENED'
        || action === 'cancel' && current.status === 'CANCELLED';
      if (idempotentStatus) {
        return { ...current, transitioned: false, idempotent: true };
      }

      if (!targetStatus) {
        throw new ConflictError(`Cannot ${action} review process from ${current.status}`, 'INVALID_REVIEW_PROCESS_TRANSITION');
      }

      const now = new Date().toISOString();
      const next: ReviewProcessLifecycle = {
        ...current,
        id: LIFECYCLE_ID,
        projectId,
        status: targetStatus,
        version: current.version + 1,
        updatedAt: now,
        lastTransitionAt: now,
        lastTransitionBy: actorId,
        ...(targetStatus === 'COMPLETED' ? { completedAt: now } : {}),
        ...(targetStatus === 'CANCELLED' ? { cancelledAt: now } : {}),
      };

      transaction.set(lifecycleRef, next, { merge: true });
      transaction.set(auditRef, {
        id: auditRef.id,
        projectId,
        resourceType: 'ReviewProcessLifecycle',
        resourceId: LIFECYCLE_ID,
        eventType: 'REVIEW_PROCESS_TRANSITION',
        action,
        fromStatus: current.status,
        toStatus: targetStatus,
        actorId,
        version: next.version,
        timestamp: now,
      });

      return { ...next, transitioned: true, idempotent: false };
    });
  }

  async update(
    projectId: string,
    actorId: string,
    data: { name?: string | null; notes?: string | null },
  ): Promise<ReviewProcessLifecycle> {
    const projectRef = db.collection('projects').doc(projectId);
    const lifecycleRef = this.lifecycleRef(projectId);
    const auditRef = projectRef.collection('auditLogs').doc();

    return db.runTransaction(async (transaction) => {
      const projectDoc = await transaction.get(projectRef);
      if (!projectDoc.exists) throw new NotFoundError('Project not found');
      const lifecycleDoc = await transaction.get(lifecycleRef);
      const current = lifecycleDoc.exists
        ? lifecycleDoc.data() as ReviewProcessLifecycle
        : defaultLifecycle(projectId, String(projectDoc.data()?.createdAt || new Date().toISOString()));
      const now = new Date().toISOString();
      const next: ReviewProcessLifecycle = {
        ...current,
        ...(data.name !== undefined ? { name: data.name?.trim() || null } : {}),
        ...(data.notes !== undefined ? { notes: data.notes?.trim() || null } : {}),
        updatedAt: now,
      };
      transaction.set(lifecycleRef, next, { merge: true });
      transaction.set(auditRef, {
        id: auditRef.id,
        projectId,
        resourceType: 'ReviewProcessLifecycle',
        resourceId: LIFECYCLE_ID,
        eventType: 'REVIEW_PROCESS_UPDATED',
        actorId,
        changedFields: Object.keys(data),
        timestamp: now,
      });
      return next;
    });
  }
}

export type { ReviewProcessLifecycleAction, ReviewProcessLifecycleStatus };
