import { describe, expect, it } from 'vitest';
import { assertPhasePrerequisites, unmetPrerequisites } from '../src/shared/utils/phase-order.js';

const done = { status: 2 };

describe('review phase order', () => {
  it('unlocks Data Extraction and Quality Assessment together once Study Selection is completed', () => {
    const project = { studySelection: done };
    expect(unmetPrerequisites(project, 'dataExtraction')).toEqual([]);
    expect(unmetPrerequisites(project, 'qualityAssessment')).toEqual([]);
  });

  it('keeps both of them locked while Study Selection is not completed', () => {
    [{}, { studySelection: { status: 0 } }, { studySelection: { status: 1 } }].forEach((project) => {
      expect(unmetPrerequisites(project, 'dataExtraction')).toEqual(['studySelection']);
      expect(unmetPrerequisites(project, 'qualityAssessment')).toEqual(['studySelection']);
    });
  });

  it('does not make Quality Assessment wait for Data Extraction, or the other way round', () => {
    const project = { studySelection: done, dataExtraction: { status: 1 } };
    expect(unmetPrerequisites(project, 'qualityAssessment')).toEqual([]);
    expect(unmetPrerequisites({ studySelection: done, qualityAssessment: { status: 1 } }, 'dataExtraction')).toEqual([]);
  });

  it('keeps Synthesis locked until both Data Extraction and Quality Assessment are completed', () => {
    expect(unmetPrerequisites({ studySelection: done }, 'synthesis')).toEqual(['dataExtraction', 'qualityAssessment']);
    expect(unmetPrerequisites({ dataExtraction: done }, 'synthesis')).toEqual(['qualityAssessment']);
    expect(unmetPrerequisites({ qualityAssessment: done }, 'synthesis')).toEqual(['dataExtraction']);
    expect(unmetPrerequisites({ dataExtraction: done, qualityAssessment: done }, 'synthesis')).toEqual([]);
  });

  it('has no prerequisites for Study Selection', () => {
    expect(unmetPrerequisites({}, 'studySelection')).toEqual([]);
  });

  it('explains which phase to complete first', () => {
    expect(() => assertPhasePrerequisites({}, 'qualityAssessment')).toThrow(/Complete Study Selection before starting Quality Assessment/);
    expect(() => assertPhasePrerequisites({ dataExtraction: done }, 'synthesis')).toThrow(/Complete Quality Assessment before starting Synthesis/);
    expect(() => assertPhasePrerequisites({}, 'synthesis')).toThrow(/Data Extraction and Quality Assessment/);
    try {
      assertPhasePrerequisites({}, 'dataExtraction');
    } catch (error) {
      expect(error).toMatchObject({ statusCode: 409, code: 'PHASE_PREREQUISITE_NOT_MET' });
    }
  });
});
