import { describe, expect, it } from 'vitest';
import { loadOpenProject, qaStatusOf } from '../src/modules/quality-assessment/quality-project.js';
import { unresolvedPaperIds } from '../src/modules/quality-assessment/quality-resolution.js';

const projectRef = (data: Record<string, unknown> | null) => ({
  id: 'project-1',
  get: async () => ({ exists: data !== null, data: () => data ?? undefined }),
}) as never;

const withStatus = (status?: number) => ({ qualityAssessment: status === undefined ? undefined : { status } });

describe('quality assessment phase status', () => {
  it('treats a missing status as not started', () => {
    expect(qaStatusOf({})).toBe(0);
    expect(qaStatusOf(withStatus(1))).toBe(1);
    expect(qaStatusOf({ qualityAssessment: { status: 'x' } })).toBe(0);
  });

  it('reports a missing project', async () => {
    await expect(loadOpenProject(projectRef(null), 'assign papers')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('makes a completed phase read-only', async () => {
    await expect(loadOpenProject(projectRef(withStatus(2)), 'change scores'))
      .rejects.toMatchObject({ statusCode: 409, code: 'QA_COMPLETED' });
    await expect(loadOpenProject(projectRef(withStatus(2)), 'change scores', { requireStarted: true }))
      .rejects.toMatchObject({ code: 'QA_COMPLETED' });
  });

  it('lets setup work happen before the phase starts, but not scoring', async () => {
    await expect(loadOpenProject(projectRef(withStatus(0)), 'assign papers')).resolves.toBeDefined();
    await expect(loadOpenProject(projectRef({}), 'assign papers')).resolves.toBeDefined();

    await expect(loadOpenProject(projectRef(withStatus(0)), 'change scores', { requireStarted: true }))
      .rejects.toMatchObject({ statusCode: 409, code: 'QA_NOT_STARTED' });
    await expect(loadOpenProject(projectRef({}), 'change scores', { requireStarted: true }))
      .rejects.toMatchObject({ code: 'QA_NOT_STARTED' });
  });

  it('allows scoring while the phase is running', async () => {
    await expect(loadOpenProject(projectRef(withStatus(1)), 'change scores', { requireStarted: true })).resolves.toBeDefined();
  });
});

describe('completing the phase', () => {
  it('lists the included papers that still have no verdict', () => {
    expect(unresolvedPaperIds([
      { id: 'a', data: { qualityResolution: { finalDecision: 1 } } },
      { id: 'b', data: { qualityResolution: { finalDecision: 0 } } },
      { id: 'c', data: {} },
      { id: 'd', data: { qualityResolution: { finalDecision: null } } },
    ])).toEqual(['c', 'd']);
  });

  it('has nothing to wait for when every paper is resolved or there are no papers', () => {
    expect(unresolvedPaperIds([{ id: 'a', data: { qualityResolution: { finalDecision: 1 } } }])).toEqual([]);
    expect(unresolvedPaperIds([])).toEqual([]);
  });
});
