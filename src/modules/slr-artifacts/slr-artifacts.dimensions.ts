import type { CorpusFieldRoleBinding, DimensionRef, FieldRole } from './slr-artifacts.types.js';
import { CorpusIndex, normalizeLabel } from './slr-artifacts.utils.js';

const SELECT_FIELD_TYPES = new Set([4, 5]);

export interface DimensionAssignment {
  categoryIds: string[];
  findingIds: string[];
  notReported: boolean;
}

/** A classification dimension with its categories and the category of every study. */
export interface ResolvedDimension {
  dimension_id: string;
  name: string;
  source: { kind: 'select_field' | 'text_field' | 'role'; field_ids: string[]; role: FieldRole | null };
  categories: Array<{ category_id: string; label: string }>;
  /** True when every category is declared by the template, so an empty category really has no study. */
  categoriesComplete: boolean;
  assign(studyId: string): DimensionAssignment;
}

const labelCategory = (label: string): string => `v:${normalizeLabel(label)}`;

function buildDimension(
  index: CorpusIndex,
  dimensionId: string,
  name: string,
  bindings: CorpusFieldRoleBinding[],
  source: ResolvedDimension['source'],
): ResolvedDimension {
  const fieldIds = [...new Set(bindings.map((binding) => binding.field_id))];
  // One select field keeps its option ids; anything else is categorized by its normalized label.
  const byOption = source.kind === 'select_field';
  const categories = new Map<string, string>();
  if (bindings.every((binding) => SELECT_FIELD_TYPES.has(binding.field_type))) {
    for (const binding of bindings) {
      for (const option of binding.options) {
        const id = byOption ? option.option_id : labelCategory(option.label);
        if (!categories.has(id)) categories.set(id, option.label);
      }
    }
  }
  const findingsOf = (studyId: string) =>
    index.studyFindings(studyId).filter((finding) => fieldIds.includes(finding.field_id));
  for (const study of index.synthesizedStudies()) {
    for (const finding of findingsOf(study.study_id)) {
      if (finding.is_not_reported) continue;
      if (byOption && finding.option_ids.length) {
        finding.option_ids.forEach((optionId, position) => {
          if (!categories.has(optionId)) categories.set(optionId, finding.values[position] ?? optionId);
        });
      } else {
        for (const value of finding.values) if (!categories.has(labelCategory(value))) categories.set(labelCategory(value), value);
      }
    }
  }
  return {
    dimension_id: dimensionId,
    name,
    source: { ...source, field_ids: fieldIds },
    categories: [...categories].map(([category_id, label]) => ({ category_id, label })),
    categoriesComplete: bindings.every((binding) => SELECT_FIELD_TYPES.has(binding.field_type)),
    assign(studyId) {
      const findings = findingsOf(studyId);
      const reported = findings.filter((finding) => !finding.is_not_reported);
      const categoryIds = reported.flatMap((finding) => (byOption && finding.option_ids.length
        ? finding.option_ids
        : finding.values.map(labelCategory)));
      return {
        categoryIds: [...new Set(categoryIds)],
        findingIds: findings.map((finding) => finding.finding_id),
        notReported: findings.length > 0 && reported.length === 0,
      };
    },
  };
}

/** Resolves a field or role reference to a dimension; `null` when the corpus has no such field. */
export function resolveDimension(index: CorpusIndex, ref: DimensionRef): ResolvedDimension | null {
  const bindings = index.corpus.field_roles;
  if ('field_id' in ref) {
    const matching = bindings.filter((binding) => binding.field_id === ref.field_id);
    if (!matching.length) return null;
    const isSelect = matching.every((binding) => SELECT_FIELD_TYPES.has(binding.field_type));
    return buildDimension(index, `field:${ref.field_id}`, matching[matching.length - 1].field_name, matching, {
      kind: isSelect ? 'select_field' : 'text_field',
      field_ids: [],
      role: matching[matching.length - 1].role,
    });
  }
  const matching = bindings.filter((binding) => binding.role === ref.role);
  if (!matching.length) return null;
  return buildDimension(index, `role:${ref.role}`, ref.role.replace(/_/g, ' '), matching, {
    kind: 'role', field_ids: [], role: ref.role,
  });
}

/** Every select field of the corpus is a classification dimension. */
export function selectFieldDimensions(index: CorpusIndex): ResolvedDimension[] {
  const fieldIds = [...new Set(index.corpus.field_roles
    .filter((binding) => SELECT_FIELD_TYPES.has(binding.field_type))
    .map((binding) => binding.field_id))];
  return fieldIds.flatMap((fieldId) => resolveDimension(index, { field_id: fieldId }) ?? []);
}
