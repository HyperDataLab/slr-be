import { describe, expect, it } from 'vitest';
import {
  buildReviewProcessOverview,
  calculateReviewProcessProgress,
  getProjectIdFromReviewProcessId,
} from '../src/modules/review-processes/review-processes.service.js';

describe('review process compatibility helpers', () => {
  it('maps the frontend review process id to the canonical project id', () => {
    expect(getProjectIdFromReviewProcessId('rp_project-123')).toBe('project-123');
    expect(getProjectIdFromReviewProcessId('project-123')).toBe('project-123');
  });

  it('calculates bounded progress from assigned and eligible papers', () => {
    expect(calculateReviewProcessProgress(1, 4)).toBe(25);
    expect(calculateReviewProcessProgress(4, 4)).toBe(100);
    expect(calculateReviewProcessProgress(8, 4)).toBe(100);
    expect(calculateReviewProcessProgress(0, 0)).toBe(0);
  });

  it('builds process totals from assigned papers instead of mock zeros', () => {
    const overview = buildReviewProcessOverview(
      'rp_project-123',
      'project-123',
      { name: 'AI review', createdAt: '2026-01-01T00:00:00.000Z' },
      [{ paperId: 'paper-1' }],
      [
        { id: 'paper-1', status: 'INCLUDED', isDuplicate: false },
        { id: 'paper-2', status: 'IMPORTED', isDuplicate: false },
        { id: 'paper-3', status: 'DUPLICATE', isDuplicate: true },
      ],
    );

    expect(overview.totalPapersImported).toBe(1);
    expect(overview.totalIncludedPapers).toBe(1);
    expect(overview.totalExcludedPapers).toBe(0);
    expect(overview.progressPercent).toBe(50);
    expect(overview.studySelectionProcess.id).toBe('sp_project-123');
    expect(overview.studySelectionProcess.selectionStatistics.totalPapers).toBe(1);
    expect(overview.studySelectionProcess.selectionStatistics.pendingCount).toBe(0);
  });

  it('keeps a completed study selection completed when an assigned duplicate has a stale screening status', () => {
    const overview = buildReviewProcessOverview(
      'rp_project-123',
      'project-123',
      { name: 'AI review', createdAt: '2026-01-01T00:00:00.000Z', studySelection: { status: 2, statusText: 'Completed' } } as any,
      [{ paperId: 'paper-1' }, { paperId: 'paper-dup' }],
      [
        { id: 'paper-1', status: 'INCLUDED', isDuplicate: false },
        { id: 'paper-dup', status: 'SCREENING_FULL_TEXT', isDuplicate: true },
      ],
    );

    expect(overview.studySelectionProcess.statusText).toBe('Completed');
    expect(overview.studySelectionProcess.selectionStatistics.totalPapers).toBe(1);
    expect(overview.studySelectionProcess.selectionStatistics.inScreeningCount).toBe(0);
  });
});
