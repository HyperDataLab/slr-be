/**
 * Screening is double-blind: a REVIEWER sees only their own votes. Everyone else who can open the
 * paper (the project owner, a lecturer, a global admin) sees all of them.
 */
interface ReviewerVote {
  reviewerId: string;
}

interface PaperWithVotes {
  decisions?: ReviewerVote[];
  assignedReviewers?: unknown[];
}

export const isBlindViewer = (role: string | undefined): boolean => role === 'REVIEWER';

const hideVoteOf = (reviewer: unknown, viewerId: string): unknown => {
  if (typeof reviewer !== 'object' || reviewer === null) return reviewer;
  const { reviewerId, decision: _vote, ...rest } = reviewer as { reviewerId?: string; decision?: unknown };
  return reviewerId === viewerId ? reviewer : { reviewerId, ...rest };
};

/** A paper as the viewer may see it: other reviewers' votes, and the vote shown beside their name, are removed. */
export const hideOtherVotes = <T extends PaperWithVotes>(paper: T, viewerId: string): T => ({
  ...paper,
  ...(paper.decisions && { decisions: paper.decisions.filter((vote) => vote.reviewerId === viewerId) }),
  ...(paper.assignedReviewers && {
    assignedReviewers: paper.assignedReviewers.map((reviewer) => hideVoteOf(reviewer, viewerId)),
  }),
});

/** Per-reviewer status rows: the other reviewers' rows stay, but without their vote. */
export const hideOtherReviewerStatuses = <T extends { reviewerId: string; decision: unknown }>(
  rows: T[],
  viewerId: string,
): T[] => rows.map((row) => (row.reviewerId === viewerId ? row : { ...row, decision: null }));
