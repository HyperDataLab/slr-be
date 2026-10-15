import { describe, expect, it } from 'vitest';
import {
  PICOC_WIZARD_MAX_SERIALIZED_BYTES,
  picocWizardDataSchema,
} from '../src/modules/picoc-wizard/picoc-wizard.schemas.js';

const validData = () => ({
  schemaVersion: 1,
  researchTopic: '',
  researchObjective: '',
  domain: '',
  language: 'English',
  picoc: {
    population: [],
    intervention: [],
    comparator: [],
    outcome: [],
    context: [],
  },
  researchQuestions: [],
});

describe('PICOC Wizard canonical data schema', () => {
  it('accepts the confirmed empty draft shape and explicit clear values', () => {
    expect(picocWizardDataSchema.parse(validData())).toEqual(validData());
  });

  it('requires every confirmed PICOC component and rejects unknown root or nested fields', () => {
    const missingComponent = validData();
    delete (missingComponent.picoc as Record<string, unknown>).context;
    expect(picocWizardDataSchema.safeParse(missingComponent).success).toBe(false);

    const withRootQuestionType = { ...validData(), questionType: 'Effectiveness' };
    expect(picocWizardDataSchema.safeParse(withRootQuestionType).success).toBe(false);

    const withNestedPicocField = {
      ...validData(),
      picoc: { ...validData().picoc, questionType: 'Effectiveness' },
    };
    expect(picocWizardDataSchema.safeParse(withNestedPicocField).success).toBe(false);

    const withQuestionType = {
      ...validData(),
      researchQuestions: [{ id: 'rq-1', questionText: 'Question?', questionType: 'Effectiveness' }],
    };
    expect(picocWizardDataSchema.safeParse(withQuestionType).success).toBe(false);
  });

  it('rejects omitted required fields and null where canonical values must be strings or arrays', () => {
    const { language: _language, ...withoutLanguage } = validData();
    expect(picocWizardDataSchema.safeParse(withoutLanguage).success).toBe(false);

    expect(picocWizardDataSchema.safeParse({
      ...validData(),
      researchTopic: null,
    }).success).toBe(false);

    expect(picocWizardDataSchema.safeParse({
      ...validData(),
      picoc: { ...validData().picoc, population: null },
    }).success).toBe(false);
  });

  it('bounds strings, term counts, question counts, and question text', () => {
    expect(picocWizardDataSchema.safeParse({
      ...validData(),
      researchTopic: 'x'.repeat(201),
    }).success).toBe(false);

    expect(picocWizardDataSchema.safeParse({
      ...validData(),
      picoc: { ...validData().picoc, population: ['x'.repeat(501)] },
    }).success).toBe(false);

    expect(picocWizardDataSchema.safeParse({
      ...validData(),
      picoc: { ...validData().picoc, population: Array(51).fill('term') },
    }).success).toBe(false);

    expect(picocWizardDataSchema.safeParse({
      ...validData(),
      researchQuestions: Array(101).fill({ id: 'rq', questionText: 'question' }),
    }).success).toBe(false);

    expect(picocWizardDataSchema.safeParse({
      ...validData(),
      researchQuestions: [{ id: 'rq', questionText: 'x'.repeat(1001) }],
    }).success).toBe(false);
  });

  it('bounds the serialized Firestore document size after JSON escaping', () => {
    const controlCharacters = '\u0000'.repeat(1000);
    const tooLarge = {
      ...validData(),
      picoc: {
        population: Array(50).fill('\u0000'.repeat(500)),
        intervention: Array(50).fill('\u0000'.repeat(500)),
        comparator: Array(50).fill('\u0000'.repeat(500)),
        outcome: Array(50).fill('\u0000'.repeat(500)),
        context: Array(50).fill('\u0000'.repeat(500)),
      },
      researchQuestions: Array(100).fill({ id: 'rq', questionText: controlCharacters }),
    };

    expect(picocWizardDataSchema.safeParse(tooLarge).success).toBe(false);
    expect(PICOC_WIZARD_MAX_SERIALIZED_BYTES).toBeLessThan(1024 * 1024);
  });

  it('preserves legacy blank question text while an empty list clears all questions', () => {
    expect(picocWizardDataSchema.parse({
      ...validData(),
      researchQuestions: [{ id: 'rq-1', questionText: '' }],
    }).researchQuestions).toEqual([{ id: 'rq-1', questionText: '' }]);
    expect(picocWizardDataSchema.parse({ ...validData(), researchQuestions: [] }).researchQuestions).toEqual([]);
  });
});
