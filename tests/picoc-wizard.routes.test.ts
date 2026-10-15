import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createPicocWizardRouter } from '../src/modules/picoc-wizard/picoc-wizard.routes.js';

function buildApp(role: 'OWNER' | 'LECTURER' | 'REVIEWER' | 'NONE', service = {
  browse: vi.fn(async () => ({ items: [], nextCursor: null })),
  classify: vi.fn(async () => ({ classifierVersion: '2', primaryTopic: null, topics: [], alternatives: [], keywords: [], providerNote: null, consentId: 'c' })),
}) {
  const auth: RequestHandler = (_req, _res, next) => next();
  const roleGate = (ownerOnly: boolean): RequestHandler => (req, res, next) => {
    if (role === 'NONE' || (ownerOnly && role !== 'OWNER')) return res.status(role === 'NONE' ? 403 : 403).json({ success: false });
    next();
  };
  const app = express();
  app.use(express.json());
  app.use('/projects/:projectId/picoc-wizard', createPicocWizardRouter({
    service,
    auth,
    owner: roleGate(true),
    member: roleGate(false),
  }));
  app.use(errorHandler);
  return { app, service };
}

describe('PICOC Wizard routes', () => {
  it('allows OWNER taxonomy browsing and rejects non-owner requests', async () => {
    const owner = buildApp('OWNER');
    await request(owner.app).get('/projects/p1/picoc-wizard/taxonomy?level=domain').expect(200);
    await request(owner.app).get('/projects/p1/picoc-wizard/taxonomy?level=domain&unknown=yes').expect(400);
    const member = buildApp('LECTURER');
    await request(member.app).get('/projects/p1/picoc-wizard/taxonomy?level=domain').expect(403);
    expect(owner.service.browse).toHaveBeenCalledTimes(1);
  });

  it('requires title, abstract, and current per-request consent before classification', async () => {
    const { app, service } = buildApp('OWNER');
    await request(app).post('/projects/p1/picoc-wizard/classify').send({
      title: 'A sufficiently detailed research title',
      abstract: 'A sufficiently detailed research abstract.',
      consent: { accepted: true, disclosureVersion: 'openalex-2026-10' },
      extra: true,
    }).expect(400);
    await request(app).post('/projects/p1/picoc-wizard/classify').send({
      title: 'A sufficiently detailed research title',
      abstract: 'A sufficiently detailed research abstract.',
      consent: { accepted: true, disclosureVersion: 'outdated' },
    }).expect(400);
    expect(service.classify).not.toHaveBeenCalled();
  });

  it('returns the explicit empty member state without exposing drafts or intermediate data', async () => {
    for (const role of ['OWNER', 'LECTURER', 'REVIEWER'] as const) {
      const { app } = buildApp(role);
      const response = await request(app).get('/projects/p1/picoc-wizard/confirmation').expect(200);
      expect(response.body).toEqual({ success: true, data: { state: 'noCurrentConfirmedResult', confirmation: null }, message: '' });
    }
  });
});
