import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('core governance review needs', () => {
  it('returns the review need shape consumed by the project overview', async () => {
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
