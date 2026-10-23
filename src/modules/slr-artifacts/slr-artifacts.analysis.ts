import { artifactBase, type GenerationContext } from './slr-artifacts.context.js';
import type {
  A1Artifact,
  A3Artifact,
  A3InformationNode,
  A4Artifact,
  A7Artifact,
  A7Entry,
  A8Artifact,
  A9Artifact,
  A9Item,
  ComparabilityValue,
} from './slr-artifacts.types.js';
import { COMPARABILITY_ROLES, compareStudyGroups, normalizeLabel, unique, uniqueSorted } from './slr-artifacts.utils.js';

type Comparability = NonNullable<A7Entry['comparability']>;

// A9 ------------------------------------------------------------------------------------------------

const PRIORITY_ORDER: Record<A9Item['priority'], number> = { high: 0, medium: 1, low: 2 };
const GAP_ORDER: Record<A9Item['gap']['gap_type'], number> = {
  unverified_contradiction: 0, empty_cell: 1, single_study_claim: 2, low_quality_evidence: 3, sparse_cell: 4,
};
const FEASIBILITY_NOTE = 'Feasibility (resources, data access, ethics) is not assessed automatically; the review team must judge it.';

export function buildA9(context: GenerationContext, related: { a1: A1Artifact; a4: A4Artifact; a7: A7Artifact; a8: A8Artifact }): A9Artifact {
  const { a1, a4, a7, a8 } = related;
  const items: Omit<A9Item, 'agenda_item_id' | 'rank'>[] = [];

  if (a8.rows && a8.columns) {
    const rowLabel = new Map(a8.rows.categories.map((category) => [category.category_id, category.label]));
    const columnLabel = new Map(a8.columns.categories.map((category) => [category.category_id, category.label]));
    const rowTotal = (id: string) => uniqueSorted(a8.cells.filter((cell) => cell.row_category_id === id).flatMap((cell) => cell.study_ids)).length;
    const columnTotal = (id: string) => uniqueSorted(a8.cells.filter((cell) => cell.column_category_id === id).flatMap((cell) => cell.study_ids)).length;
    const rowName = a8.rows.dimension.name;
    const columnName = a8.columns.dimension.name;
    for (const cell of a8.cells) {
      if (cell.status === 'covered') continue;
      const row = rowLabel.get(cell.row_category_id)!;
      const column = columnLabel.get(cell.column_category_id)!;
      const indicators = { row_studies: rowTotal(cell.row_category_id), column_studies: columnTotal(cell.column_category_id), cell_studies: cell.study_count };
      if (cell.status === 'empty') {
        const wellStudied = indicators.row_studies >= 2 && indicators.column_studies >= 2;
        items.push({
          gap: {
            gap_type: 'empty_cell',
            description: `No included study addresses ${rowName} "${row}" together with ${columnName} "${column}".`,
            source_refs: [{ artifact_type: 'A8', ref_id: cell.cell_id }],
          },
          proposed_question: { text: `What is the evidence on ${columnName} "${column}" for ${rowName} "${row}"?`, origin: 'template' },
          rationale: `The gap map has no study in this cell, while "${row}" appears in ${indicators.row_studies} and "${column}" in ${indicators.column_studies} study(ies) elsewhere.`,
          supporting_evidence: { study_ids: [], finding_ids: [] },
          priority: wellStudied ? 'high' : 'medium',
          priority_rationale: wellStudied
            ? 'Both categories are studied elsewhere (at least 2 studies each), so the missing combination stands out.'
            : 'At least one of the categories is itself rarely studied.',
          feasibility: { rating: null, rationale: FEASIBILITY_NOTE, indicators },
        });
      } else {
        const weakOnly = cell.quality.high === 0;
        items.push({
          gap: {
            gap_type: 'sparse_cell',
            description: `Only ${cell.study_count} study(ies) address ${rowName} "${row}" with ${columnName} "${column}".`,
            source_refs: [{ artifact_type: 'A8', ref_id: cell.cell_id }],
          },
          proposed_question: { text: `Do the findings on ${columnName} "${column}" for ${rowName} "${row}" hold beyond the ${cell.study_count} included study(ies)?`, origin: 'template' },
          rationale: `The cell is at or below the sparse threshold of ${a8.sparse_threshold} study(ies).`,
          supporting_evidence: { study_ids: cell.study_ids, finding_ids: [] },
          priority: weakOnly ? 'medium' : 'low',
          priority_rationale: weakOnly ? 'None of the studies in the cell is rated high quality in A4.' : 'At least one study in the cell is rated high quality in A4.',
          feasibility: { rating: null, rationale: FEASIBILITY_NOTE, indicators },
        });
      }
    }
  }

  for (const entry of a7.entries) {
    if (entry.register_type !== 'contradiction' || entry.status !== 'unverified') continue;
    items.push({
      gap: { gap_type: 'unverified_contradiction', description: entry.description, source_refs: [{ artifact_type: 'A7', ref_id: entry.entry_id }] },
      proposed_question: { text: 'Under which conditions do the included studies report differing results here, and are they comparable?', origin: 'template' },
      rationale: entry.possible_explanations.length ? entry.possible_explanations.join(' ') : 'The register records diverging positions that are not yet explained.',
      supporting_evidence: { study_ids: entry.sources.study_ids, finding_ids: entry.sources.finding_ids },
      priority: 'high',
      priority_rationale: 'Unexplained divergence directly limits what the review can conclude.',
      feasibility: { rating: null, rationale: FEASIBILITY_NOTE, indicators: { studies: entry.sources.study_ids.length } },
    });
  }

  for (const row of a1.rows) {
    if (row.study_ids.length !== 1) continue;
    items.push({
      gap: {
        gap_type: 'single_study_claim',
        description: `The synthesis claim "${row.synthesis_group.title}" rests on a single study.`,
        source_refs: [{ artifact_type: 'A1', ref_id: row.row_id }],
      },
      proposed_question: { text: `Is the claim "${row.synthesis_group.title}" replicated beyond its single supporting study?`, origin: 'template' },
      rationale: 'A claim supported by one study cannot be generalized without replication.',
      supporting_evidence: { study_ids: row.study_ids, finding_ids: row.supporting_findings.map((item) => item.cited_finding.finding_id) },
      priority: 'medium',
      priority_rationale: 'Replication would strengthen an existing synthesis claim.',
      feasibility: { rating: null, rationale: FEASIBILITY_NOTE, indicators: { supporting_studies: 1 } },
    });
  }

  for (const entry of a4.certainty) {
    const profile = entry.evidence_profile;
    if (!profile.supporting_study_ids.length || profile.high_quality_study_ids.length) continue;
    items.push({
      gap: {
        gap_type: 'low_quality_evidence',
        description: `No study supporting the claim "${entry.target.title}" is rated high quality in A4.`,
        source_refs: [{ artifact_type: 'A4', ref_id: entry.target.claim_id }],
      },
      proposed_question: { text: `Does higher-quality evidence support the claim "${entry.target.title}"?`, origin: 'template' },
      rationale: `${profile.low_quality_study_ids.length} supporting study(ies) are rated low quality and ${profile.unresolved_or_not_assessed_study_ids.length} are not resolved.`,
      supporting_evidence: { study_ids: profile.supporting_study_ids, finding_ids: [] },
      priority: 'medium',
      priority_rationale: 'The claim currently has no high-quality support.',
      feasibility: { rating: null, rationale: FEASIBILITY_NOTE, indicators: { supporting_studies: profile.supporting_study_ids.length } },
    });
  }

  const ranked: A9Item[] = items
    .map((item, position) => ({ item, position }))
    .sort((left, right) => PRIORITY_ORDER[left.item.priority] - PRIORITY_ORDER[right.item.priority]
      || GAP_ORDER[left.item.gap.gap_type] - GAP_ORDER[right.item.gap.gap_type]
      || left.position - right.position)
    .map(({ item }, position) => ({ agenda_item_id: `AG${position + 1}`, rank: position + 1, ...item }));
  return {
    ...artifactBase(context, 'A9', {
      name: 'a9-research-agenda',
      related: ['A1', 'A4', 'A7', 'A8'],
      reviewStatus: 'needs_human_review',
      limitations: [
        'Gaps come only from A1, A4, A7 and A8; questions are filled-in templates (origin: template), not model-written suggestions.',
        'Priority follows fixed rules recorded in A10; feasibility is never rated automatically.',
      ],
    }),
    items: ranked,
  };
}

export { buildA7 } from './slr-artifacts.a7.builder.js';
