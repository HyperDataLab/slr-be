import { BadRequestError } from '../../shared/errors/app-error.js';
import { stripPhaseProcessPrefix } from '../../shared/utils/process-id.js';
import type {
  QualityChecklist,
  QualityChecklistDto,
  QualityCriterion,
  QualityCriterionDto,
  QualityStrategy,
  QualityStrategyDto,
} from './quality.types.js';

/**
 * Checklist and criteria requests carry no project id, so every id we hand out is prefixed with
 * its project: `<projectId>__<strategy>[__<checklist>]`. This lets the API authorize a request
 * from the id alone, without scanning other projects.
 */
const SCOPE_SEPARATOR = '__';

export const buildScopedId = (projectId: string, ...parts: string[]): string => {
  if (!projectId || projectId.includes(SCOPE_SEPARATOR)) {
    throw new BadRequestError('Project id cannot be used to build a scoped id', 'INVALID_PROJECT_ID');
  }
  return [projectId, ...parts].join(SCOPE_SEPARATOR);
};

export const projectIdFromScopedId = (id: string): string => {
  const index = id.indexOf(SCOPE_SEPARATOR);
  if (index <= 0) {
    throw new BadRequestError(`"${id}" is not a valid quality assessment id`, 'INVALID_QA_ID');
  }
  return id.slice(0, index);
};

/** All ids in one request must belong to the same project. */
export const resolveSingleProjectId = (scopedIds: string[]): string => {
  const projectIds = new Set(scopedIds.map(projectIdFromScopedId));
  if (projectIds.size !== 1) {
    throw new BadRequestError('All items in one request must belong to the same project', 'MIXED_PROJECTS');
  }
  return [...projectIds][0];
};

export const projectIdFromProcessId = (processId: string): string => {
  const projectId = stripPhaseProcessPrefix(processId.trim());
  if (!projectId) {
    throw new BadRequestError('Quality assessment process id is required', 'INVALID_PROCESS_ID');
  }
  return projectId;
};

export const toProcessId = (projectId: string): string => `qa_${projectId}`;

const toWeight = (value: unknown): number => {
  const weight = Number(value);
  return Number.isFinite(weight) && weight > 0 ? weight : 1;
};

const normalizeCriterion = (raw: Record<string, unknown>): QualityCriterion => ({
  id: String(raw.id ?? ''),
  question: String(raw.question ?? ''),
  ...(raw.description ? { description: String(raw.description) } : {}),
  weight: toWeight(raw.weight),
});

/**
 * Reads a stored strategy. Documents written before checklists existed hold a flat `criteria`
 * array and a `name`; they are exposed as a single checklist so old projects keep rendering.
 */
export const normalizeStrategy = (
  projectId: string,
  id: string,
  data: Record<string, unknown>,
): QualityStrategy => {
  const checklists: QualityChecklist[] = Array.isArray(data.checklists)
    ? data.checklists.map((checklist: Record<string, unknown>) => ({
      id: String(checklist.id ?? ''),
      name: String(checklist.name ?? ''),
      criteria: (Array.isArray(checklist.criteria) ? checklist.criteria : []).map(normalizeCriterion),
    }))
    : [{
      id: `${id}${SCOPE_SEPARATOR}checklist`,
      name: String(data.name || 'Criteria'),
      criteria: (Array.isArray(data.criteria) ? data.criteria : []).map(normalizeCriterion),
    }];

  const createdAt = String(data.createdAt ?? '');
  return {
    id,
    projectId,
    description: String(data.description ?? data.name ?? ''),
    checklists,
    createdAt,
    updatedAt: String(data.updatedAt ?? createdAt),
    ...(data.createdBy ? { createdBy: String(data.createdBy) } : {}),
  };
};

export const toCriterionDto = (checklistId: string, criterion: QualityCriterion): QualityCriterionDto => ({
  criterionId: criterion.id,
  checklistId,
  question: criterion.question,
  description: criterion.description ?? null,
  weight: criterion.weight,
});

export const toChecklistDto = (strategyId: string, checklist: QualityChecklist): QualityChecklistDto => ({
  checklistId: checklist.id,
  qaStrategyId: strategyId,
  name: checklist.name,
  criteria: checklist.criteria.map((criterion) => toCriterionDto(checklist.id, criterion)),
});

export const toStrategyDto = (strategy: QualityStrategy): QualityStrategyDto => ({
  qaStrategyId: strategy.id,
  qualityAssessmentProcessId: toProcessId(strategy.projectId),
  description: strategy.description,
  checklists: strategy.checklists.map((checklist) => toChecklistDto(strategy.id, checklist)),
});

export const hasCriteria = (strategies: QualityStrategy[]): boolean =>
  strategies.some((strategy) => strategy.checklists.some((checklist) => checklist.criteria.length > 0));
