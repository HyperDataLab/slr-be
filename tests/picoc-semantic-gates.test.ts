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

import {
  buildSemanticGatePrompt,
  interpretSemanticResponse,
  mergeSemanticGates,
  runSemanticGates,
} from '../src/modules/picoc-wizard/picoc-semantic-gates.js';
import { LlmError, type LlmJsonClient } from '../src/modules/picoc-wizard/picoc-llm.client.js';
import { evaluatePicocQualityGates } from '../src/modules/picoc-wizard/picoc-wizard-quality-gate.js';
import { PicocWizardStateService } from '../src/modules/picoc-wizard/picoc-wizard-state.service.js';
import { createPicocWizardStateRoutes } from '../src/modules/picoc-wizard/picoc-wizard-state.routes.js';
import { revisionConflict, type PicocWizardStateStore } from '../src/modules/picoc-wizard/picoc-wizard-state.persistence.js';
import { emptyPicocWizardDraft, type PicocItem, type PicocWizardDraft, type PicocWizardRecord } from '../src/modules/picoc-wizard/picoc-wizard-state.schemas.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

const item = (id: string, label: string, overrides: Partial<PicocItem> = {}): PicocItem => ({
  id, label, synonyms: [], origin: 'ai', status: 'selected', needsReview: false, ...overrides,
});

function draft(): PicocWizardDraft {
  return {
    ...emptyPicocWizardDraft(),
    reviewType: 'mapping',
    intent: { topic: 'Byzantine-robust asynchronous FL', description: '' },
    picoc: {
      population: [item('p1', 'Edge devices'), item('p2', 'Krum aggregation')],
      intervention: [item('i1', 'Robust aggregation')],
      comparison: [],
      outcome: [item('o1', 'Convergence'), item('o2', 'Accuracy', { status: 'unsure' })],
      context: [item('c1', 'Intermittent connectivity')],
    },
    comparisonNotApplicable: { reason: 'Mapping study' },
  };
}

const gate = (results: ReturnType<typeof interpretSemanticResponse>, id: string) => results.find((result) => result.gateId === id)!;

describe('AI consistency gates G3/G5', () => {
  it('builds a prompt from selected terms only (not-sure excluded) with the citation ban', () => {
    const prompt = buildSemanticGatePrompt(draft());
    expect(prompt).toContain('- population: Edge devices; Krum aggregation');
    expect(prompt).toContain('- outcome: Convergence');
    expect(prompt).not.toContain('Accuracy');
    expect(prompt).toContain('- comparison: N/A');
    expect(prompt).toMatch(/Never mention papers, authors, DOIs/);
  });

  it('G3 flags only real, selected terms in the stated component and never blocks', () => {
    const results = interpretSemanticResponse({
      misplaced: [
        { label: 'krum  aggregation', component: 'population', suggestedComponent: 'intervention', reason: 'It is an aggregation method.' },
        { label: 'Invented term', component: 'population', suggestedComponent: 'intervention', reason: 'Not in the PICOC.' },
        { label: 'Edge devices', component: 'population', suggestedComponent: 'population', reason: 'Same component.' },
        { label: 'Convergence', component: 'outcome', suggestedComponent: 'context', reason: 'See Smith et al.' },
        { label: 'Edge devices', component: 'unknown', suggestedComponent: 'context', reason: 'Bad component.' },
      ],
      outcomeAlignment: { aligned: true, reason: 'Convergence is typically measured for aggregation methods.' },
    }, draft());

    expect(gate(results, 'G3')).toMatchObject({ status: 'needs_review', remediation: { step: 'population' } });
    expect(gate(results, 'G3').reason).toContain('"Krum aggregation" (Population → Intervention: It is an aggregation method.)');
    expect(gate(results, 'G3').reason).not.toMatch(/Invented term|Smith/);
    expect(gate(results, 'G5')).toMatchObject({ status: 'passed' });
    expect(results.some((result) => result.status === 'blocked')).toBe(false);
  });

  it('G5 needs review when outcomes do not match and lists expected outcomes; not run without outcomes', () => {
    const misaligned = interpretSemanticResponse({
      misplaced: [],
      outcomeAlignment: { aligned: false, reason: 'No robustness outcome is listed.', missing: ['Attack resilience', 'Communication overhead'] },
    }, draft());
    expect(gate(misaligned, 'G3').status).toBe('passed');
    expect(gate(misaligned, 'G5')).toMatchObject({ status: 'needs_review', remediation: { step: 'outcome' } });
    expect(gate(misaligned, 'G5').reason).toContain('Possibly missing: Attack resilience, Communication overhead.');

    const noOutcome = draft();
    noOutcome.picoc.outcome = [];
    expect(gate(interpretSemanticResponse({ misplaced: [], outcomeAlignment: { aligned: false, reason: 'x' } }, noOutcome), 'G5').status).toBe('not_run');
  });

  it('returns Not Run (with the safe AI error) when the model fails or answers malformed JSON', async () => {
    const failing: LlmJsonClient = { model: 'm', generateJson: async () => { throw new LlmError('AI_UNAVAILABLE', 'AI provider request failed (HTTP 429)', 429); } };
    const failed = await runSemanticGates(failing, draft());
    expect(failed.map((result) => result.status)).toEqual(['not_run', 'not_run']);
    expect(failed[0].reason).toContain('AI provider request failed (HTTP 429)');

    expect(interpretSemanticResponse('nonsense', draft()).map((result) => result.status)).toEqual(['not_run', 'not_run']);
    const empty = await runSemanticGates({ model: 'm', generateJson: vi.fn() }, emptyPicocWizardDraft());
    expect(empty[0].reason).toBe('No PICOC terms are selected yet.');
  });

  it('merges G3/G5 into the basic gates in ID order', () => {
    const merged = mergeSemanticGates(evaluatePicocQualityGates(draft()), interpretSemanticResponse({ misplaced: [] , outcomeAlignment: { aligned: true, reason: 'ok' } }, draft()));
    expect(merged.map((result) => result.gateId)).toEqual(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7']);
  });
});

class MemoryStore implements PicocWizardStateStore {
  record: PicocWizardRecord | null = null;
  semantic: any = null;
  async get() { return this.record ? structuredClone(this.record) : null; }
  async getLegacySources() { return {}; }
  async commit(_projectId: string, expectedRevision: number, build: (current: PicocWizardRecord | null) => { record: PicocWizardRecord }) {
    const currentRevision = this.record?.revision ?? 0;
    if (currentRevision !== expectedRevision) throw revisionConflict(expectedRevision, currentRevision);
    this.record = build(this.record ? structuredClone(this.record) : null).record;
    return this.record;
  }
  async listEvents() { return []; }
  async getSemanticGates() { return this.semantic; }
  async saveSemanticGates(_projectId: string, record: any) { this.semantic = record; }
}

function setup(llm: LlmJsonClient) {
  const store = new MemoryStore();
  const service = new PicocWizardStateService(store, () => new Date('2026-10-15T10:00:00.000Z'), llm);
  const app = express();
  app.use(express.json());
  app.use('/projects/:projectId/picoc-wizard', createPicocWizardStateRoutes(service));
  app.use(errorHandler);
  return { app, store };
}

describe('POST /picoc-wizard/state/semantic-check', () => {
  const misplacedAnswer = { misplaced: [{ label: 'Krum aggregation', component: 'population', suggestedComponent: 'intervention', reason: 'A method.' }], outcomeAlignment: { aligned: true, reason: 'Fine.' } };

  it('stores results for the saved revision; a later save turns G3/G5 back to Not Run', async () => {
    const llm = { model: 'gemini-test', generateJson: vi.fn(async () => misplacedAnswer) };
    const { app, store } = setup(llm);
    expect((await request(app).post('/projects/p1/picoc-wizard/state/semantic-check').send({})).body.error.code).toBe('PICOC_WIZARD_NOT_SAVED');

    await request(app).put('/projects/p1/picoc-wizard/state').send({ expectedRevision: 0, state: draft() });
    const checked = await request(app).post('/projects/p1/picoc-wizard/state/semantic-check').send({ expectedRevision: 1 });
    expect(checked.status).toBe(200);
    const g3 = checked.body.data.qualityGate.find((result: any) => result.gateId === 'G3');
    expect(g3.status).toBe('needs_review');
    expect(store.semantic).toMatchObject({ revision: 1, model: 'gemini-test', promptVersion: 'picoc-semantic-v1' });
    expect((await request(app).get('/projects/p1/picoc-wizard/state')).body.data.qualityGate.find((result: any) => result.gateId === 'G3').status).toBe('needs_review');

    const resaved = await request(app).put('/projects/p1/picoc-wizard/state').send({ expectedRevision: 1, state: draft() });
    expect(resaved.body.data.qualityGate.filter((result: any) => ['G3', 'G5'].includes(result.gateId)).map((result: any) => result.status)).toEqual(['not_run', 'not_run']);
  });

  it('rejects a stale revision and non-owners', async () => {
    const llm = { model: 'm', generateJson: vi.fn(async () => misplacedAnswer) };
    const { app } = setup(llm);
    await request(app).put('/projects/p1/picoc-wizard/state').send({ expectedRevision: 0, state: draft() });
    expect((await request(app).post('/projects/p1/picoc-wizard/state/semantic-check').send({ expectedRevision: 0 })).status).toBe(409);
    expect((await request(app).post('/projects/p1/picoc-wizard/state/semantic-check').set('x-role', 'REVIEWER').send({})).status).toBe(403);
    expect(llm.generateJson).not.toHaveBeenCalled();
  });
});
