import { beforeEach, describe, expect, it, vi } from 'vitest';

const firestore = vi.hoisted(() => ({
  collection: vi.fn(),
}));

vi.mock('../src/config/firebase.js', () => ({ db: firestore }));

import { requireProjectRole } from '../src/middleware/role.middleware.js';

function configureMember(role?: string) {
  const memberDoc = {
    exists: Boolean(role),
    data: () => role ? { role } : undefined,
  };
  const projectDoc = {
    exists: true,
    data: () => ({ ownerId: 'owner-1' }),
  };
  const projectRef = {
    collection: vi.fn(() => ({ doc: vi.fn(() => ({ get: vi.fn().mockResolvedValue(memberDoc) })) })),
    get: vi.fn().mockResolvedValue(projectDoc),
  };
  firestore.collection.mockImplementation(() => ({ doc: vi.fn(() => projectRef) }));
}

describe('project role middleware', () => {
  beforeEach(() => firestore.collection.mockReset());

  it('allows an assigned-role reviewer and writes the canonical project context', async () => {
    configureMember('REVIEWER');
    const next = vi.fn();
    const req = { user: { uid: 'reviewer-1' }, params: { projectId: 'project-1' } } as never;

    await requireProjectRole('REVIEWER')(req, {} as never, next);

    expect(next).toHaveBeenCalledWith();
    expect(req.projectContext).toEqual({ projectId: 'project-1', role: 'REVIEWER' });
  });

  it('does not let a legacy lecturer label satisfy reviewer authorization', async () => {
    configureMember('LECTURER');
    const next = vi.fn();
    const req = { user: { uid: 'lecturer-1' }, params: { projectId: 'project-1' } } as never;

    await requireProjectRole('REVIEWER')(req, {} as never, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    expect(req.projectContext).toBeUndefined();
  });

  it('allows a viewer to read as a member but never as a reviewer', async () => {
    configureMember('VIEWER');
    const readNext = vi.fn();
    const readReq = { user: { uid: 'viewer-1' }, params: { projectId: 'project-1' } } as never;
    await requireProjectRole('MEMBER')(readReq, {} as never, readNext);
    expect(readNext).toHaveBeenCalledWith();

    const writeNext = vi.fn();
    const writeReq = { user: { uid: 'viewer-1' }, params: { projectId: 'project-1' } } as never;
    await requireProjectRole('REVIEWER')(writeReq, {} as never, writeNext);
    expect(writeNext).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });

  it('returns 403 when authentication is missing', async () => {
    const next = vi.fn();
    await requireProjectRole('MEMBER')({ params: { projectId: 'project-1' } } as never, {} as never, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });
});
