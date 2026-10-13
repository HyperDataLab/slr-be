import { describe, expect, it } from 'vitest';
import {
  canManageTemplate,
  normalizeTemplate,
  sortTemplates,
  toTemplateDto,
  type QualityCriteriaTemplate,
} from '../src/modules/quality-assessment/quality-criteria-template.js';
import {
  createCriteriaTemplateSchema,
  updateCriteriaTemplateSchema,
} from '../src/modules/quality-assessment/quality.schemas.js';

const template = (overrides: Partial<QualityCriteriaTemplate> = {}): QualityCriteriaTemplate => ({
  id: 't1',
  name: 'Checklist',
  description: '',
  source: null,
  scope: 'USER',
  ownerId: 'owner-1',
  criteria: [{ question: 'Is the aim clear?', weight: 1 }],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('quality criteria template permissions', () => {
  it('lets the owner change a personal template, and nobody else except an admin', () => {
    expect(canManageTemplate(template(), { uid: 'owner-1', isAdmin: false })).toBe(true);
    expect(canManageTemplate(template(), { uid: 'someone', isAdmin: false })).toBe(false);
    expect(canManageTemplate(template(), { uid: 'admin', isAdmin: true })).toBe(true);
  });

  it('keeps system templates for administrators only', () => {
    const system = template({ scope: 'SYSTEM', ownerId: null });
    expect(canManageTemplate(system, { uid: 'owner-1', isAdmin: false })).toBe(false);
    expect(canManageTemplate(system, { uid: 'admin', isAdmin: true })).toBe(true);
  });
});

describe('quality criteria template shaping', () => {
  it('reads stored data defensively', () => {
    const normalized = normalizeTemplate('x', {
      name: 'N',
      scope: 'SYSTEM',
      criteria: [{ question: 'Q', weight: 0 }, { question: 'Q2', description: 'd', weight: 2 }],
    });

    expect(normalized.scope).toBe('SYSTEM');
    expect(normalized.source).toBeNull();
    expect(normalized.ownerId).toBeNull();
    expect(normalized.criteria).toEqual([{ question: 'Q', weight: 1 }, { question: 'Q2', description: 'd', weight: 2 }]);
  });

  it('treats anything that is not SYSTEM as a personal template', () => {
    expect(normalizeTemplate('x', { scope: 'weird' }).scope).toBe('USER');
  });

  it('lists system templates before personal ones, each sorted by name', () => {
    const sorted = sortTemplates([
      template({ id: 'u2', name: 'Zeta' }),
      template({ id: 's2', name: 'B system', scope: 'SYSTEM', ownerId: null }),
      template({ id: 'u1', name: 'Alpha' }),
      template({ id: 's1', name: 'A system', scope: 'SYSTEM', ownerId: null }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(['s1', 's2', 'u1', 'u2']);
  });

  it('tells the frontend whether the viewer may edit and hides internal ids', () => {
    const dto = toTemplateDto(template({ source: 'Some citation' }), { uid: 'owner-1', isAdmin: false });
    expect(dto).toMatchObject({ id: 't1', source: 'Some citation', scope: 'USER', canEdit: true });
    expect(dto.criteria[0]).toEqual({ question: 'Is the aim clear?', description: null, weight: 1 });
    expect(dto).not.toHaveProperty('ownerId');
  });
});

describe('quality criteria template requests', () => {
  const criteria = [{ question: 'Is the aim clear?' }];

  it('defaults to a personal template with weight 1', () => {
    const body = createCriteriaTemplateSchema.parse({ body: { name: 'Mine', criteria } }).body;
    expect(body.scope).toBe('USER');
    expect(body.criteria[0].weight).toBe(1);
    expect(body.description).toBe('');
  });

  it('needs a name and at least one question', () => {
    expect(() => createCriteriaTemplateSchema.parse({ body: { name: '  ', criteria } })).toThrow();
    expect(() => createCriteriaTemplateSchema.parse({ body: { name: 'Mine', criteria: [] } })).toThrow();
    expect(() => createCriteriaTemplateSchema.parse({ body: { name: 'Mine', criteria: [{ question: ' ' }] } })).toThrow();
  });

  it('does not let an update change the scope', () => {
    const parsed = updateCriteriaTemplateSchema.parse({
      params: { id: 't1' },
      body: { name: 'Renamed', scope: 'SYSTEM', criteria },
    });
    expect(parsed.body).not.toHaveProperty('scope');
  });
});
