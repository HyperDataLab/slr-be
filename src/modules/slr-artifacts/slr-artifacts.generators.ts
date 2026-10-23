import { LabelGroups } from './slr-artifacts.grouping.js';
import { artifactBase, type GenerationContext } from './slr-artifacts.context.js';
import { resolveDimension, selectFieldDimensions, type ResolvedDimension } from './slr-artifacts.dimensions.js';
import type {
  A1Artifact,
  A1Row,
  A2Artifact,
  A2Dimension,
  A2Distribution,
  A2TaxonomyNode,
  A4Artifact,
  A4CertaintyEntry,
  A4StudyAssessment,
  A5Artifact,
  A5Group,
  A5Row,
  A6Artifact,
  A6Edge,
  A6Node,
  A6Row,
  A8Artifact,
  A8Axis,
  A8Cell,
  CorpusStudy,
  DimensionRef,
  FieldRole,
} from './slr-artifacts.types.js';
import { citationOf, finiteNumber, normalizeLabel, toFindingRef, unique, uniqueSorted } from './slr-artifacts.utils.js';

// A8 ------------------------------------------------------------------------------------------------

/** Default axes: intervention x outcome when mapped, otherwise the first two select fields. */
function defaultGapAxes(context: GenerationContext): { rows: DimensionRef; columns: DimensionRef } | null {
  const has = (role: FieldRole) => context.index.corpus.field_roles.some((binding) => binding.role === role);
  if (has('intervention') && has('outcome')) return { rows: { role: 'intervention' }, columns: { role: 'outcome' } };
  const selects = selectFieldDimensions(context.index);
  if (selects.length >= 2) {
    return { rows: { field_id: selects[0].source.field_ids[0] }, columns: { field_id: selects[1].source.field_ids[0] } };
  }
  return null;
}

const toAxis = (dimension: ResolvedDimension): A8Axis => ({
  dimension: { name: dimension.name, field_ids: dimension.source.field_ids, role: dimension.source.role },
  categories: dimension.categories,
  categories_complete: dimension.categoriesComplete,
});

export function buildA8(context: GenerationContext): A8Artifact {
  const { index, options } = context;
  const axes = options.gapMap ?? defaultGapAxes(context);
  const rowDimension = axes ? resolveDimension(index, axes.rows) : null;
  const columnDimension = axes ? resolveDimension(index, axes.columns) : null;
  const threshold = options.sparseThreshold;
  const limitations = [
    `A cell is sparse when it has 1 to ${threshold} studies and empty when it has none.`,
    'Quality indicators count the A4 verdicts of the studies in a cell; they are not certainty ratings.',
  ];
  const base = artifactBase(context, 'A8', { name: 'a8-evidence-gap-map', limitations, related: ['A2', 'A4', 'A9'] });
  if (!rowDimension || !columnDimension) {
    limitations.push('The gap map needs two dimensions (default: fields mapped to intervention and outcome, or two select fields); they could not be resolved.');
    return { ...base, rows: null, columns: null, cells: [], sparse_threshold: threshold, summary: { empty: 0, sparse: 0, covered: 0 } };
  }
  if (!rowDimension.categoriesComplete || !columnDimension.categoriesComplete) {
    limitations.push('At least one axis is free text, so its categories are only the observed values; combinations nobody reported cannot appear.');
  }

  const studies = index.synthesizedStudies();
  const rowsOf = new Map(studies.map((study) => [study.study_id, rowDimension.assign(study.study_id).categoryIds]));
  const columnsOf = new Map(studies.map((study) => [study.study_id, columnDimension.assign(study.study_id).categoryIds]));
  const cells: A8Cell[] = rowDimension.categories.flatMap((row) => columnDimension.categories.map((column) => {
    const studyIds = studies
      .filter((study) => rowsOf.get(study.study_id)!.includes(row.category_id) && columnsOf.get(study.study_id)!.includes(column.category_id))
      .map((study) => study.study_id);
    const decisions = studyIds.map((studyId) => index.quality.get(studyId)?.final_decision ?? null);
    return {
      cell_id: `C:${row.category_id}|${column.category_id}`,
      row_category_id: row.category_id,
      column_category_id: column.category_id,
      study_count: studyIds.length,
      study_ids: studyIds,
      quality: {
        high: decisions.filter((decision) => decision === 'HIGH').length,
        low: decisions.filter((decision) => decision === 'LOW').length,
        unresolved_or_not_assessed: decisions.filter((decision) => decision === null).length,
      },
      status: studyIds.length === 0 ? 'empty' : studyIds.length <= threshold ? 'sparse' : 'covered',
    };
  }));
  const tally = (status: A8Cell['status']) => cells.filter((cell) => cell.status === status).length;
  return {
    ...base,
    rows: toAxis(rowDimension),
    columns: toAxis(columnDimension),
    cells,
    sparse_threshold: threshold,
    summary: { empty: tally('empty'), sparse: tally('sparse'), covered: tally('covered') },
  };
}

/** Distinct values of a role across studies, used by the analysis artifacts. */
export const roleLabels = (context: GenerationContext, studyIds: string[], role: FieldRole): string[] =>
  unique(studyIds.flatMap((studyId) => context.index.reportedFindings(studyId, [role]).flatMap((finding) => finding.values)));

export { buildA1 } from './slr-artifacts.a1.builder.js';

export { buildA2 } from './slr-artifacts.a2.builder.js';

export { buildA4 } from './slr-artifacts.a4.builder.js';

export { buildA5 } from './slr-artifacts.a5.builder.js';

export { buildA6 } from './slr-artifacts.a6.builder.js';
