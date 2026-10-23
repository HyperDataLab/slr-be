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