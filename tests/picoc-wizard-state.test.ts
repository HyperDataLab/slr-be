import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../src/config/firebase.js', () => ({ db: {} }));
vi.mock('../src/middleware/auth.middleware.js', () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.user = { uid: String(req.headers['x-user'] || 'owner-1'), roles: [] }; next(); },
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

import { evaluatePicocQualityGates } from '../src/modules/picoc-wizard/picoc-wizard-quality-gate.js';
import { diffDecisionEvents, stampDraft } from '../src/modules/picoc-wizard/picoc-wizard-decision-log.js';
import { legacyPicocProjection, PicocWizardStateService } from '../src/modules/picoc-wizard/picoc-wizard-state.service.js';
import { createPicocWizardStateRoutes } from '../src/modules/picoc-wizard/picoc-wizard-state.routes.js';
import {
  FirestorePicocWizardStateStore,
  revisionConflict,
  type LegacyPicocProjection,
  type PicocWizardStateStore,
} from '../src/modules/picoc-wizard/picoc-wizard-state.persistence.js';
import {
  emptyPicocWizardDraft,
  picocWizardDraftSchema,
  type DecisionEvent,
  type PicocItem,
  type PicocWizardDraft,
  type PicocWizardRecord,
} from '../src/modules/picoc-wizard/picoc-wizard-state.schemas.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import type { LegacyWizardSources } from '../src/modules/picoc-wizard/picoc-wizard.compatibility.js';

const item = (id: string, label: string, overrides: Partial<PicocItem> = {}): PicocItem => ({
  id, label, synonyms: [], origin: 'ai', status: 'selected', needsReview: false, ...overrides,
});

const field = {
  topic: { id: 'https://openalex.org/T10', label: 'Federated learning' },
  subfield: { id: 'https://openalex.org/subfields/1702', label: 'Artificial Intelligence' },
  field: { id: 'https://openalex.org/fields/17', label: 'Computer Science' },
  domain: { id: 'https://openalex.org/domains/3', label: 'Physical Sciences' },
  source: 'openalex_suggestion' as const,
  classifierVersion: '2',
  inputSnapshot: { title: 'Private title', abstract: 'Private abstract' },
};

function completeDraft(overrides: Partial<PicocWizardDraft> = {}): PicocWizardDraft {
  return {
    ...emptyPicocWizardDraft(),
    reviewType: 'mapping',
    currentStep: 'review',
    intent: { topic: 'Byzantine-robust asynchronous FL', description: 'Edge systems' },
    researchField: field,
    picoc: {
      population: [item('p1', 'Edge devices')],
      intervention: [item('i1', 'Robust aggregation')],
      comparison: [],
      outcome: [item('o1', 'Convergence')],
      context: [item('c1', 'Intermittent connectivity')],
    },
    comparisonNotApplicable: { reason: 'Mapping study without a baseline' },
    ...overrides,
  };
}

const gate = (draft: PicocWizardDraft, id: string) => evaluatePicocQualityGates(draft).find((result) => result.gateId === id)!;

describe('PICOC quality gate (T-12)', () => {
  it('passes a complete mapping draft, keeps Search Feasibility Not Run, and has no aggregate score', () => {
    const results = evaluatePicocQualityGates(completeDraft());
    expect(results.map(({ gateId, status }) => [gateId, status])).toEqual([
      ['G1', 'passed'], ['G2', 'passed'], ['G4', 'passed'], ['G6', 'passed'], ['G7', 'not_run'],
    ]);
    expect(JSON.stringify(results)).not.toMatch(/score/i);
  });

  it('G1: blocks a missing topic and asks for review when the field is unconfirmed', () => {
    expect(gate(completeDraft({ intent: { topic: ' ', description: '' } }), 'G1')).toMatchObject({ status: 'blocked', remediation: { step: 'intent' } });
    expect(gate(completeDraft({ researchField: null }), 'G1')).toMatchObject({ status: 'needs_review', remediation: { step: 'field' } });
  });

  it('G2: blocks missing core components (unsure does not count) and points at the first missing step', () => {
    const draft = completeDraft();
    draft.picoc.context = [item('c1', 'Intermittent connectivity', { status: 'unsure' })];
    draft.picoc.outcome = [];
    expect(gate(draft, 'G2')).toMatchObject({ status: 'blocked', remediation: { step: 'context' } });
    expect(gate(draft, 'G2').reason).toContain('Context, Outcome');
  });

  it('G2: needs review when terms are unsure or flagged after an earlier step changed', () => {
    const draft = completeDraft();
    draft.picoc.intervention.push(item('i2', 'Staleness-aware weighting', { needsReview: true }));
    expect(gate(draft, 'G2')).toMatchObject({ status: 'needs_review', remediation: { step: 'intervention' } });
  });

  it('G4: only warns about breadth with heuristic wording', () => {
    const draft = completeDraft();
    draft.picoc.population = Array.from({ length: 7 }, (_, index) => item(`p${index}`, `Population ${index}`));
    const result = gate(draft, 'G4');
    expect(result.status).toBe('needs_review');
    expect(result.reason).toMatch(/may indicate/);
  });

  it('G6: N/A with a reason is fine for mapping/exploratory but not for comparative; comparative without anything needs review', () => {
    expect(gate(completeDraft({ reviewType: 'exploratory' }), 'G6').status).toBe('passed');
    expect(gate(completeDraft({ reviewType: 'comparative' }), 'G6').status).toBe('needs_review');
    const noComparator = completeDraft({ reviewType: 'comparative', comparisonNotApplicable: null });
    expect(gate(noComparator, 'G6')).toMatchObject({ status: 'needs_review', remediation: { step: 'comparison' } });
    noComparator.picoc.comparison = [item('cmp1', 'FedAvg')];
    expect(gate(noComparator, 'G6').status).toBe('passed');
  });
});

describe('PICOC draft schema (T-01 / T-10)', () => {
  it('rejects N/A combined with selected comparators and N/A without a reason', () => {
    const draft = completeDraft();
    draft.picoc.comparison = [item('cmp1', 'FedAvg')];
    expect(picocWizardDraftSchema.safeParse(draft).success).toBe(false);
    expect(picocWizardDraftSchema.safeParse(completeDraft({ comparisonNotApplicable: { reason: '  ' } })).success).toBe(false);
  });

  it('rejects duplicate terms and non-canonical OpenAlex IDs, and requires a classifier version for OpenAlex suggestions', () => {
    const duplicate = completeDraft();
    duplicate.picoc.population.push(item('p2', 'edge devices'));
    expect(picocWizardDraftSchema.safeParse(duplicate).success).toBe(false);
    expect(picocWizardDraftSchema.safeParse(completeDraft({ researchField: { ...field, topic: { id: 'T10', label: 'x' } } })).success).toBe(false);
    expect(picocWizardDraftSchema.safeParse(completeDraft({ researchField: { ...field, classifierVersion: null } })).success).toBe(false);
    expect(picocWizardDraftSchema.safeParse(completeDraft({ researchField: { ...field, source: 'manual_browse', classifierVersion: null, inputSnapshot: undefined } })).success).toBe(true);
  });
});

describe('decision log and server stamps (T-13)', () => {
  it('records selections, custom terms, deselections, field confirmation, N/A reason, and review type', () => {
    const before = completeDraft({ researchField: null, comparisonNotApplicable: null, reviewType: null });
    const after = completeDraft();
    after.picoc.population = [item('p2', 'IoT devices', { origin: 'user' })];
    after.picoc.intervention = [item('i1', 'Robust aggregation', { status: 'unsure' })];

    const events = diffDecisionEvents(before, after, 'owner-1', '2026-10-15T00:00:00.000Z', 3);
    const summary = events.map(({ action, component }) => [action, component]);
    expect(summary).toEqual(expect.arrayContaining([
      ['custom_item_added', 'population'],
      ['item_deselected', 'population'],
      ['item_marked_unsure', 'intervention'],
      ['field_confirmed', null],
      ['comparison_na_set', 'comparison'],
      ['review_type_changed', null],
    ]));
    expect(events.find((event) => event.action === 'comparison_na_set')?.reason).toBe('Mapping study without a baseline');
    expect(events.every((event) => event.actorId === 'owner-1' && event.revision === 3)).toBe(true);
    expect(events.find((event) => event.action === 'custom_item_added')?.source).toBe('user');
  });

  it('ignores client-supplied stamps and keeps existing stamps for unchanged decisions', () => {
    const before = stampDraft(null, completeDraft(), 'owner-1', '2026-10-01T00:00:00.000Z');
    const forged = completeDraft();
    forged.picoc.population = [item('p1', 'Edge devices', { selectedBy: 'someone-else', selectedAt: '2020-01-01T00:00:00.000Z' })];
    forged.picoc.outcome = [item('o2', 'Accuracy', { selectedBy: 'someone-else' })];
    const stamped = stampDraft(before, forged, 'owner-2', '2026-10-15T00:00:00.000Z');

    expect(stamped.picoc.population[0]).toMatchObject({ selectedBy: 'owner-1', selectedAt: '2026-10-01T00:00:00.000Z' });
    expect(stamped.picoc.outcome[0]).toMatchObject({ selectedBy: 'owner-2', selectedAt: '2026-10-15T00:00:00.000Z' });
    expect(stamped.researchField).toMatchObject({ confirmedBy: 'owner-1' });
  });
});

class MemoryStore implements PicocWizardStateStore {
  record: PicocWizardRecord | null = null;
  legacy: LegacyPicocProjection | undefined;
  eventDocs: DecisionEvent[][] = [];
  legacy: LegacyWizardSources = {};

  async get() { return this.record ? structuredClone(this.record) : null; }
  async getLegacySources() { return this.legacy; }
  async commit(_projectId: string, expectedRevision: number, build: (current: PicocWizardRecord | null) => { record: PicocWizardRecord; events: DecisionEvent[] }) {
    const currentRevision = this.record?.revision ?? 0;
    if (currentRevision !== expectedRevision) throw revisionConflict(expectedRevision, currentRevision);
    const { record, events, legacy } = build(this.record ? structuredClone(this.record) : null);
    this.legacy = legacy;
    this.record = record;
    if (events.length) this.eventDocs.unshift(events);
    return record;
  }
  async listEvents(_projectId: string, limit: number) { return this.eventDocs.slice(0, limit).flat(); }
  semantic: any = null;
  async getSemanticGates() { return this.semantic; }
  async saveSemanticGates(_projectId: string, record: any) { this.semantic = record; }
}

function setup() {
  const store = new MemoryStore();
  const service = new PicocWizardStateService(store, () => new Date('2026-10-15T10:00:00.000Z'));
  const app = express();
  app.use(express.json());
  app.use('/projects/:projectId/picoc-wizard', createPicocWizardStateRoutes(service));
  app.use(errorHandler);
  return { app, store };
}

describe('PICOC wizard state API', () => {
  it('returns an empty revision-0 draft for a new project', async () => {
    const { app } = setup();
    const response = await request(app).get('/projects/p1/picoc-wizard/state');
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ revision: 0, status: 'draft', initializedFrom: 'empty', currentStep: 'intent' });
    expect(response.body.data.qualityGate.find((result: any) => result.gateId === 'G1').status).toBe('blocked');
  });

  it('seeds the draft from legacy PICOC without failing on old projects', async () => {
    const { app, store } = setup();
    store.legacy = {
      aiSetupDetails: { researchTopic: 'Legacy topic', picoc: { population: 'Students', intervention: '', comparator: null, outcome: 'Learning gains', context: 'Universities' } },
    };
    const response = await request(app).get('/projects/p1/picoc-wizard/state');
    expect(response.body.data).toMatchObject({
      initializedFrom: 'legacy',
      intent: { topic: 'Legacy topic' },
      picoc: { population: [{ label: 'Students', origin: 'user', status: 'selected' }], intervention: [] },
    });

    store.legacy = { aiSetupDetails: { picoc: { population: 42 } } };
    expect((await request(app).get('/projects/p1/picoc-wizard/state')).body.data.initializedFrom).toBe('empty');
  });

  it('saves a draft even when gates are blocked, then resumes at the saved step with all selections', async () => {
    const { app } = setup();
    const draft = { ...emptyPicocWizardDraft(), currentStep: 'population', intent: { topic: 'Topic', description: '' } };
    draft.picoc.context = [item('c1', 'Intermittent connectivity')];

    const saved = await request(app).put('/projects/p1/picoc-wizard/state').send({ expectedRevision: 0, state: draft });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ revision: 1, updatedBy: 'owner-1', currentStep: 'population' });
    expect(saved.body.data.qualityGate.find((result: any) => result.gateId === 'G2').status).toBe('blocked');

    const resumed = await request(app).get('/projects/p1/picoc-wizard/state');
    expect(resumed.body.data).toMatchObject({ revision: 1, currentStep: 'population', picoc: { context: [{ label: 'Intermittent connectivity', selectedBy: 'owner-1' }] } });
  });

  it('rejects a stale revision with 409 instead of silently overwriting', async () => {
    const { app } = setup();
    await request(app).put('/projects/p1/picoc-wizard/state').send({ expectedRevision: 0, state: completeDraft() });
    const stale = await request(app).put('/projects/p1/picoc-wizard/state').set('x-user', 'owner-2').send({ expectedRevision: 0, state: emptyPicocWizardDraft() });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('PICOC_WIZARD_REVISION_CONFLICT');
  });

  it('rejects invalid state with a path-specific 400 and only lets the OWNER save', async () => {
    const { app } = setup();
    const bad = completeDraft();
    bad.picoc.comparison = [item('cmp1', 'FedAvg')];
    const invalid = await request(app).put('/projects/p1/picoc-wizard/state').send({ expectedRevision: 0, state: bad });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toMatchObject({ code: 'PICOC_WIZARD_INVALID_STATE' });
    expect(invalid.body.error.message).toContain('comparisonNotApplicable');

    const reviewer = await request(app).put('/projects/p1/picoc-wizard/state').set('x-role', 'REVIEWER').send({ expectedRevision: 0, state: completeDraft() });
    expect(reviewer.status).toBe(403);
  });

  it('never persists the title/abstract snapshot (retention policy pending) and exposes the decision log to the OWNER', async () => {
    const { app, store } = setup();
    const saved = await request(app).put('/projects/p1/picoc-wizard/state').send({ expectedRevision: 0, state: completeDraft() });
    expect(saved.status).toBe(200);
    expect(store.record!.researchField).toMatchObject({ topic: { id: field.topic.id }, classifierVersion: '2' });
    expect(store.record!.researchField!.inputSnapshot).toBeUndefined();
    expect(JSON.stringify(store.record)).not.toMatch(/Private title|Private abstract/);

    const owner = await request(app).get('/projects/p1/picoc-wizard/state');
    expect(owner.body.data.researchField.inputSnapshot).toBeUndefined();
    const reviewer = await request(app).get('/projects/p1/picoc-wizard/state').set('x-role', 'REVIEWER');
    expect(reviewer.body.data.researchField.topic.id).toBe(field.topic.id);

    const events = await request(app).get('/projects/p1/picoc-wizard/state/events');
    expect(events.body.data.events.map((event: DecisionEvent) => event.action)).toEqual(expect.arrayContaining(['item_selected', 'field_confirmed', 'comparison_na_set']));
    expect(JSON.stringify(events.body.data.events)).not.toMatch(/Private title|Private abstract/);
    expect((await request(app).get('/projects/p1/picoc-wizard/state/events').set('x-role', 'LECTURER')).status).toBe(403);
  });
});

describe('PICOC export/import (T-15)', () => {
  it('exports schema-versioned JSON with provenance, gate and decision log, and re-imports it unchanged', async () => {
    const { app } = setup();
    const draft = completeDraft();
    draft.keywords = [{ id: 'https://openalex.org/keywords/edge', label: 'Edge computing', origin: 'openalex', kept: true }];
    draft.picoc.population.push(item('p2', 'IoT gateways', { origin: 'user', synonyms: ['IoT hubs'] }));
    await request(app).put('/projects/p1/picoc-wizard/state').send({ expectedRevision: 0, state: draft });

    const exported = await request(app).get('/projects/p1/picoc-wizard/state/export?format=json');
    expect(exported.status).toBe(200);
    expect(exported.headers['content-disposition']).toContain('picoc-p1.json');
    expect(exported.body).toMatchObject({ schema_version: 'picoc-wizard/2', project_id: 'p1', picoc: { revision: 1 } });
    expect(exported.body.decision_log.length).toBeGreaterThan(0);
    expect(exported.body.picoc.qualityGate.map((gate: any) => gate.gateId)).toEqual(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7']);

    const { app: otherApp, store } = setup();
    const imported = await request(otherApp).post('/projects/p2/picoc-wizard/state/import').send({ expectedRevision: 0, document: exported.body });
    expect(imported.status).toBe(200);
    const strip = (record: PicocWizardRecord) => JSON.parse(JSON.stringify(record, (key, value) => (
      ['selectedBy', 'selectedAt', 'confirmedBy', 'confirmedAt', 'setBy', 'setAt', 'updatedAt', 'createdAt', 'qualityGateEvaluatedAt'].includes(key) ? undefined : value
    )));
    expect(strip(store.record!)).toEqual(strip(exported.body.picoc));
  });

  it('renders Markdown in P–I–C–O–C order with provenance and gate statuses, readable by members without private inputs', async () => {
    const { app } = setup();
    await request(app).put('/projects/p1/picoc-wizard/state').send({ expectedRevision: 0, state: completeDraft() });
    const markdown = await request(app).get('/projects/p1/picoc-wizard/state/export?format=md').set('x-role', 'REVIEWER');

    expect(markdown.status).toBe(200);
    expect(markdown.headers['content-type']).toContain('text/markdown');
    const text = markdown.text;
    const order = ['## Population', '## Intervention', '## Comparison', '## Outcome', '## Context'].map((heading) => text.indexOf(heading));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(text).toContain('- Edge devices — AI suggestion');
    expect(text).toContain('N/A — Mapping study without a baseline');
    expect(text).toContain('| G7 Search feasibility | Not Run |');
    expect(text).toContain('Physical Sciences → Computer Science → Artificial Intelligence → Federated learning (OpenAlex classifier v2)');
    expect(text).not.toContain('Private title');
  });

  it('rejects JSON export for non-owners and unknown import documents', async () => {
    const { app } = setup();
    expect((await request(app).get('/projects/p1/picoc-wizard/state/export').set('x-role', 'REVIEWER')).status).toBe(403);
    expect((await request(app).get('/projects/p1/picoc-wizard/state/export?format=pdf')).status).toBe(400);
    const badImport = await request(app).post('/projects/p1/picoc-wizard/state/import').send({ expectedRevision: 0, document: { schema_version: 'v0', picoc: {} } });
    expect(badImport.body.error.code).toBe('PICOC_WIZARD_INVALID_IMPORT');
  });
});

describe('legacy PICOC sync for later phases', () => {
  it('projects only selected terms; not-sure terms are skipped and Comparison N/A syncs as empty', () => {
    const draft = completeDraft();
    draft.picoc.population.push(item('p2', 'IoT gateways', { origin: 'user' }), item('p3', 'Drones', { status: 'unsure' }));
    expect(legacyPicocProjection(draft)).toEqual({
      protocolPico: {
        population: ['Edge devices', 'IoT gateways'],
        intervention: ['Robust aggregation'],
        comparison: [],
        outcome: ['Convergence'],
        context: ['Intermittent connectivity'],
      },
      setupPicoc: {
        population: 'Edge devices, IoT gateways',
        intervention: 'Robust aggregation',
        comparator: '',
        outcome: 'Convergence',
        context: 'Intermittent connectivity',
      },
    });

    const withComparator = completeDraft({ comparisonNotApplicable: null });
    withComparator.picoc.comparison = [item('c1', 'FedAvg')];
    expect(legacyPicocProjection(withComparator).protocolPico.comparison).toEqual(['FedAvg']);
  });

  it('syncs on every save through the state API', async () => {
    const { app, store } = setup();
    await request(app).put('/projects/p1/picoc-wizard/state').send({ expectedRevision: 0, state: completeDraft() });
    expect(store.legacy?.protocolPico.population).toEqual(['Edge devices']);
  });

  it('writes the legacy documents with merge in the same transaction, leaving their other fields intact', async () => {
    const writes: Array<{ path: string; data: any; options?: any }> = [];
    const ref = (path: string): any => ({
      path,
      collection: (name: string) => ({ doc: (id: string) => ref(`${path}/${name}/${id}`) }),
    });
    const firestore: any = {
      collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }),
      runTransaction: async (callback: any) => callback({
        get: async () => ({ exists: false, data: () => undefined }),
        set: (target: any, data: any, options?: any) => { writes.push({ path: target.path, data, options }); },
      }),
    };
    const service = new PicocWizardStateService(new FirestorePicocWizardStateStore(firestore), () => new Date('2026-10-15T10:00:00.000Z'));
    await service.save('p1', 'owner-1', { expectedRevision: 0, state: completeDraft() });

    const protocol = writes.find((write) => write.path === 'projects/p1/protocol/main');
    const setup = writes.find((write) => write.path === 'projects/p1/aiSetup/details');
    expect(protocol).toEqual({ path: 'projects/p1/protocol/main', data: { pico: expect.objectContaining({ population: ['Edge devices'] }) }, options: { merge: true } });
    expect(setup).toEqual({ path: 'projects/p1/aiSetup/details', data: { picoc: expect.objectContaining({ comparator: '' }) }, options: { merge: true } });
    expect(Object.keys(protocol!.data)).toEqual(['pico']);
    expect(Object.keys(setup!.data)).toEqual(['picoc']);
  });
});
