import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const app = createApp();
const invalidAuth = { Authorization: 'Bearer reviewer-flow-contract-invalid' };

const canonicalReviewerFlowRoutes = [
  '/api/projects/project-1/review-processes',
  '/api/projects/project-1/screening/papers',
  '/api/projects/project-1/screening/statistics',
  '/api/projects/project-1/screening/conflicts',
  '/api/projects/project-1/screening/criteria',
  '/api/projects/project-1/quality/templates',
  '/api/projects/project-1/quality/papers',
  '/api/projects/project-1/quality/progress',
  '/api/projects/project-1/extraction/templates',
  '/api/projects/project-1/extraction/papers',
  '/api/projects/project-1/extraction/papers/grid',
  '/api/projects/project-1/extraction/progress',
];

describe('reviewer-flow canonical API contract', () => {
  it.each(canonicalReviewerFlowRoutes)('registers %s behind authentication', async (path) => {
    const response = await request(app).get(path).set(invalidAuth);

    expect(response.status).not.toBe(404);
    expect([400, 401, 403]).toContain(response.status);
  });

  it('uses the canonical project-scoped URL for the assignment resource', async () => {
    const response = await request(app)
      .post('/api/projects/project-1/review-assignments')
      .set(invalidAuth)
      .send({ paperIds: ['paper-1'], reviewerIds: ['reviewer-1', 'reviewer-2'], phase: 'QUALITY_ASSESSMENT' });

    expect(response.status).not.toBe(404);
    expect([400, 401, 403]).toContain(response.status);
  });

  it('registers the canonical project-scoped AI setup helper', async () => {
    const response = await request(app)
      .post('/api/projects/project-1/ai-setup/suggest-extraction-fields')
      .set(invalidAuth)
      .send({ sectionName: 'Outcomes' });

    expect(response.status).not.toBe(404);
    expect([400, 401, 403]).toContain(response.status);
  });

  it('registers canonical screening-criteria mutations', async () => {
    for (const path of [
      '/api/projects/project-1/screening/criteria',
      '/api/projects/project-1/screening/criteria/ai-suggest',
    ]) {
      const response = await request(app)
        .post(path)
        .set(invalidAuth)
        .send({ criteriaGroups: [{ description: 'Population', inclusionCriteria: ['Adults'], exclusionCriteria: [] }] });

      expect(response.status).not.toBe(404);
      expect([400, 401, 403]).toContain(response.status);
    }
  });
});
