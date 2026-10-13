import type { DocumentReference } from 'firebase-admin/firestore';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';

export const QA_NOT_STARTED_STATUS = 0;
export const QA_IN_PROGRESS_STATUS = 1;
export const QA_COMPLETED_STATUS = 2;

export const qaStatusOf = (project: Record<string, any>): number => {
  const status = project.qualityAssessment?.status;
  return typeof status === 'number' ? status : QA_NOT_STARTED_STATUS;
};

interface OpenProjectOptions {
  /** Scoring and resolving only make sense while the phase is running. */
  requireStarted?: boolean;
}

/**
 * Loads the project for a change to Quality Assessment. Completed phases are read-only (reopen first),
 * and with `requireStarted` the phase must also have been started.
 */
export const loadOpenProject = async (
  projectRef: DocumentReference,
  action: string,
  options: OpenProjectOptions = {},
): Promise<Record<string, any>> => {
  const project = await projectRef.get();
  if (!project.exists) {
    throw new NotFoundError(`Project with ID ${projectRef.id} not found`);
  }

  const data = project.data() ?? {};
  const status = qaStatusOf(data);
  if (status === QA_COMPLETED_STATUS) {
    throw new ConflictError(`Quality assessment is completed; reopen the phase to ${action}`, 'QA_COMPLETED');
  }
  if (options.requireStarted && status !== QA_IN_PROGRESS_STATUS) {
    throw new ConflictError(`Start the quality assessment phase before you ${action}`, 'QA_NOT_STARTED');
  }
  return data;
};
