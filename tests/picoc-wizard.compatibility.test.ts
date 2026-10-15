import { describe, expect, it } from 'vitest';
import {
  mapLegacyWizardSources,
  mapWizardToLegacyProtocol,
  mapWizardToLegacySetupDetails,
} from '../src/modules/picoc-wizard/picoc-wizard.compatibility.js';

describe('PICOC Wizard legacy compatibility mapping', () => {
  it('prefers saved setup fields and maps each saved PICOC scalar as one term', () => {
    const mapped = mapLegacyWizardSources({
      aiSetupDetails: {
        researchTopic: 'Saved topic',
        researchObjective: 'Saved objective',
        domain: 'Saved domain',
        language: 'Vietnamese',
        picoc: {
          population: 'Adults, age 18+',
          intervention: 'Intervention A',
          comparator: '',
          outcome: 'Outcome A',
          context: 'Context A',
        },
        researchQuestions: [{ id: 'saved-rq', questionText: 'Saved question?' }],
      },
      protocolMain: {
        pico: { population: ['Protocol population'] },
        researchQuestions: [{ id: 'protocol-rq', question: 'Protocol question?' }],
      },
      project: { title: 'Project title', description: 'Project description', domain: 'Project domain' },
    });

    expect(mapped).toMatchObject({
      researchTopic: 'Saved topic',
      researchObjective: 'Saved objective',
      domain: 'Saved domain',
      language: 'Vietnamese',
      picoc: {
        population: ['Adults, age 18+'],
        intervention: ['Intervention A'],
        comparator: [],
        outcome: ['Outcome A'],
        context: ['Context A'],
      },
      researchQuestions: [{ id: 'saved-rq', questionText: 'Saved question?' }],
    });
  });

  it('falls back to project values and protocol arrays, including comparison and RQ aliases', () => {
    const mapped = mapLegacyWizardSources({
      protocolMain: {
        pico: {
          population: ['P1', 'P2'],
          intervention: ['I1'],
          comparison: ['C1', 'C2'],
          outcome: ['O1'],
          context: ['X1'],
        },
        researchQuestions: [
          { code: 'RQ7', question: 'Question from protocol?' },
          { question: 'Question without legacy ID?' },
        ],
      },
      project: { title: 'Project title', description: 'Project objective', domain: 'Project domain' },
    });

    expect(mapped).toMatchObject({
      researchTopic: 'Project title',
      researchObjective: 'Project objective',
      domain: 'Project domain',
      language: 'English',
      picoc: {
        population: ['P1', 'P2'],
        intervention: ['I1'],
        comparator: ['C1', 'C2'],
        outcome: ['O1'],
        context: ['X1'],
      },
      researchQuestions: [
        { id: 'RQ7', questionText: 'Question from protocol?' },
        { id: 'rq_2', questionText: 'Question without legacy ID?' },
      ],
    });
  });

  it('treats a present empty saved PICOC object and empty question list as authoritative', () => {
    const mapped = mapLegacyWizardSources({
      aiSetupDetails: { picoc: {}, researchQuestions: [] },
      protocolMain: {
        pico: { population: ['Must not fall back'] },
        researchQuestions: [{ id: 'protocol-rq', question: 'Must not fall back?' }],
      },
    });

    expect(mapped.picoc).toEqual({
      population: [],
      intervention: [],
      comparator: [],
      outcome: [],
      context: [],
    });
    expect(mapped.researchQuestions).toEqual([]);
  });

  it('uses the protocol fallback when saved PICOC or questions are nullish, and preserves blank questions', () => {
    const mapped = mapLegacyWizardSources({
      aiSetupDetails: { picoc: null, researchQuestions: null },
      protocolMain: {
        pico: { population: 'Legacy scalar', comparison: [''] },
        researchQuestions: [{ questionText: '' }, {}],
      },
    });

    expect(mapped.picoc.population).toEqual(['Legacy scalar']);
    expect(mapped.picoc.comparator).toEqual(['']);
    expect(mapped.researchQuestions).toEqual([
      { id: 'rq_1', questionText: '' },
      { id: 'rq_2', questionText: '' },
    ]);
  });

  it('creates the exact existing setup and protocol write projections', () => {
    const wizard = mapLegacyWizardSources({
      aiSetupDetails: {
        researchTopic: 'Topic',
        researchObjective: 'Objective',
        domain: 'Domain',
        language: 'English',
        picoc: {
          population: 'P1, P2',
          intervention: 'I1',
          comparator: '',
          outcome: 'O1',
          context: 'X1',
        },
        researchQuestions: [{ id: 'rq-1', questionText: 'Question?' }],
      },
    });

    expect(mapWizardToLegacySetupDetails(wizard)).toEqual({
      researchTopic: 'Topic',
      researchObjective: 'Objective',
      domain: 'Domain',
      language: 'English',
      picoc: {
        population: 'P1, P2',
        intervention: 'I1',
        comparator: '',
        outcome: 'O1',
        context: 'X1',
      },
      researchQuestions: [{ id: 'rq-1', questionText: 'Question?' }],
    });

    expect(mapWizardToLegacyProtocol(wizard)).toEqual({
      pico: {
        population: ['P1, P2'],
        intervention: ['I1'],
        comparison: [],
        outcome: ['O1'],
        context: ['X1'],
      },
      researchQuestions: [{
        id: 'rq-1',
        code: 'RQ1',
        question: 'Question?',
        rationale: '',
      }],
    });
  });

  it('does not silently accept malformed legacy PICOC or research-question collections', () => {
    expect(() => mapLegacyWizardSources({
      aiSetupDetails: { picoc: { population: 3 } },
    })).toThrow('Legacy PICOC field population');

    expect(() => mapLegacyWizardSources({
      protocolMain: { researchQuestions: {} },
    })).toThrow('Legacy researchQuestions must be an array');
  });
});
