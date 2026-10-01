export type ReviewProcessLifecycleStatus = 'DRAFT' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'REOPENED';
export type ReviewProcessLifecycleAction = 'start' | 'complete' | 'reopen' | 'cancel';

export interface ReviewProcessLifecycle {
  id: 'current';
  projectId: string;
  status: ReviewProcessLifecycleStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  lastTransitionAt?: string;
  lastTransitionBy?: string;
  completedAt?: string;
  cancelledAt?: string;
  name?: string | null;
  notes?: string | null;
}

export const lifecycleTransitions: Record<
  ReviewProcessLifecycleStatus,
  Partial<Record<ReviewProcessLifecycleAction, ReviewProcessLifecycleStatus>>
> = {
  DRAFT: { start: 'ACTIVE' },
  ACTIVE: { complete: 'COMPLETED', cancel: 'CANCELLED' },
  COMPLETED: { reopen: 'REOPENED' },
  CANCELLED: { reopen: 'REOPENED' },
  REOPENED: { start: 'ACTIVE', cancel: 'CANCELLED' },
};

export function getLifecycleTransition(
  status: ReviewProcessLifecycleStatus,
  action: ReviewProcessLifecycleAction,
): ReviewProcessLifecycleStatus | null {
  return lifecycleTransitions[status][action] || null;
}
