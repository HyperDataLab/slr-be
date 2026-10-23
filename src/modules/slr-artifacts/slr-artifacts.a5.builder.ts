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


// A5 ------------------------------------------------------------------------------------------------

function a5Row(context: GenerationContext, studyId: string): A5Row {
  const refs = (roles: FieldRole[]) => context.index.reportedFindings(studyId, roles).map(toFindingRef);
  return {
    study_id: studyId,
    population_context: refs(['population_context']),
    context: refs(['context']),
    intervention: refs(['intervention']),
    comparator: refs(['comparator']),
    implementation_conditions: refs(['implementation_condition']),
    outcomes: refs(['outcome']),
    findings: refs(['finding', 'conclusion']),
    limitations: refs(['limitation']),
  };
}


export function buildA5(context: GenerationContext): A5Artifact {
  const { index, options } = context;
  const groupBy = options.contextGroupBy;
  const groups = new LabelGroups<string>();
  const ungrouped: string[] = [];
  for (const study of index.synthesizedStudies()) {
    const labels = index.reportedFindings(study.study_id, [groupBy]).flatMap((finding) => finding.values);
    if (!labels.length) ungrouped.push(study.study_id);
    labels.forEach((label) => groups.add(label, study.study_id));
  }
  const labelsOf = (refs: Array<{ text: string }>) => uniqueSorted(refs.map((ref) => ref.text));
  const result: A5Group[] = groups.entries().map(({ key, label, items }) => {
    const rows = uniqueSorted(items).map((studyId) => a5Row(context, studyId));
    return {
      group_id: `G:${groupBy}:${key}`,
      label,
      study_ids: rows.map((row) => row.study_id),
      rows,
      boundary_conditions: {
        basis: 'observed_scope',
        observed_populations: labelsOf(rows.flatMap((row) => row.population_context)),
        observed_contexts: labelsOf(rows.flatMap((row) => row.context)),
        observed_interventions: labelsOf(rows.flatMap((row) => row.intervention)),
        reported_limitations: rows.flatMap((row) => row.limitations),
      },
    };
  });
  const limitations = [
    `Studies are grouped by their reported ${groupBy.replace(/_/g, ' ')} values; free-text values group only when their normalized text is identical.`,
    'Boundary conditions are the observed scope of the grouped studies (populations, contexts, interventions) and their reported limitations, not a tested moderator analysis.',
    'Values are combined per study; rows of matrix sections are not aligned across fields.',
  ];
  if (!result.length) limitations.push(`No study reports a value for a field mapped to ${groupBy}.`);
  return {
    ...artifactBase(context, 'A5', { name: 'a5-context-conditions-outcomes', limitations, related: ['A1', 'A6', 'A8'] }),
    group_by: groupBy,
    groups: result,
    ungrouped_study_ids: ungrouped,
  };
}