/**
 * Merge project member IDs without imposing a cross-project membership cap.
 * A user may belong to any number of projects; membership is scoped to each
 * project's `members` subcollection.
 */
export function mergeProjectMemberIds(
  existingIds: unknown,
  addedIds: readonly unknown[],
): string[] {
  const normalize = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  const currentIds = Array.isArray(existingIds) ? existingIds.map(normalize) : [];
  const newIds = addedIds.map(normalize);

  return Array.from(new Set([...currentIds, ...newIds].filter(Boolean)));
}
