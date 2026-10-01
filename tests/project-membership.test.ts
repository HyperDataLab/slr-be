import { describe, expect, it } from 'vitest';
import { mergeProjectMemberIds } from '../src/modules/projects/project-membership.js';

describe('project membership', () => {
  it('keeps a user eligible for a third project membership', () => {
    const existingProjectMembers = ['reviewer-1', 'reviewer-2'];

    expect(mergeProjectMemberIds(existingProjectMembers, ['reviewer-3'])).toEqual([
      'reviewer-1',
      'reviewer-2',
      'reviewer-3',
    ]);
  });

  it('does not duplicate memberships when a user is invited again', () => {
    expect(mergeProjectMemberIds(['reviewer-1'], ['reviewer-1', 'reviewer-1'])).toEqual([
      'reviewer-1',
    ]);
  });
});
