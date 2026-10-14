import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { CoreGovernanceService } from '../src/modules/core-governance/core-governance.service.js';

const inMemoryDocs: any[] = [];

const reviewNeedsCollection = {
  doc: (id?: string) => {
    const docId = id || 'need-mock-123';
    return {
      id: docId,
      set: vi.fn().mockImplementation((data: any) => {
        inMemoryDocs.push({ ...data, needId: docId });
        return Promise.resolve();
      }),
    };
  },
  get: vi.fn().mockImplementation(() =>
    Promise.resolve({
      empty: inMemoryDocs.length === 0,
      docs: inMemoryDocs.map((d) => ({
        id: d.needId,
        data: () => d,
      })),
    })
  ),
  where: vi.fn().mockReturnThis(),
  orderBy: vi.fn().mockReturnThis(),
};

// The routes need a signed-in user. A global admin is the project owner of every project, so the project
// role check passes without reading memberships from the mocked database.
vi.mock('../src/middleware/auth.middleware.js', () => ({
  requireAuth: (req: { user?: unknown }, _res: unknown, next: () => void) => {
    req.user = { uid: 'test-admin', roles: ['ADMIN'] };
    next();
  },
}));

vi.mock('../src/config/firebase.js', () => ({
  db: {
    collection: vi.fn().mockImplementation((name: string) => {
      if (name === 'reviewNeeds') return reviewNeedsCollection;
      return {
        doc: vi.fn().mockImplementation((_docId: string) => ({
          collection: vi.fn().mockReturnValue(reviewNeedsCollection),
        })),
        where: vi.fn().mockReturnThis(),
        get: vi.fn().mockResolvedValue({ empty: true, docs: [] }),
      };
    }),
  },
}));

describe('core governance review needs', () => {
  it('returns the review need shape consumed by the project overview', async () => {
    const service = new CoreGovernanceService();
    await service.createReviewNeed({
      projectId: 'proj_ai_se_2026',
      description: 'Synthesize recent advancements and open questions in the literature.',
      justification: 'The review is needed to identify the current research gap and guide the project scope.',
      identifiedBy: 'Researcher',
    });

    const response = await request(createApp()).get(
      '/api/core-govern/review-needs/project/proj_ai_se_2026'
    );

    expect(response.status).toBe(200);
    expect(response.body.data[0]).toEqual(
      expect.objectContaining({
        needId: expect.any(String),
        projectId: 'proj_ai_se_2026',
        description: expect.any(String),
        justification: expect.any(String),
        identifiedBy: expect.any(String),
        createdAt: expect.any(String),
      })
    );
  });
});
