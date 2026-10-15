import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../src/config/firebase.js', () => ({ db: {} }));
vi.mock('../src/middleware/auth.middleware.js', () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.user = { uid: 'owner-1', roles: [] }; next(); },
}));
vi.mock('../src/middleware/role.middleware.js', async () => {
  const { ForbiddenError } = await import('../src/shared/errors/app-error.js');
  return {
    requireProjectRole: (required: string) => (req: any, _res: any, next: any) => {
      const role = String(req.headers['x-role'] || 'OWNER');
      return required !== 'MEMBER' && role !== 'OWNER' && role !== required ? next(new ForbiddenError()) : next();
    },
  };
});

import { createPicocAnalyticsRoutes, type PicocAnalyticsSink } from '../src/modules/picoc-wizard/picoc-analytics.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

function setup(sink: PicocAnalyticsSink) {
  const app = express();
  app.use(express.json());
  app.use('/projects/:projectId/picoc-wizard', createPicocAnalyticsRoutes(sink, () => new Date('2026-10-15T00:00:00.000Z')));
  app.use(errorHandler);
  return app;
}

describe('PICOC analytics (T-17)', () => {
  it('records the seven wizard events with structured properties and no user ID', async () => {
    const recorded: unknown[] = [];
    const app = setup({ record: async (entry) => { recorded.push(entry); } });
    for (const event of ['wizard_started', 'field_confirmed', 'suggestion_viewed', 'suggestion_selected', 'custom_concept_added', 'quality_gate_triggered', 'picoc_saved']) {
      expect((await request(app).post('/projects/p1/picoc-wizard/analytics').send({ event, properties: { component: 'context', source: 'ai' } })).status).toBe(202);
    }
    expect(recorded).toHaveLength(7);
    expect(recorded[0]).toEqual({ event: 'wizard_started', properties: { component: 'context', source: 'ai' }, projectId: 'p1', at: '2026-10-15T00:00:00.000Z' });
    expect(JSON.stringify(recorded)).not.toContain('owner-1');
  });

  it('rejects unknown events and any free-text property such as a research topic', async () => {
    const record = vi.fn();
    const app = setup({ record });
    for (const body of [
      { event: 'page_view' },
      { event: 'suggestion_selected', properties: { label: 'Robust aggregation' } },
      { event: 'wizard_started', properties: { topic: 'Byzantine-robust FL' } },
    ]) {
      const response = await request(app).post('/projects/p1/picoc-wizard/analytics').send(body);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('PICOC_WIZARD_INVALID_ANALYTICS_EVENT');
    }
    expect(record).not.toHaveBeenCalled();
  });

  it('never fails the request when the analytics store is down', async () => {
    const app = setup({ record: async () => { throw new Error('down'); } });
    expect((await request(app).post('/projects/p1/picoc-wizard/analytics').send({ event: 'picoc_saved' })).status).toBe(202);
  });
});
