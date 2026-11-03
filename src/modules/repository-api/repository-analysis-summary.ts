import type { AnalysisSummaryQuery, AnalysisSummarySection } from './repository-api.schemas.js';

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function firstValue(object: JsonObject | undefined, ...keys: string[]): unknown {
  for (const key of keys) if (object?.[key] !== undefined && object[key] !== null) return object[key];
  return undefined;
}

function limitedItems<T>(items: T[], limit: number, available = true) {
  const output = items.slice(0, limit);
  return {
    items: output,
    totalCount: items.length,
    returnedCount: output.length,
    truncated: output.length < items.length,
    available,
  };
}

const evidenceKeys = new Set([
  'evidence', 'evidence_ledger', 'evidence_ids', 'evidence_spans', 'source', 'source_quote',
  'source_reference', 'source_references', 'source_anchors', 'role_source', 'purpose_source',
  'quote', 'original_text', 'original_statement',
]);

function compactValue(value: unknown, includeEvidence: boolean, maxItemsPerSection: number): unknown {
  if (Array.isArray(value)) return value.slice(0, maxItemsPerSection)
    .map((item) => compactValue(item, includeEvidence, maxItemsPerSection));
  const object = asObject(value);
  if (!object) return value;
  return Object.fromEntries(Object.entries(object)
    .filter(([key]) => includeEvidence || (!evidenceKeys.has(key.toLowerCase()) && !key.toLowerCase().includes('evidence')))
    .filter(([key]) => key.toLowerCase() !== 'paragraphs')
    .map(([key, item]) => [key, compactValue(item, includeEvidence, maxItemsPerSection)]));
}

function keywordSection(profile: JsonObject | undefined, query: AnalysisSummaryQuery) {
  const raw = firstValue(profile, 'keywords');
  const items = asArray(raw).map((item) => compactValue(item, query.includeEvidence, query.maxItemsPerSection));
  return limitedItems(items, query.maxItemsPerSection, Array.isArray(raw));
}

function outlineSection(profile: JsonObject | undefined, query: AnalysisSummaryQuery) {
  const rawSections = firstValue(profile, 'outline');
  const rawGroups = firstValue(profile, 'outline_groups', 'outlineGroups');
  const projectSection = (value: unknown) => {
    const item = asObject(value);
    if (!item) return compactValue(value, query.includeEvidence, query.maxItemsPerSection);
    const projected: JsonObject = {};
    for (const key of [
      'section_id', 'structure_id', 'parent_structure_id', 'parent_section_id', 'order', 'depth', 'heading',
      'display_heading', 'section_type', 'structural_kind', 'role', 'purpose', 'key_points', 'analysis_status',
      'confidence', 'heading_source', 'hierarchy_status',
    ]) {
      if (item[key] !== undefined) projected[key] = compactValue(item[key], query.includeEvidence, query.maxItemsPerSection);
    }
    return projected;
  };
  const sections = asArray(rawSections).map(projectSection);
  const groups = asArray(rawGroups).map((item) => compactValue(item, query.includeEvidence, query.maxItemsPerSection));
  return {
    sections: limitedItems(sections, query.maxItemsPerSection, Array.isArray(rawSections)),
    groups: limitedItems(groups, query.maxItemsPerSection, Array.isArray(rawGroups)),
  };
}

function writingStyleSection(profile: JsonObject | undefined, query: AnalysisSummaryQuery) {
  const raw = firstValue(profile, 'writing_style', 'writingStyle');
  const style = asObject(raw);
  const rawObservations = firstValue(style, 'observations');
  return {
    metrics: style?.metrics ?? null,
    observations: limitedItems(
      asArray(rawObservations).map((item) => compactValue(item, query.includeEvidence, query.maxItemsPerSection)),
      query.maxItemsPerSection,
      Array.isArray(rawObservations),
    ),
    available: !!style,
  };
}

function toulminSection(payload: JsonObject | undefined, argumentation: JsonObject | undefined, query: AnalysisSummaryQuery) {
  const nested = asObject(firstValue(payload, 'toulmin', 'toulmin_model', 'toulminModel'));
  const getItems = (...keys: string[]) => asArray(firstValue(nested, ...keys) ?? firstValue(payload, ...keys));
  const rawArguments = getItems('arguments', 'argument_cards');
  const rawClaims = getItems('claim_register', 'claimRegister');
  const rawAssessments = getItems('quality_assessments', 'qualityAssessments');
  const rawQuestions = getItems('reviewer_questions', 'reviewerQuestions');
  const fallbackArguments = firstValue(argumentation, 'toulmin_arguments', 'toulminArguments');
  const argumentsList = rawArguments.length ? rawArguments : asArray(fallbackArguments);
  const map = (items: unknown[]) => items.map((item) => compactValue(item, query.includeEvidence, query.maxItemsPerSection));
  return {
    schemaVersion: firstValue(payload, 'argument_card_schema_version', 'argumentCardSchemaVersion') ?? null,
    arguments: limitedItems(map(argumentsList), query.maxItemsPerSection, rawArguments.length > 0 || Array.isArray(fallbackArguments)),
    claims: limitedItems(map(rawClaims), query.maxItemsPerSection, rawClaims.length > 0),
    qualityAssessments: limitedItems(map(rawAssessments), query.maxItemsPerSection, rawAssessments.length > 0),
    reviewerQuestions: limitedItems(map(rawQuestions), query.maxItemsPerSection, rawQuestions.length > 0),
  };
}

function craftOfResearchSection(payload: JsonObject | undefined, argumentation: JsonObject | undefined, query: AnalysisSummaryQuery) {
  const nested = asObject(firstValue(payload, 'craft_of_research', 'craftOfResearch'));
  const rawArguments = firstValue(nested, 'arguments')
    ?? firstValue(payload, 'craft_arguments', 'craftArguments')
    ?? firstValue(argumentation, 'craft_arguments', 'craftArguments');
  const argumentsList = asArray(rawArguments);

  const component = (value: unknown, includeItems = true): unknown => {
    const source = asObject(value);
    if (!source) return value === undefined ? undefined : compactValue(value, query.includeEvidence, query.maxItemsPerSection);
    const items = asArray(source.items);
    const result: JsonObject = {
      status: source.status ?? null,
      assertion_origin: source.assertion_origin ?? null,
      itemCount: items.length,
    };
    if (source.basis !== undefined) result.basis = source.basis;
    if (includeItems) {
      result.items = items.slice(0, query.maxItemsPerSection)
        .map((item) => compactValue(item, query.includeEvidence, query.maxItemsPerSection));
    }
    return result;
  };

  const projectArgument = (value: unknown) => {
    const item = asObject(value);
    if (!item) return compactValue(value, query.includeEvidence, query.maxItemsPerSection);
    const projected: JsonObject = {};
    for (const key of ['id', 'claim_id', 'claim_proposition_id', 'relation_id', 'review_status']) {
      if (item[key] !== undefined) projected[key] = item[key];
    }
    for (const key of ['claim', 'reasons', 'warrant']) {
      const projectedComponent = component(item[key]);
      if (projectedComponent !== undefined) projected[key] = projectedComponent;
    }
    const evidence = component(item.evidence, query.includeEvidence);
    if (evidence !== undefined) projected.evidence = evidence;

    const rawContext = asObject(firstValue(item, 'acknowledgment_and_response', 'acknowledgmentAndResponse'));
    if (rawContext) {
      const context: JsonObject = {};
      for (const key of ['status', 'acknowledgment', 'related_objections', 'response']) {
        const projectedComponent = key === 'status' ? rawContext[key] : component(rawContext[key]);
        if (projectedComponent !== undefined) context[key] = projectedComponent;
      }
      projected.acknowledgment_and_response = context;
    }
    return projected;
  };

  const items = argumentsList.map(projectArgument);
  return {
    schemaVersion: firstValue(nested, 'schema_version', 'schemaVersion')
      ?? firstValue(payload, 'argument_card_schema_version', 'argumentCardSchemaVersion')
      ?? null,
    arguments: limitedItems(items, query.maxItemsPerSection, Array.isArray(rawArguments)),
    available: Array.isArray(rawArguments) && argumentsList.length > 0,
  };
}
function countBy(items: unknown[], key: string): Record<string, number> {
  return items.reduce<Record<string, number>>((counts, value) => {
    const label = String(asObject(value)?.[key] ?? 'unknown');
    counts[label] = (counts[label] || 0) + 1;
    return counts;
  }, {});
}

function aifSection(payload: JsonObject | undefined, argumentation: JsonObject | undefined, envelope: JsonObject, query: AnalysisSummaryQuery) {
  const rawGraph = asObject(firstValue(argumentation, 'graph', 'aif'))
    ?? asObject(firstValue(payload, 'graph', 'aif'))
    ?? asObject(firstValue(envelope, 'graph', 'aif'));
  const allNodes = asArray(rawGraph?.nodes);
  const allEdges = asArray(rawGraph?.edges);
  const selectedIds = new Set<string>();
  for (const edge of allEdges) {
    const item = asObject(edge);
    if (!item) continue;
    const endpoints = [item.source_node_id ?? item.source, item.target_node_id ?? item.target]
      .filter((id): id is string => typeof id === 'string');
    const newIds = endpoints.filter((id) => !selectedIds.has(id));
    if (selectedIds.size + newIds.length <= query.maxItemsPerSection) newIds.forEach((id) => selectedIds.add(id));
  }
  if (selectedIds.size === 0) {
    allNodes.slice(0, query.maxItemsPerSection).forEach((node) => {
      const id = asObject(node)?.id;
      if (typeof id === 'string') selectedIds.add(id);
    });
  }
  const nodes = allNodes.filter((node) => {
    const id = asObject(node)?.id;
    return typeof id === 'string' && selectedIds.has(id);
  }).slice(0, query.maxItemsPerSection);
  const connectedEdges = allEdges.filter((edge) => {
    const item = asObject(edge);
    if (!item) return false;
    const source = item.source_node_id ?? item.source;
    const target = item.target_node_id ?? item.target;
    return (typeof source !== 'string' || selectedIds.has(source)) && (typeof target !== 'string' || selectedIds.has(target));
  });
  const edges = connectedEdges.slice(0, query.maxItemsPerSection);
  const validation = firstValue(argumentation, 'validation') ?? firstValue(payload, 'validation');
  return {
    graph: {
      version: rawGraph?.version ?? null,
      nodes: nodes.map((item) => compactValue(item, query.includeEvidence, query.maxItemsPerSection)),
      edges: edges.map((item) => compactValue(item, query.includeEvidence, query.maxItemsPerSection)),
    },
    counts: {
      nodes: allNodes.length,
      edges: allEdges.length,
      nodesByType: countBy(allNodes, 'node_type'),
      edgesByType: countBy(allEdges, 'edge_type'),
      returnedNodes: nodes.length,
      returnedEdges: edges.length,
      truncatedNodes: nodes.length < allNodes.length,
      truncatedEdges: edges.length < allEdges.length,
    },
    validation: validation ? compactValue(validation, query.includeEvidence, query.maxItemsPerSection) : null,
    available: !!rawGraph,
  };
}

export function buildAnalysisSummary(
  workId: string,
  run: { runId: string; schemaVersion: string; reviewStatus: string; provenance: unknown },
  payload: unknown,
  query: AnalysisSummaryQuery,
) {
  const root = asObject(payload) ?? {};
  const envelope = asObject(root.analysis) ?? root;
  const argumentation = asObject(envelope.argumentation);
  const analysisPayload = asObject(firstValue(argumentation, 'analysis_payload', 'analysisPayload'))
    ?? asObject(firstValue(envelope, 'analysis_payload', 'analysisPayload'))
    ?? {};
  const profile = asObject(firstValue(analysisPayload, 'paper_profile', 'paperProfile'))
    ?? asObject(firstValue(argumentation, 'paper_profile', 'paperProfile'))
    ?? asObject(firstValue(envelope, 'paper_profile', 'paperProfile'));
  const sections: Partial<Record<AnalysisSummarySection, unknown>> = {};
  for (const section of query.include) {
    if (section === 'terms') sections.terms = keywordSection(profile, query);
    if (section === 'keywords') sections.keywords = keywordSection(profile, query);
    if (section === 'outline') sections.outline = outlineSection(profile, query);
    if (section === 'writingStyle') sections.writingStyle = writingStyleSection(profile, query);
    if (section === 'toulmin') sections.toulmin = toulminSection(analysisPayload, argumentation, query);
    if (section === 'craftOfResearch') sections.craftOfResearch = craftOfResearchSection(analysisPayload, argumentation, query);
    if (section === 'aif') sections.aif = aifSection(analysisPayload, argumentation, envelope, query);
  }
  return {
    workId,
    runId: run.runId,
    schemaVersion: run.schemaVersion,
    reviewStatus: run.reviewStatus,
    provenance: run.provenance,
    includeEvidence: query.includeEvidence,
    maxItemsPerSection: query.maxItemsPerSection,
    sections,
  };
}
