import { describe, expect, it } from 'vitest';
import {
  calculateSelectionCompletion,
  getProjectIdFromStudySelectionId,
  mapPaperSelectionStatus,
  toAssignmentPaperSummary,
} from '../src/modules/study-selection/study-selection.service.js';

describe('study selection compatibility helpers', () => {
  it('maps study-selection and review-process IDs to the project ID', () => {
    expect(getProjectIdFromStudySelectionId('sp_project-123')).toBe('project-123');
    expect(getProjectIdFromStudySelectionId('rp_project-123')).toBe('project-123');
    expect(getProjectIdFromStudySelectionId('project-123')).toBe('project-123');
  });

  it('maps canonical paper states to the frontend selection states', () => {
    expect(mapPaperSelectionStatus({ status: 'IMPORTED', isConflict: false })).toBe(0);
    expect(mapPaperSelectionStatus({ status: 'INCLUDED', isConflict: false })).toBe(1);
    expect(mapPaperSelectionStatus({ status: 'EXCLUDED', isConflict: false })).toBe(2);
    expect(mapPaperSelectionStatus({ status: 'SCREENING_TITLE_ABSTRACT', isConflict: true })).toBe(3);
    expect(mapPaperSelectionStatus({ status: 'SCREENING_FULL_TEXT', isConflict: false })).toBe(1);
    expect(mapPaperSelectionStatus({ status: 'SCREENING_FULL_TEXT', isConflict: false, conflictResolvedBy: 'user-1' })).toBe(4);
    expect(mapPaperSelectionStatus({ status: 'EXCLUDED', isConflict: false, conflictResolvedBy: 'user-1' })).toBe(4);
  });

  it('calculates selection completion from resolved assigned papers', () => {
    expect(calculateSelectionCompletion(4, 1, 1)).toBe(50);
    expect(calculateSelectionCompletion(0, 0, 0)).toBe(0);
  });

  it('maps assignment papers to the stable frontend list contract', () => {
    expect(toAssignmentPaperSummary({
      paperId: 'paper-1',
      title: 'A paper',
      authors: 'Author One',
      publicationYear: 2024,
      source: 'CROSSREF',
      statusText: 'Pending',
    })).toEqual({
      id: 'paper-1',
      title: 'A paper',
      author: 'Author One',
      year: '2024',
      source: 'CROSSREF',
      status: 'Pending',
      isAssigned: false,
      assignedReviewers: [],
    });

    expect(toAssignmentPaperSummary({
      paperId: 'paper-2',
      title: 'Assigned paper',
      authors: 'Author Two',
      publicationYear: 2024,
      source: 'CROSSREF',
      statusText: 'Pending',
      assignedReviewers: [{ id: 'reviewer-1' }],
    }).isAssigned).toBe(true);
  });
});
