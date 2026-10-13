import { describe, expect, it } from 'vitest';
import {
  bulkQualityChecklistsSchema,
  bulkQualityCriteriaSchema,
  upsertQualityStrategySchema,
} from '../src/modules/quality-assessment/quality.schemas.js';
import {
  buildScopedId,
  hasCriteria,
  normalizeStrategy,
  projectIdFromProcessId,
  projectIdFromScopedId,
  resolveSingleProjectId,
  toStrategyDto,
} from '../src/modules/quality-assessment/quality-strategy.js';

describe('quality assessment strategy contract', () => {
  it('accepts the three-call payloads the frontend criteria modal sends', () => {
    expect(upsertQualityStrategySchema.parse({
      body: {
        qaStrategyId: null,
        qualityAssessmentProcessId: 'qa_project-1',
        description: 'Default Quality Assessment Strategy',
        checklists: [],
      },
    }).body.qaStrategyId).toBeNull();

    expect(bulkQualityChecklistsSchema.parse({
      body: [{ checklistId: null, qaStrategyId: 'project-1__strategy', name: 'Default Quality Checklist', criteria: [] }],
    }).body).toHaveLength(1);

    const criteria = bulkQualityCriteriaSchema.parse({
      body: [{ criterionId: null, checklistId: 'project-1__strategy__abc', question: 'Is there a clear statement of the aims?', weight: 1.0 }],
    }).body;
    expect(criteria[0].weight).toBe(1);
  });

  it('defaults criterion weight and rejects empty questions or non-positive weights', () => {
    const [criterion] = bulkQualityCriteriaSchema.parse({
      body: [{ criterionId: 'c1', checklistId: 'project-1__strategy__abc', question: 'Clear findings?' }],
    }).body;
    expect(criterion.weight).toBe(1);

    expect(() => bulkQualityCriteriaSchema.parse({
      body: [{ criterionId: null, checklistId: 'x__y', question: '   ' }],
    })).toThrow();
    expect(() => bulkQualityCriteriaSchema.parse({
      body: [{ criterionId: null, checklistId: 'x__y', question: 'Q', weight: 0 }],
    })).toThrow();
  });

  it('rejects empty request arrays', () => {
    expect(() => bulkQualityChecklistsSchema.parse({ body: [] })).toThrow();
    expect(() => bulkQualityCriteriaSchema.parse({ body: [] })).toThrow();
  });
});

describe('quality assessment scoped ids', () => {
  it('recovers the project id from strategy and checklist ids', () => {
    const strategyId = buildScopedId('project1', 'strategy');
    const checklistId = buildScopedId('project1', 'strategy', 'abc123');
    expect(projectIdFromScopedId(strategyId)).toBe('project1');
    expect(projectIdFromScopedId(checklistId)).toBe('project1');
  });

  it('rejects ids that carry no project scope', () => {
    expect(() => projectIdFromScopedId('qa_tpl_p1')).toThrow();
    expect(() => buildScopedId('bad__project', 'strategy')).toThrow();
  });

  it('refuses requests that mix projects', () => {
    expect(resolveSingleProjectId(['p1__strategy', 'p1__strategy__a'])).toBe('p1');
    expect(() => resolveSingleProjectId(['p1__strategy', 'p2__strategy'])).toThrow();
  });

  it('maps the frontend process id to a project id', () => {
    expect(projectIdFromProcessId('qa_hCa1ubS6AOMU5kNnUvSW')).toBe('hCa1ubS6AOMU5kNnUvSW');
    expect(() => projectIdFromProcessId('qa_')).toThrow();
  });
});

describe('quality assessment strategy normalization', () => {
  it('exposes the frontend shape for a checklist based strategy', () => {
    const strategy = normalizeStrategy('p1', 'p1__strategy', {
      description: 'Strategy',
      checklists: [{ id: 'p1__strategy__c1', name: 'Checklist', criteria: [{ id: 'k1', question: 'Q1', weight: 2 }] }],
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    expect(toStrategyDto(strategy)).toEqual({
      qaStrategyId: 'p1__strategy',
      qualityAssessmentProcessId: 'qa_p1',
      description: 'Strategy',
      checklists: [{
        checklistId: 'p1__strategy__c1',
        qaStrategyId: 'p1__strategy',
        name: 'Checklist',
        criteria: [{ criterionId: 'k1', checklistId: 'p1__strategy__c1', question: 'Q1', description: null, weight: 2 }],
      }],
    });
  });

  it('still reads templates written before checklists existed', () => {
    const strategy = normalizeStrategy('p1', 'qa_tpl_p1', {
      name: 'Legacy template',
      criteria: [{ id: 'qc1', question: 'Q', maxScore: 2, weight: 1 }],
    });

    expect(strategy.description).toBe('Legacy template');
    expect(strategy.checklists).toHaveLength(1);
    expect(strategy.checklists[0].criteria[0]).toEqual({ id: 'qc1', question: 'Q', weight: 1 });
  });

  it('reports whether any criteria exist', () => {
    const empty = normalizeStrategy('p1', 'p1__strategy', { description: '', checklists: [] });
    const withEmptyChecklist = normalizeStrategy('p1', 'p1__strategy', {
      checklists: [{ id: 'c', name: 'n', criteria: [] }],
    });
    const filled = normalizeStrategy('p1', 'p1__strategy', {
      checklists: [{ id: 'c', name: 'n', criteria: [{ id: 'k', question: 'Q' }] }],
    });

    expect(hasCriteria([])).toBe(false);
    expect(hasCriteria([empty, withEmptyChecklist])).toBe(false);
    expect(hasCriteria([filled])).toBe(true);
  });
});
