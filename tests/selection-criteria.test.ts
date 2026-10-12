import { describe, expect, it } from 'vitest';
import { flattenCriteriaGroups } from '../src/modules/study-selection/selection-criteria.service.js';

describe('selection criteria protocol mapping', () => {
  it('normalizes, de-duplicates, and keeps deterministic criterion IDs', () => {
    const first = flattenCriteriaGroups([
      {
        description: 'Scope',
        inclusionCriteria: ['  Addresses the research question  ', 'Addresses the research question'],
        exclusionCriteria: ['  Non-English publication '],
      },
      {
        description: 'Methods',
        inclusionCriteria: ['Reports empirical evidence'],
        exclusionCriteria: ['non-English publication'],
      },
    ]);
    const second = flattenCriteriaGroups([
      {
        description: 'Different group',
        inclusionCriteria: ['Addresses the research question'],
        exclusionCriteria: ['Non-English publication'],
      },
    ]);

    expect(first.inclusionCriteria).toHaveLength(2);
    expect(first.exclusionCriteria).toHaveLength(1);
    expect(first.inclusionCriteria[0]).toMatchObject({
      code: 'IC1',
      description: 'Addresses the research question',
    });
    expect(first.exclusionCriteria[0]).toMatchObject({
      code: 'EC1',
      description: 'Non-English publication',
    });
    expect(second.inclusionCriteria[0].id).toBe(first.inclusionCriteria[0].id);
    expect(second.exclusionCriteria[0].id).toBe(first.exclusionCriteria[0].id);
  });
});
