import { describe, expect, it } from 'vitest';
import { parseOsfRegistration } from '../src/modules/projects/osf-registration.parser.js';

describe('OSF registration parser', () => {
  it('scans sections and maps protocol fields without inventing PICO values', () => {
    const registration = parseOsfRegistration(`
**[GSRRF-1] Title**
Example review

**[GSRRF-3] Subjects**
Computer Science

**[GSRRF-10] Background**
Review background.

**[GSRRF-11] Primary research question(s)**
- RQ1: What works?

**[GSRRF-14] Dependent variable(s) / outcome(s) / main variables**
Observed outcomes.

**[GSRRF-15] Independent variable(s) / intervention(s) / treatment(s)**
Interventions.

**[GSRRF-16] Additional variable(s) / covariate(s)**
Study context.

**[GSRRF-24] Inclusion and exclusion criteria**
- I1 Include primary studies.
- E1 Exclude surveys.

**[GSRRF-43] Entities to extract**
- Title

**[GSRRF-55] Quality assessment**
- QA1 Quality criterion
`);

    expect(registration.title).toBe('Example review');
    expect(registration.primaryResearchQuestions).toEqual(['RQ1: What works?']);
    expect(registration.inclusionCriteria).toEqual([
      { id: 'I1', description: 'Include primary studies.' },
    ]);
    expect(registration.exclusionCriteria).toEqual([
      { id: 'E1', description: 'Exclude surveys.' },
    ]);
    expect(registration.pico).toEqual({
      population: [],
      intervention: ['Interventions.'],
      comparison: [],
      outcome: ['Observed outcomes.'],
      context: ['Study context.'],
    });
    expect(registration.sections).toHaveLength(10);
    expect(registration.missingSectionIds).toContain('GSRRF-2');
  });

  it('reports author completion placeholders by section', () => {
    const registration = parseOsfRegistration(`
**[GSRRF-1] Title**
Example review

**[GSRRF-2] Contributors**
Affiliation: AUTHOR TO COMPLETE.
`);

    expect(registration.authorCompletionSectionIds).toEqual(['GSRRF-2']);
  });
});
