import { ConflictError } from '../errors/app-error.js';

/**
 * Order of the review phases, as the frontend workflow enforces it: Data Extraction and Quality
 * Assessment both unlock when Study Selection is completed and run side by side, and Synthesis
 * unlocks once both of them are completed. Keep this in step with `derivePhaseStatus` in the FE.
 */
export type ProjectPhase = 'studySelection' | 'dataExtraction' | 'qualityAssessment' | 'synthesis';

const PREREQUISITES: Partial<Record<ProjectPhase, ProjectPhase[]>> = {
  dataExtraction: ['studySelection'],
  qualityAssessment: ['studySelection'],
  synthesis: ['dataExtraction', 'qualityAssessment'],
};

const PHASE_LABELS: Record<ProjectPhase, string> = {
  studySelection: 'Study Selection',
  dataExtraction: 'Data Extraction',
  qualityAssessment: 'Quality Assessment',
  synthesis: 'Synthesis',
};

const COMPLETED_STATUS = 2;

const isCompleted = (project: Record<string, any>, phase: ProjectPhase): boolean =>
  project[phase]?.status === COMPLETED_STATUS;

export const unmetPrerequisites = (project: Record<string, any>, phase: ProjectPhase): ProjectPhase[] =>
  (PREREQUISITES[phase] ?? []).filter((prerequisite) => !isCompleted(project, prerequisite));

/** Refuses to start a phase before the phases it depends on are completed. */
export const assertPhasePrerequisites = (project: Record<string, any>, phase: ProjectPhase): void => {
  const unmet = unmetPrerequisites(project, phase);
  if (unmet.length > 0) {
    const names = unmet.map((prerequisite) => PHASE_LABELS[prerequisite]).join(' and ');
    throw new ConflictError(
      `Complete ${names} before starting ${PHASE_LABELS[phase]}`,
      'PHASE_PREREQUISITE_NOT_MET',
    );
  }
};
