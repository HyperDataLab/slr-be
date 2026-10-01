import { describe, expect, it } from 'vitest';
import { formatProject, getActivatedProjectStatus } from '../src/modules/projects/projects.service.js';

describe('project response formatting', () => {
  it('keeps planning projects in Draft for the setup workflow', () => {
    const project = formatProject({
      id: 'project-1',
      name: 'New review',
      status: 'PLANNING',
      createdAt: '2026-09-29T00:00:00.000Z',
    });

    expect(project.statusText).toBe('Draft');
  });

  it('activates planning projects at the identification phase', () => {
    expect(getActivatedProjectStatus('PLANNING')).toBe('IDENTIFICATION');
    expect(getActivatedProjectStatus('SCREENING')).toBe('SCREENING');
  });
});
