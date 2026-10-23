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

const DIMENSION_LABELS: Record<keyof Comparability, string> = {
  population_context: 'population or context',
  intervention: 'intervention',
  outcome: 'outcome',
  study_design: 'study design',
  context: 'setting',
};

/** Compares several groups of studies: `same` only if every pair is the same. */
function compareGroups(context: GenerationContext, groups: string[][]): Comparability {
  const result = Object.fromEntries(COMPARABILITY_ROLES.map((role) => [role, 'same'])) as Comparability;
  for (let left = 0; left < groups.length; left += 1) {
    for (let right = left + 1; right < groups.length; right += 1) {
      const pair = compareStudyGroups(context.index, groups[left], groups[right]);
      for (const role of COMPARABILITY_ROLES) {
        const rank = (value: ComparabilityValue) => ({ same: 0, different: 1, unknown: 2 })[value];
        if (rank(pair[role]) > rank(result[role])) result[role] = pair[role];
      }
    }
  }
  return result;
}

function explanations(context: GenerationContext, comparability: Comparability, studyIds: string[]): string[] {
  const notes = COMPARABILITY_ROLES.flatMap((role) => {
    if (comparability[role] === 'different') return [`The studies report different ${DIMENSION_LABELS[role]} values, which may explain the divergence.`];
    if (comparability[role] === 'unknown') return [`The ${DIMENSION_LABELS[role]} is not recorded for every study, so comparability is unconfirmed.`];
    return [];
  });
  const decisions = new Set(studyIds.map((studyId) => context.index.quality.get(studyId)?.final_decision ?? null));
  if (decisions.size > 1) notes.push('The studies have different quality verdicts (see A4).');
  return notes;
}

// A7 ------------------------------------------------------------------------------------------------

export function buildA7(context: GenerationContext, related: { a3: A3Artifact; a4: A4Artifact }): A7Artifact {
  const { index } = context;
  const entries: Omit<A7Entry, 'entry_id'>[] = [];
  const limitations = [
    'Different results are registered as candidate contradictions only; a researcher must confirm that the studies are comparable before calling them contradictory.',
  ];
  const studies = index.synthesizedStudies();

  // Candidate contradictions: studies with the same outcome report different effect directions.
  const directionMapped = index.corpus.field_roles.some((binding) => binding.role === 'effect_direction');
  if (!directionMapped) {
    limitations.push('No extraction field is mapped to effect_direction, so divergent results cannot be detected from the data.');
  }
  const byOutcome = new Map<string, { label: string; studyIds: string[] }>();
  for (const study of studies) {
    for (const value of unique(index.reportedFindings(study.study_id, ['outcome']).flatMap((finding) => finding.values))) {
      const key = normalizeLabel(value);
      const group = byOutcome.get(key) ?? { label: value, studyIds: [] };
      group.studyIds.push(study.study_id);
      byOutcome.set(key, group);
    }
  }
  for (const { label, studyIds } of [...byOutcome.values()].sort((left, right) => left.label.localeCompare(right.label))) {
    const byDirection = new Map<string, { value: string; studyIds: string[]; findingIds: string[] }>();
    for (const studyId of studyIds) {
      for (const finding of index.reportedFindings(studyId, ['effect_direction'])) {
        for (const value of finding.values) {
          const position = byDirection.get(normalizeLabel(value)) ?? { value, studyIds: [], findingIds: [] };
          position.studyIds = uniqueSorted([...position.studyIds, studyId]);
          position.findingIds = uniqueSorted([...position.findingIds, finding.finding_id]);
          byDirection.set(normalizeLabel(value), position);
        }
      }
    }
    if (byDirection.size < 2) continue;
    const positions = [...byDirection.values()];
    const involved = uniqueSorted(positions.flatMap((position) => position.studyIds));
    const comparability = compareGroups(context, positions.map((position) => position.studyIds));
    entries.push({
      register_type: 'contradiction',
      category: 'candidate_contradiction',
      status: 'unverified',
      description: `Studies on the outcome "${label}" report different effect directions (${positions.map((position) => position.value).join(' vs ')}).`,
      positions: positions.flatMap((position) => position.studyIds.map((studyId) => ({
        study_id: studyId,
        finding_ids: position.findingIds.filter((findingId) => index.findings.get(findingId)?.study_id === studyId),
        value: position.value,
      }))),
      comparability,
      possible_explanations: explanations(context, comparability, involved),
      sources: { study_ids: involved, finding_ids: positions.flatMap((position) => position.findingIds), claim_ids: [], a3_node_ids: [] },
    });
  }

  // Conflicts stated in a valid A3 graph.
  const a3Valid = related.a3.metadata?.validation_status === 'valid';
  if (!a3Valid) limitations.push('A3 failed validation, so its conflict (CA) relations are not registered.');
  const a3Nodes = a3Valid ? new Map(related.a3.nodes.map((node) => [node.node_id, node])) : new Map();
  for (const node of a3Valid ? related.a3.nodes : []) {
    if (node.type !== 'S' || node.scheme_type !== 'CA') continue;
    const touching = related.a3.edges.filter((edge) => edge.target === node.node_id || edge.source === node.node_id);
    const informationNodes = touching.map((edge) => a3Nodes.get(edge.target === node.node_id ? edge.source : edge.target))
      .filter((candidate): candidate is A3InformationNode => candidate?.type === 'I');
    const studyIds = uniqueSorted(informationNodes.flatMap((item) => item.provenance.flatMap((source) => source.study_id ?? [])));
    entries.push({
      register_type: 'contradiction',
      category: 'argument_conflict',
      status: 'unverified',
      description: node.description ?? node.label,
      positions: informationNodes.map((item) => ({
        study_id: item.provenance.find((source) => source.study_id)?.study_id ?? null,
        finding_ids: uniqueSorted(item.provenance.flatMap((source) => source.finding_id ?? [])),
        value: item.content,
      })),
      possible_explanations: [],
      sources: {
        study_ids: studyIds,
        finding_ids: uniqueSorted(informationNodes.flatMap((item) => item.provenance.flatMap((source) => source.finding_id ?? []))),
        claim_ids: uniqueSorted(informationNodes.flatMap((item) => item.provenance.flatMap((source) => source.claim_id ?? []))),
        a3_node_ids: [node.node_id, ...informationNodes.map((item) => item.node_id)],
      },
    });
  }

  // Reviewer disagreements recorded while building the extraction consensus.
  for (const decision of index.corpus.extraction_decisions) {
    if (decision.kind !== 'VALUE_DISAGREEMENT' && decision.kind !== 'MISSING_REQUIRED') continue;
    const findings = index.studyFindings(decision.study_id).filter((finding) => finding.field_id === decision.field_id);
    entries.push({
      register_type: 'uncertainty',
      category: 'extraction_disagreement',
      status: decision.status === 'RESOLVED' || decision.status === 'DISMISSED' ? 'resolved' : 'open',
      description: decision.kind === 'VALUE_DISAGREEMENT'
        ? `Reviewers extracted different values for "${findings[0]?.field_name ?? decision.field_id}".`
        : `A required value for "${findings[0]?.field_name ?? decision.field_id}" was missing during extraction.`,
      positions: decision.reviewer_values.map((value) => ({ study_id: decision.study_id, finding_ids: findings.map((finding) => finding.finding_id), value })),
      possible_explanations: decision.reason ? [decision.reason] : [],
      sources: { study_ids: [decision.study_id], finding_ids: findings.map((finding) => finding.finding_id), claim_ids: [], a3_node_ids: [] },
    });
  }

  // Findings and outcomes the studies did not report.
  for (const study of studies) {
    const missing = index.studyFindings(study.study_id, ['finding', 'outcome']).filter((finding) => finding.is_not_reported);
    if (!missing.length) continue;
    entries.push({
      register_type: 'uncertainty',
      category: 'missing_data',
      status: 'open',
      description: `The study does not report: ${missing.map((finding) => finding.field_name).join(', ')}.`,
      positions: [{ study_id: study.study_id, finding_ids: missing.map((finding) => finding.finding_id), value: 'Not reported' }],
      possible_explanations: [],
      sources: { study_ids: [study.study_id], finding_ids: missing.map((finding) => finding.finding_id), claim_ids: [], a3_node_ids: [] },
    });
  }

  // Synthesis claims that rest on low-quality or unassessed studies.
  for (const entry of related.a4.certainty) {
    const weak = [...entry.evidence_profile.low_quality_study_ids, ...entry.evidence_profile.unresolved_or_not_assessed_study_ids];
    if (!weak.length) continue;
    entries.push({
      register_type: 'uncertainty',
      category: 'evidence_quality',
      status: 'open',
      description: `The claim "${entry.target.title}" relies on ${weak.length} study(ies) rated low quality or not yet resolved in A4.`,
      positions: weak.map((studyId) => ({
        study_id: studyId,
        finding_ids: [],
        value: index.quality.get(studyId)?.final_decision === 'LOW' ? 'Low quality' : 'Quality not resolved',
      })),
      possible_explanations: [],
      sources: { study_ids: uniqueSorted(weak), finding_ids: [], claim_ids: [entry.target.claim_id], a3_node_ids: [] },
    });
  }

  const withIds: A7Entry[] = entries.map((entry, position) => ({ entry_id: `U${position + 1}`, ...entry }));
  return {
    ...artifactBase(context, 'A7', {
      name: 'a7-contradiction-uncertainty-register',
      limitations,
      related: ['A3', 'A4', 'A6', 'A9'],
      reviewStatus: withIds.some((entry) => entry.register_type === 'contradiction') ? 'needs_human_review' : 'unreviewed',
    }),
    entries: withIds,
    summary: {
      contradictions: withIds.filter((entry) => entry.register_type === 'contradiction').length,
      uncertainties: withIds.filter((entry) => entry.register_type === 'uncertainty').length,
    },
  };
}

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
      supporting_evidence: { study_ids: row.study_ids, finding_ids: row.supporting_findings.flatMap((item) => item.extracted_findings.map((finding) => finding.finding_id)) },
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
