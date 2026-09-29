import { describe, expect, it } from 'vitest';
import { createStudySelectionChecklistTemplateSchema } from '../src/modules/study-selection/checklist-template.schemas.js';

describe('study selection checklist template contract', () => {
  it('accepts the document structure produced by the frontend editor', () => {
    const parsed = createStudySelectionChecklistTemplateSchema.parse({
      params: { projectId: 'project-1' },
      body: {
        name: 'Title & Abstract Screening Eligibility Criteria',
        description: 'Review each paper against the criteria.',
        sections: [
          {
            title: 'Inclusion Criteria',
            description: 'Include eligible studies.',
            order: 0,
            items: [{ text: 'The study evaluates Generative AI tools.', order: 0 }],
          },
        ],
      },
    });

    expect(parsed.body.sections[0].items[0].text).toBe('The study evaluates Generative AI tools.');
  });

  it('rejects templates without at least one criteria item per section', () => {
    expect(() => createStudySelectionChecklistTemplateSchema.parse({
      params: { projectId: 'project-1' },
      body: {
        name: 'Invalid template',
        description: '',
        sections: [{ title: 'Inclusion Criteria', description: '', order: 0, items: [] }],
      },
    })).toThrow();
  });
});
