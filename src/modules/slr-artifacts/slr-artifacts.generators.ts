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

/** Groups items by a normalized label, keeping the first spelling seen as the display label. */
class LabelGroups<T> {
  private readonly groups = new Map<string, { label: string; items: T[] }>();

  add(label: string, item: T): void {
    const key = normalizeLabel(label);
    const group = this.groups.get(key) ?? { label: label.trim(), items: [] };
    group.items.push(item);
    this.groups.set(key, group);
  }

  entries(): Array<{ key: string; label: string; items: T[] }> {
    return [...this.groups].map(([key, group]) => ({ key, ...group })).sort((left, right) => left.key.localeCompare(right.key));
  }
}

const distribution = (groups: LabelGroups<string>, keyPrefix: string): A2Distribution[] =>
  groups.entries().map(({ key, label, items }) => {
    const studyIds = uniqueSorted(items);
    return { key: `${keyPrefix}:${key}`, label, study_count: studyIds.length, study_ids: studyIds };
  });

// A1 ------------------------------------------------------------------------------------------------

export function buildA1(context: GenerationContext): A1Artifact {
  const { index } = context;
  const citedFinding = (findingId: string) => toFindingRef(index.findings.get(findingId)!);
  const rows: A1Row[] = index.corpus.claims.map((claim) => {
    const studyIds = index.supportingStudyIds(claim);
    return {
      row_id: `A1:${claim.claim_id}`,
      synthesis_group: { claim_id: claim.claim_id, title: claim.title, research_question_id: claim.research_question_id },
      synthesized_finding: { text: claim.description ?? claim.title, origin: 'researcher', claim_id: claim.claim_id },
      supporting_findings: index.supportingItems(claim).map((item) => ({
        item_id: item.item_id,
        study_id: item.study_id!,
        cited_finding: citedFinding(item.finding_id!),
        value_drift: item.value_drift,
        notes: item.notes,
        cited_snapshot: item.cited_snapshot,
        related_findings: index.reportedFindings(item.study_id!, ['finding', 'conclusion'])
          .filter((finding) => finding.finding_id !== item.finding_id)
          .map(toFindingRef),
      })),
      not_reported_items: claim.items.filter((item) => item.link_status === 'resolved_not_reported').map((item) => ({
        item_id: item.item_id,
        study_id: item.study_id!,
        cited_finding: citedFinding(item.finding_id!),
        notes: item.notes,
        cited_snapshot: item.cited_snapshot,
      })),
      unresolved_items: claim.items.filter((item) => item.link_status === 'unresolved').map((item) => ({
        item_id: item.item_id,
        extracted_data_value_id: item.extracted_data_value_id,
        unresolved_reason: item.unresolved_reason!,
        study_id: item.study_id,
        notes: item.notes,
        cited_snapshot: item.cited_snapshot,
      })),
      outcomes: studyIds.flatMap((studyId) => index.reportedFindings(studyId, ['outcome']).map(toFindingRef)),
      limitations: studyIds.flatMap((studyId) => index.reportedFindings(studyId, ['limitation']).map(toFindingRef)),
      study_ids: studyIds,
      citations: studyIds.map((studyId) => citationOf(index.studies.get(studyId)!)),
    };
  });
  const cited = new Set(rows.flatMap((row) => row.study_ids));
  const count = (key: 'not_reported_items' | 'unresolved_items') => rows.reduce((total, row) => total + row[key].length, 0);
  const limitations = [
    "Synthesized findings are the review team's synthesis themes; no synthesized finding is generated automatically.",
    'Supporting findings are the extracted values each theme cites, read from the current consensus. Researcher notes and the snapshot stored when a value was cited are shown apart and never replace the current value.',
  ];
  if (!rows.length) limitations.push('No synthesis themes are defined yet, so the matrix has no synthesized findings.');
  if (count('not_reported_items')) limitations.push(`${count('not_reported_items')} citation(s) point to values the studies did not report; they are listed but not counted as support.`);
  if (count('unresolved_items')) limitations.push(`${count('unresolved_items')} citation(s) do not resolve to an extracted value of the corpus; see unresolved_items and the corpus issues.`);
  return {
    ...artifactBase(context, 'A1', { name: 'a1-knowledge-synthesis-matrix', limitations, related: ['A3', 'A4', 'A5', 'A10'] }),
    rows,
    unsynthesized_findings: index.synthesizedStudies()
      .filter((study) => !cited.has(study.study_id))
      .flatMap((study) => index.reportedFindings(study.study_id, ['finding', 'conclusion']).map(toFindingRef)),
  };
}

// A2 ------------------------------------------------------------------------------------------------

function toA2Dimension(context: GenerationContext, dimension: ResolvedDimension): A2Dimension {
  const studies = context.index.synthesizedStudies();
  const assignments = new Map(studies.map((study) => [study.study_id, dimension.assign(study.study_id)]));
  return {
    dimension_id: dimension.dimension_id,
    name: dimension.name,
    source: dimension.source,
    categories: dimension.categories.map((category) => {
      const members = studies.filter((study) => assignments.get(study.study_id)!.categoryIds.includes(category.category_id));
      return {
        category_id: category.category_id,
        label: category.label,
        study_count: members.length,
        study_ids: members.map((study) => study.study_id),
        finding_ids: members.flatMap((study) => assignments.get(study.study_id)!.findingIds),
      };
    }),
    not_reported_study_ids: studies.filter((study) => assignments.get(study.study_id)!.notReported).map((study) => study.study_id),
    missing_study_ids: studies.filter((study) => !assignments.get(study.study_id)!.findingIds.length).map((study) => study.study_id),
  };
}

function yearOf(context: GenerationContext, study: CorpusStudy): number | null {
  if (study.year !== null) return study.year;
  const extracted = context.index.reportedFindings(study.study_id, ['publication_year'])
    .map((finding) => Number(finding.value_text)).find((value) => Number.isInteger(value));
  return extracted ?? null;
}

export function buildA2(context: GenerationContext): A2Artifact {
  const { index } = context;
  const studies = index.corpus.studies;
  const synthesized = index.synthesizedStudies();
  const selectDimensions = selectFieldDimensions(index);
  const roleDimensions = (['study_design', 'topic'] as FieldRole[])
    .filter((role) => !selectDimensions.some((dimension) => dimension.source.role === role))
    .flatMap((role) => resolveDimension(index, { role }) ?? []);
  const dimensions = [...selectDimensions, ...roleDimensions].map((dimension) => toA2Dimension(context, dimension));

  const taxonomy: A2TaxonomyNode = {
    node_id: 'T:root',
    label: index.corpus.project.title ?? 'Included studies',
    level: 'root',
    study_count: synthesized.length,
    study_ids: synthesized.map((study) => study.study_id),
    children: dimensions.map((dimension) => {
      const studyIds = uniqueSorted(dimension.categories.flatMap((category) => category.study_ids));
      return {
        node_id: `T:${dimension.dimension_id}`,
        label: dimension.name,
        level: 'dimension' as const,
        study_count: studyIds.length,
        study_ids: studyIds,
        children: dimension.categories.map((category) => ({
          node_id: `T:${dimension.dimension_id}:${category.category_id}`,
          label: category.label,
          level: 'category' as const,
          study_count: category.study_count,
          study_ids: category.study_ids,
          children: [],
        })),
      };
    }),
  };

  const years = new LabelGroups<string>();
  const venues = new LabelGroups<string>();
  const keywords = new LabelGroups<string>();
  for (const study of studies) {
    const year = yearOf(context, study);
    years.add(year === null ? 'Unknown' : String(year), study.study_id);
    venues.add(study.venue ?? 'Unknown', study.study_id);
    study.keywords.forEach((keyword) => keywords.add(keyword, study.study_id));
  }
  const contexts = new LabelGroups<string>();
  for (const study of synthesized) {
    for (const finding of index.reportedFindings(study.study_id, ['population_context', 'context'])) {
      finding.values.forEach((value) => contexts.add(value, study.study_id));
    }
  }
  const byQuestion: A2Distribution[] = index.corpus.research_questions.map((question) => {
    const studyIds = uniqueSorted(index.corpus.claims
      .filter((claim) => claim.research_question_id === question.rq_id)
      .flatMap((claim) => index.supportingStudyIds(claim)));
    return { key: `rq:${question.rq_id}`, label: question.code ?? question.question, study_count: studyIds.length, study_ids: studyIds };
  });

  const limitations = [
    'Bibliographic distributions (year, venue, keyword) cover every included study; classification dimensions cover studies with completed extraction.',
    'Free-text values are grouped by exact normalized text, so synonyms appear as separate categories.',
  ];
  if (!dimensions.length) limitations.push('No select field or field mapped to study_design/topic exists, so the taxonomy has no dimensions.');
  return {
    ...artifactBase(context, 'A2', { name: 'a2-research-landscape', limitations, related: ['A8', 'A10'] }),
    total_included_studies: studies.length,
    synthesized_study_ids: synthesized.map((study) => study.study_id),
    dimensions,
    taxonomy,
    distributions: {
      by_year: distribution(years, 'year').sort((left, right) => left.label.localeCompare(right.label)),
      by_venue: distribution(venues, 'venue'),
      by_keyword: distribution(keywords, 'keyword'),
      by_context: distribution(contexts, 'context'),
      by_research_question: byQuestion,
    },
  };
}

// A4 ------------------------------------------------------------------------------------------------

export function buildA4(context: GenerationContext): A4Artifact {
  const { index } = context;
  const questions = new Map(index.corpus.quality_instruments.flatMap((instrument) =>
    instrument.criteria.map((criterion) => [criterion.criterion_id, criterion.question] as const)));
  const assessments: A4StudyAssessment[] = index.corpus.studies.map((study) => {
    const quality = index.quality.get(study.study_id)!;
    const criterionComments = quality.assessments.flatMap((assessment) => assessment.criterion_scores
      .filter((score) => score.comment)
      .map((score) => ({
        reviewer_id: assessment.reviewer_id,
        criterion_id: score.criterion_id,
        question: questions.get(score.criterion_id) ?? null,
        score: score.score,
        comment: score.comment!,
      })));
    const reviewerNotes = quality.assessments.flatMap((assessment) =>
      (assessment.notes ? [{ reviewer_id: assessment.reviewer_id, notes: assessment.notes }] : []));
    return {
      study_id: study.study_id,
      citation: citationOf(study),
      assessment_type: 'quality_checklist',
      status: quality.status,
      final_decision: quality.final_decision,
      final_score: quality.final_score,
      max_score: quality.assessments.map((assessment) => assessment.max_score).find((value) => finiteNumber(value) !== null) ?? null,
      method: quality.method,
      rationale: {
        resolution_notes: quality.resolution_notes,
        criterion_comments: criterionComments,
        reviewer_notes: reviewerNotes,
        available: Boolean(quality.resolution_notes || criterionComments.length || reviewerNotes.length),
      },
      reviewer_count: quality.assessments.length,
    };
  });

  const decisionOf = (studyId: string) => index.quality.get(studyId)?.final_decision ?? null;
  const certainty: A4CertaintyEntry[] = index.corpus.claims.map((claim) => {
    const studyIds = index.supportingStudyIds(claim);
    return {
      target: { kind: 'claim', claim_id: claim.claim_id, title: claim.title },
      method: null,
      rating: null,
      status: 'not_assessed',
      reason: 'No certainty-of-evidence method (such as GRADE or GRADE-CERQual) is recorded for this project, and certainty is never rated automatically.',
      evidence_profile: {
        supporting_study_ids: studyIds,
        high_quality_study_ids: studyIds.filter((studyId) => decisionOf(studyId) === 'HIGH'),
        low_quality_study_ids: studyIds.filter((studyId) => decisionOf(studyId) === 'LOW'),
        unresolved_or_not_assessed_study_ids: studyIds.filter((studyId) => decisionOf(studyId) === null),
      },
    };
  });

  const count = (decision: 'HIGH' | 'LOW') => assessments.filter((assessment) => assessment.final_decision === decision).length;
  return {
    ...artifactBase(context, 'A4', {
      name: 'a4-evidence-quality-matrix',
      related: ['A1', 'A3', 'A7', 'A9', 'A10'],
      limitations: [
        "Study-level assessments come from the project's quality checklist; it is a formal risk-of-bias tool only if the checklist was designed as one.",
        'Certainty per claim is not rated; evidence_profile only counts the quality verdicts of the supporting studies.',
      ],
    }),
    instruments: index.corpus.quality_instruments,
    study_assessments: assessments,
    certainty,
    summary: {
      high: count('HIGH'),
      low: count('LOW'),
      unresolved: assessments.filter((assessment) => assessment.status === 'UNRESOLVED').length,
      not_assessed: assessments.filter((assessment) => assessment.status === 'NOT_ASSESSED').length,
    },
  };
}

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

// A6 ------------------------------------------------------------------------------------------------

export function buildA6(context: GenerationContext): A6Artifact {
  const { index } = context;
  const nodes = new Map<string, A6Node>();
  const edges = new Map<string, A6Edge>();
  const rows: A6Row[] = [];
  const nodeFor = (kind: A6Node['kind'], label: string, studyId: string, findingId: string): string => {
    const key = `${kind}|${normalizeLabel(label)}`;
    const node = nodes.get(key) ?? { node_id: `${kind}-${nodes.size + 1}`, kind, label: label.trim(), study_ids: [], finding_ids: [] };
    node.study_ids = uniqueSorted([...node.study_ids, studyId]);
    node.finding_ids = uniqueSorted([...node.finding_ids, findingId]);
    nodes.set(key, node);
    return node.node_id;
  };
  const link = (source: string, target: string, relation: A6Edge['relation'], studyId: string): void => {
    const key = `${source}|${target}|${relation}`;
    const edge = edges.get(key) ?? { edge_id: `edge-${edges.size + 1}`, source, target, relation, basis: 'co_reported_in_study', study_ids: [] };
    edge.study_ids = uniqueSorted([...edge.study_ids, studyId]);
    edges.set(key, edge);
  };

  for (const study of index.synthesizedStudies()) {
    const mechanisms = index.reportedFindings(study.study_id, ['mechanism']);
    const moderators = index.reportedFindings(study.study_id, ['moderator']);
    if (!mechanisms.length && !moderators.length) continue;
    const interventions = index.reportedFindings(study.study_id, ['intervention']);
    const outcomes = index.reportedFindings(study.study_id, ['outcome']);
    const ids = (kind: A6Node['kind'], findings: typeof mechanisms) =>
      findings.flatMap((finding) => finding.values.map((value) => nodeFor(kind, value, study.study_id, finding.finding_id)));
    const interventionIds = ids('intervention', interventions);
    const mechanismIds = ids('mechanism', mechanisms);
    const moderatorIds = ids('moderator', moderators);
    const outcomeIds = ids('outcome', outcomes);
    interventionIds.forEach((source) => mechanismIds.forEach((target) => link(source, target, 'acts_through', study.study_id)));
    mechanismIds.forEach((source) => outcomeIds.forEach((target) => link(source, target, 'leads_to', study.study_id)));
    const moderated = mechanismIds.length ? mechanismIds : outcomeIds;
    moderatorIds.forEach((source) => moderated.forEach((target) => link(source, target, 'moderates', study.study_id)));
    rows.push({
      study_id: study.study_id,
      interventions: interventions.map(toFindingRef),
      mechanisms: mechanisms.map(toFindingRef),
      moderators: moderators.map(toFindingRef),
      outcomes: outcomes.map(toFindingRef),
      evidence_status: [...mechanisms, ...moderators].some((finding) => index.hasQuoteEvidence(finding))
        ? 'quote_supported' : 'extracted_without_quote',
    });
  }

  const mechanismNodes = [...nodes.values()].filter((node) => node.kind === 'mechanism');
  const limitations = [
    'Relationships are co-occurrences reported within one study (basis: co_reported_in_study), not tested causal or mediation paths.',
  ];
  const mapped = index.corpus.field_roles.some((binding) => binding.role === 'mechanism' || binding.role === 'moderator');
  if (!mapped) {
    limitations.push('No extraction field is mapped to the mechanism or moderator role; map fields with fieldRoles to populate this map.');
  }
  return {
    ...artifactBase(context, 'A6', { name: 'a6-mechanism-moderator-map', limitations, related: ['A5', 'A7'] }),
    graph: { nodes: [...nodes.values()], edges: [...edges.values()] },
    table: rows,
    mechanisms: mechanismNodes.map((node) => ({
      node_id: node.node_id,
      label: node.label,
      study_ids: node.study_ids,
      evidence_status: node.study_ids.length > 1 ? 'reported_in_multiple_studies' : 'reported_in_single_study',
      quote_supported_study_ids: uniqueSorted(node.finding_ids
        .flatMap((findingId) => index.findings.get(findingId) ?? [])
        .filter((finding) => index.hasQuoteEvidence(finding))
        .map((finding) => finding.study_id)),
    })),
  };
}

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
