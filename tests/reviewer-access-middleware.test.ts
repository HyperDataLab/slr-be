import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenError } from '../src/shared/errors/app-error.js';

const access = vi.hoisted(() => ({
  assertReviewerAssigned: vi.fn(),
}));

vi.mock('../src/modules/reviewer-access/reviewer-access.service.js', () => access);

import { requireReviewerAssignment } from '../src/middleware/reviewer-access.middleware.js';

describe('reviewer assignment middleware', () => {
  beforeEach(() => access.assertReviewerAssigned.mockReset());

  it('rejects an unassigned reviewer with 403', async () => {
    access.assertReviewerAssigned.mockRejectedValueOnce(
      new ForbiddenError('Reviewer is not assigned', 'REVIEWER_NOT_ASSIGNED'),
    );
    const next = vi.fn();
    const req = {
      user: { uid: 'reviewer-1' },
      params: { projectId: 'project-1', paperId: 'paper-1' },
      projectContext: { projectId: 'project-1', role: 'REVIEWER' },
    } as never;

    await requireReviewerAssignment('SCREENING')(req, {} as never, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 403,
      code: 'REVIEWER_NOT_ASSIGNED',
    }));
  });

  it('does not query assignment data for an owner', async () => {
    const next = vi.fn();
    const req = {
      user: { uid: 'owner-1' },
      params: { projectId: 'project-1', paperId: 'paper-1' },
      projectContext: { projectId: 'project-1', role: 'OWNER' },
    } as never;

    await requireReviewerAssignment('SCREENING')(req, {} as never, next);

    expect(next).toHaveBeenCalledWith();
    expect(access.assertReviewerAssigned).not.toHaveBeenCalled();
  });
});
