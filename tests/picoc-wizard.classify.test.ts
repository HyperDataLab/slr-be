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
      if (required !== 'MEMBER' && role !== 'OWNER' && role !== required) return next(new ForbiddenError());
      req.projectContext = { projectId: req.params.projectId, role };
      return next();
    },
  };
});

import { createPicocWizardRoutes } from '../src/modules/picoc-wizard/picoc-wizard.routes.js';
import {
  PICOC_CONSENT_RETENTION_MS,
  PicocFieldClassificationService,
  type ConsentEvidence,
} from '../src/modules/picoc-wizard/picoc-field-classification.service.js';
import { OpenAlexTaxonomyService } from '../src/modules/picoc-wizard/openalex-taxonomy.service.js';
import { OpenAlexTextError } from '../src/modules/picoc-wizard/openalex-text.service.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

const title = 'Byzantine-robust asynchronous federated learning';
const abstract = 'Aggregation methods for heterogeneous edge devices under intermittent connectivity.';
const validBody = { title, abstract, consent: { accepted: true, disclosureVersion: 'openalex-2026-10' } };

function setup(classify = vi.fn(async () => ({
  classifierVersion: '2' as const,
  primaryTopic: { id: 'https://openalex.org/T10', label: 'Federated learning' },
  topics: [
    { id: 'https://openalex.org/T10', label: 'Federated learning' },
    { id: 'https://openalex.org/T11', label: 'Distributed systems' },
  ],
  keywords: [{ id: 'https://openalex.org/keywords/edge', label: 'Edge computing' }],
  providerNote: null,
}))) {
  const consents: Array<{ projectId: string; evidence: ConsentEvidence }> = [];
  const classificationService = new PicocFieldClassificationService({
    textService: { classify },
    taxonomyService: new OpenAlexTaxonomyService({ acquireRateSlot: async () => ({ granted: true, retryAtMs: 0 }) }),
    consentStore: { record: async (projectId, evidence) => { consents.push({ projectId, evidence }); return `consent-${consents.length}`; } },
    now: () => 1_000,
  });
  const app = express();
  app.use(express.json());
  app.use('/projects/:projectId/picoc-wizard', createPicocWizardRoutes({
    classificationService,
    taxonomyService: { browse: vi.fn() },
  }));
  app.use(errorHandler);
  return { app, classify, consents };
}

describe('POST /picoc-wizard/classify', () => {
  it('records per-request consent evidence (hash only) and returns one primary plus deduplicated alternatives', async () => {
    const { app, classify, consents } = setup();
    const response = await request(app).post('/projects/p1/picoc-wizard/classify').send(validBody);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      classifierVersion: '2',
      primaryTopic: { id: 'https://openalex.org/T10' },
      alternatives: [{ id: 'https://openalex.org/T11' }],
      keywords: [{ label: 'Edge computing', provenance: 'openalex' }],
      consentId: 'consent-1',
    });
    expect(classify).toHaveBeenCalledWith({ title, abstract });
    expect(consents).toHaveLength(1);
    expect(consents[0].projectId).toBe('p1');
    expect(consents[0].evidence).toMatchObject({
      actorId: 'owner-1',
      disclosureVersion: 'openalex-2026-10',
      classifierVersion: '2',
      acceptedAtMs: 1_000,
      expiresAtMs: 1_000 + PICOC_CONSENT_RETENTION_MS,
    });
    expect(consents[0].evidence.inputHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(consents[0])).not.toContain('Byzantine');

    // A second request needs and records its own consent, even when the provider result is cached.
    await request(app).post('/projects/p1/picoc-wizard/classify').send(validBody);
    expect(consents).toHaveLength(2);
  });

  it('rejects missing abstract, missing consent, and too-short input before any provider call', async () => {
    const { app, classify, consents } = setup();
    for (const body of [
      { title, consent: validBody.consent },
      { title, abstract },
      { title, abstract, consent: { accepted: false, disclosureVersion: 'v1' } },
      { title: 'short', abstract: 'tiny', consent: validBody.consent },
    ]) {
      const response = await request(app).post('/projects/p1/picoc-wizard/classify').send(body);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('PICOC_WIZARD_INVALID_CLASSIFY_REQUEST');
    }
    expect(classify).not.toHaveBeenCalled();
    expect(consents).toHaveLength(0);
  });

  it('allows only the OWNER to classify', async () => {
    const { app, classify } = setup();
    const response = await request(app).post('/projects/p1/picoc-wizard/classify').set('x-role', 'REVIEWER').send(validBody);
    expect(response.status).toBe(403);
    expect(classify).not.toHaveBeenCalled();
  });

  it.each([
    ['OPENALEX_TIMEOUT', 504],
    ['OPENALEX_RATE_LIMITED', 429],
    ['OPENALEX_CONFIGURATION', 503],
    ['OPENALEX_UNAVAILABLE', 503],
    ['OPENALEX_MALFORMED_RESPONSE', 502],
  ] as const)('maps %s to a structured %i error so the UI can fall back to manual browsing', async (code, status) => {
    const { app } = setup(vi.fn(async () => { throw new OpenAlexTextError(code, 'safe message', true); }));
    const response = await request(app).post('/projects/p1/picoc-wizard/classify').send(validBody);
    expect(response.status).toBe(status);
    expect(response.body).toEqual({ success: false, error: { code, message: 'safe message' } });
  });

  it('returns the provider note with an empty topic list instead of failing', async () => {
    const { app } = setup(vi.fn(async () => ({
      classifierVersion: '2' as const,
      primaryTopic: null,
      topics: [],
      keywords: [],
      providerNote: 'Title is too generic to classify',
    })));
    const response = await request(app).post('/projects/p1/picoc-wizard/classify').send(validBody);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ primaryTopic: null, alternatives: [], providerNote: 'Title is too generic to classify' });
  });
});
