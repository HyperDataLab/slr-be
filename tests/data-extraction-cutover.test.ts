import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/middleware/auth.middleware.js', () => ({
  requireAuth: (_req: unknown, res: { status: (code: number) => { json: (body: unknown) => void } }) => {
    res.status(401).json({ error: { code: 'UNAUTHENTICATED' } });
  },
}));

import { createApp } from '../src/app.js';

describe('data extraction route cutover', () => {
  it('mounts the canonical project extraction API', async () => {
    const response = await request(createApp()).get('/api/projects/project-1/extraction/templates');

    expect(response.status).toBe(401);
  });

  it('does not expose process-centric extraction routes after caller cutover', async () => {
    const app = createApp();

    const reviewerWorkspace = await request(app)
      .get('/api/data-extraction-processes/de_project-1/papers/paper-1/reviewer-workspace');
    const submit = await request(app)
      .post('/api/data-extraction-processes/de_project-1/papers/paper-1/submit')
      .send({ values: {} });

    expect(reviewerWorkspace.status).toBe(404);
    expect(submit.status).toBe(404);
  });
});
