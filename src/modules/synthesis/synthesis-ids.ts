import { BadRequestError } from '../../shared/errors/app-error.js';

/**
 * The frontend refers to themes, evidence and findings by one id, without the project (for example
 * `DELETE /synthesis-execution/evidence/:id`). These ids therefore carry the project, so the server can
 * authorise the caller without scanning every project. Only the project id may contain the separator.
 */
const SEPARATOR = '__';
const PROCESS_PREFIX = 'sy_';
const REVIEW_PROCESS_PREFIX = 'rp_';

export const toProcessId = (projectId: string): string => `${PROCESS_PREFIX}${projectId}`;

export const projectIdFromProcessId = (processId: string): string => {
  const normalized = processId.trim();
  const prefix = [PROCESS_PREFIX, REVIEW_PROCESS_PREFIX].find((candidate) => normalized.startsWith(candidate));
  const projectId = prefix ? normalized.slice(prefix.length) : normalized;
  if (!projectId) {
    throw new BadRequestError(`"${processId}" is not a valid synthesis process id`, 'INVALID_SYNTHESIS_ID');
  }
  return projectId;
};

const join = (...parts: string[]): string => parts.join(SEPARATOR);

/** Splits off the last `count` segments; whatever precedes them is the project id. */
const splitTail = (id: string, count: number): { projectId: string; tail: string[] } => {
  const parts = id.split(SEPARATOR);
  const tail = parts.slice(-count);
  const projectId = parts.slice(0, -count).join(SEPARATOR);
  if (parts.length <= count || !projectId || tail.some((part) => !part)) {
    throw new BadRequestError(`"${id}" is not a valid synthesis id`, 'INVALID_SYNTHESIS_ID');
  }
  return { projectId, tail };
};

export const buildThemeId = (projectId: string, themeId: string): string => join(projectId, themeId);
export const parseThemeId = (id: string): { projectId: string; themeId: string } => {
  const { projectId, tail } = splitTail(id, 1);
  return { projectId, themeId: tail[0] };
};

export const buildEvidenceId = (projectId: string, themeId: string, evidenceId: string): string =>
  join(projectId, themeId, evidenceId);
export const parseEvidenceId = (id: string): { projectId: string; themeId: string; evidenceId: string } => {
  const { projectId, tail } = splitTail(id, 2);
  return { projectId, themeId: tail[0], evidenceId: tail[1] };
};

/** One finding per research question, so the question id is the finding's own id. */
export const buildFindingId = (projectId: string, researchQuestionId: string): string =>
  join(projectId, researchQuestionId);
export const parseFindingId = (id: string): { projectId: string; researchQuestionId: string } => {
  const { projectId, tail } = splitTail(id, 1);
  return { projectId, researchQuestionId: tail[0] };
};

/** A citable value is one field of one paper's consensus record. */
export const buildSourceValueId = (paperId: string, fieldId: string): string => join(paperId, fieldId);
