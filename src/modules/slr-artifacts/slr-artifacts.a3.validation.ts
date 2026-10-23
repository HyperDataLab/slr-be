import { Ajv2020, type ErrorObject } from 'ajv/dist/2020.js';
import a3Schema from './schemas/a3-aif-profile.v1.schema.json' with { type: 'json' };
import type {
  A3Artifact,
  A3Edge,
  A3EdgeRole,
  A3InformationNode,
  A3Node,
  A3Provenance,
  A3SchemeNode,
  CorpusEvidence,
  SlrArtifactCorpus,
  ValidationIssue,
  ValidationReport,
} from './slr-artifacts.types.js';
import { CorpusIndex, compareStudyGroups, isRecord, normalizeLabel, unique } from './slr-artifacts.utils.js';

export const A3_SCHEMA = a3Schema;
export const A3_SCHEMA_ID: string = a3Schema.$id;

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
const validateShape = ajv.compile(a3Schema);

/**
 * Edge conventions of this profile. Direction follows the AIF flow of support and attack, so an edge
 * always points from the supporting or attacking element towards what it supports or attacks.
 */
type Endpoint = 'I' | 'RA' | 'CA' | 'PA';
export const A3_EDGE_CONVENTIONS: Record<A3EdgeRole, { source: Endpoint[]; target: Endpoint[] }> = {
  premise: { source: ['I'], target: ['RA'] },
  conclusion: { source: ['RA'], target: ['I'] },
  attacking_information: { source: ['I'], target: ['CA'] },
  attacked_information: { source: ['CA'], target: ['I'] },
  attacked_scheme: { source: ['CA'], target: ['RA'] },
  preferred: { source: ['I', 'RA'], target: ['PA'] },
  dispreferred: { source: ['PA'], target: ['I', 'RA'] },
};

const PLACEHOLDER_PATTERNS = [
  /\[\s*(replace|placeholder|todo|tbd|insert|quote)[^\]]*\]/i,
  /\b(lorem ipsum|placeholder|tbd|todo)\b/i,
  /\b(exact|verified) source text\b/i,
  /^\s*(\.{3}|…)\s*$/,
];

const UNIVERSAL_LANGUAGE = /\b(all|always|every|never|universally|invariably|in all (cases|settings|contexts)|guarantees?|proves?)\b/i;

/** Ratings belong to A4; an A3 graph may only link to it. */
const RATING_KEYS = /^(certainty|certainty_rating|risk_of_bias|rob|grade|grade_rating|quality|quality_rating|quality_score|confidence|confidence_rating)$/i;

const isPlaceholder = (value: string): boolean => PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value));

function schemaIssue(error: ErrorObject): ValidationIssue {
  const path = error.instancePath || '/';
  const detail = error.keyword === 'additionalProperties' && isRecord(error.params)
    ? ` (${String(error.params.additionalProperty)})`
    : '';
  return {
    code: `SCHEMA_${error.keyword.toUpperCase()}`,
    severity: 'error',
    message: `${path} ${error.message ?? 'is invalid'}${detail}`,
    path,
  };
}

/** Layer A: the payload has the shape of the versioned A3 JSON Schema. */
export function validateA3Schema(payload: unknown): { valid: boolean; issues: ValidationIssue[] } {
  const valid = validateShape(payload);
  return { valid: Boolean(valid), issues: valid ? [] : (validateShape.errors ?? []).map(schemaIssue) };
}

/** Parses raw model or client text; a parse failure is a Layer A error. */
export function parseA3Json(raw: string): { ok: true; payload: unknown } | { ok: false; issue: ValidationIssue } {
  try {
    return { ok: true, payload: JSON.parse(raw) };
  } catch (error) {
    return {
      ok: false,
      issue: { code: 'INVALID_JSON', severity: 'error', message: `Payload is not valid JSON: ${(error as Error).message}` },
    };
  }
}

const endpointOf = (node: A3Node): Endpoint => (node.type === 'I' ? 'I' : node.scheme_type);

class SemanticChecker {
  readonly issues: ValidationIssue[] = [];
  private readonly nodes = new Map<string, A3Node>();
  private readonly incoming = new Map<string, A3Edge[]>();
  private readonly outgoing = new Map<string, A3Edge[]>();

  constructor(private readonly graph: A3Artifact, private readonly index: CorpusIndex) {}

  private add(code: string, severity: ValidationIssue['severity'], message: string, ref: Partial<ValidationIssue> = {}): void {
    this.issues.push({ code, severity, message, ...ref });
  }

  run(): ValidationIssue[] {
    this.checkIds();
    this.checkEdges();
    this.checkSchemes();
    this.graph.nodes.forEach((node, position) => {
      if (node.type === 'I') this.checkInformationNode(node, position);
    });
    this.checkRatings();
    if (!this.graph.nodes.length) {
      this.add('EMPTY_GRAPH', 'warning', 'The graph has no nodes; the evidence may be insufficient for an argument graph');
    }
    return this.issues;
  }

  private checkIds(): void {
    for (const node of this.graph.nodes) {
      if (this.nodes.has(node.node_id)) {
        this.add('DUPLICATE_NODE_ID', 'error', `Node id ${node.node_id} is used more than once`, { node_id: node.node_id });
      } else {
        this.nodes.set(node.node_id, node);
      }
    }
    const edgeIds = new Set<string>();
    for (const edge of this.graph.edges) {
      if (edgeIds.has(edge.edge_id)) {
        this.add('DUPLICATE_EDGE_ID', 'error', `Edge id ${edge.edge_id} is used more than once`, { edge_id: edge.edge_id });
      }
      edgeIds.add(edge.edge_id);
    }
  }

  private checkEdges(): void {
    const seen = new Set<string>();
    for (const edge of this.graph.edges) {
      const ref = { edge_id: edge.edge_id };
      const source = this.nodes.get(edge.source);
      const target = this.nodes.get(edge.target);
      if (!source) this.add('EDGE_SOURCE_MISSING', 'error', `Edge ${edge.edge_id} starts at unknown node ${edge.source}`, ref);
      if (!target) this.add('EDGE_TARGET_MISSING', 'error', `Edge ${edge.edge_id} ends at unknown node ${edge.target}`, ref);
      if (!source || !target) continue;
      if (edge.source === edge.target) {
        this.add('EDGE_SELF_LOOP', 'error', `Edge ${edge.edge_id} connects node ${edge.source} to itself`, ref);
        continue;
      }
      if (source.type === 'I' && target.type === 'I') {
        this.add('I_TO_I_EDGE', 'error', `Edge ${edge.edge_id} links two I-nodes directly; relations between propositions need an S-node`, ref);
        continue;
      }
      const convention = A3_EDGE_CONVENTIONS[edge.role];
      const from = endpointOf(source);
      const to = endpointOf(target);
      if (!convention.source.includes(from) || !convention.target.includes(to)) {
        this.add('EDGE_ROLE_INVALID', 'error',
          `Edge ${edge.edge_id} with role ${edge.role} must go ${convention.source.join('|')} -> ${convention.target.join('|')}, not ${from} -> ${to}`, ref);
        continue;
      }
      const key = `${edge.source}|${edge.target}|${edge.role}`;
      if (seen.has(key)) this.add('DUPLICATE_EDGE', 'warning', `Edge ${edge.edge_id} repeats an existing relation`, ref);
      seen.add(key);
      this.incoming.set(edge.target, [...(this.incoming.get(edge.target) ?? []), edge]);
      this.outgoing.set(edge.source, [...(this.outgoing.get(edge.source) ?? []), edge]);
    }
  }

  private edges(nodeId: string, direction: 'in' | 'out', roles: A3EdgeRole[]): A3Edge[] {
    return ((direction === 'in' ? this.incoming : this.outgoing).get(nodeId) ?? []).filter((edge) => roles.includes(edge.role));
  }

  private studiesOf(nodeId: string): string[] {
    const node = this.nodes.get(nodeId);
    if (!node) return [];
    if (node.type === 'I') {
      return unique(node.provenance.flatMap((item) => (item.study_id ? [item.study_id] : [])));
    }
    // A scheme application is backed by the studies behind its premises.
    return unique(this.edges(nodeId, 'in', ['premise']).flatMap((edge) => this.studiesOf(edge.source)));
  }

  private checkSchemes(): void {
    for (const node of this.nodes.values()) {
      if (node.type !== 'S') continue;
      const ref = { node_id: node.node_id };
      if (node.scheme_type === 'RA') this.checkInference(node, ref);
      if (node.scheme_type === 'CA') this.checkConflict(node, ref);
      if (node.scheme_type === 'PA') this.checkPreference(node, ref);
    }
  }

  private checkInference(node: A3SchemeNode, ref: Partial<ValidationIssue>): void {
    const premises = this.edges(node.node_id, 'in', ['premise']);
    const conclusions = this.edges(node.node_id, 'out', ['conclusion']);
    if (!premises.length) this.add('RA_WITHOUT_PREMISE', 'error', `RA node ${node.node_id} has no premise edge`, ref);
    if (!conclusions.length) this.add('RA_WITHOUT_CONCLUSION', 'error', `RA node ${node.node_id} has no conclusion edge`, ref);
    if (conclusions.length > 1) this.add('RA_MULTIPLE_CONCLUSIONS', 'error', `RA node ${node.node_id} has more than one conclusion`, ref);
    if (conclusions.length !== 1) return;

    const conclusionId = conclusions[0].target;
    if (premises.some((edge) => edge.source === conclusionId)) {
      this.add('RA_CIRCULAR', 'error', `RA node ${node.node_id} uses its conclusion ${conclusionId} as a premise`, ref);
    }
    const conclusion = this.nodes.get(conclusionId);
    if (!conclusion || conclusion.type !== 'I') return;
    if (conclusion.content_kind === 'finding') {
      this.add('RA_CONCLUDES_FINDING', 'warning',
        `RA node ${node.node_id} concludes a reported finding (${conclusionId}); findings are reported by studies, not inferred`, ref);
    }
    const premiseStudies = unique(premises.flatMap((edge) => this.studiesOf(edge.source)));
    if (UNIVERSAL_LANGUAGE.test(conclusion.content)) {
      this.add('UNIVERSAL_GENERALIZATION', 'warning',
        `Conclusion ${conclusionId} uses universal language but rests on ${premiseStudies.length} study(ies); qualify it or review the inference`, ref);
    }
    const restatesOwnStudy = conclusion.provenance.some((item) => item.source_type === 'paper' && item.study_id === premiseStudies[0]);
    if (premiseStudies.length === 1 && ['claim', 'conclusion'].includes(conclusion.content_kind) && !restatesOwnStudy) {
      this.add('SINGLE_STUDY_GENERALIZATION', 'warning',
        `RA node ${node.node_id} generalizes from a single study (${premiseStudies[0]}); review whether the claim is qualified enough`, ref);
    }
  }

  private checkConflict(node: A3SchemeNode, ref: Partial<ValidationIssue>): void {
    const attackers = this.edges(node.node_id, 'in', ['attacking_information']);
    const targets = this.edges(node.node_id, 'out', ['attacked_information', 'attacked_scheme']);
    if (!attackers.length) this.add('CA_WITHOUT_ATTACKER', 'error', `CA node ${node.node_id} has no attacking_information edge`, ref);
    if (!targets.length) this.add('CA_WITHOUT_TARGET', 'error', `CA node ${node.node_id} attacks nothing`, ref);
    if (targets.length > 1) this.add('CA_MULTIPLE_TARGETS', 'error', `CA node ${node.node_id} attacks more than one element`, ref);
    if (!attackers.length || targets.length !== 1) return;

    // Different results are not a conflict unless the studies are comparable.
    const attacking = unique(attackers.flatMap((edge) => this.studiesOf(edge.source)));
    const attacked = this.studiesOf(targets[0].target);
    if (!attacking.length || !attacked.length) {
      this.add('CA_COMPARABILITY_UNVERIFIED', 'warning',
        `CA node ${node.node_id} cannot be checked for comparability because a side has no study provenance`, ref);
      return;
    }
    const comparison = compareStudyGroups(this.index, attacking, attacked);
    const open = Object.entries(comparison).filter(([, value]) => value !== 'same');
    if (open.length) {
      this.add('CA_COMPARABILITY_UNVERIFIED', 'warning',
        `CA node ${node.node_id}: studies are not shown to be comparable (${open.map(([key, value]) => `${key}: ${value}`).join(', ')}); confirm this is a genuine conflict`, ref);
    }
  }

  private checkPreference(node: A3SchemeNode, ref: Partial<ValidationIssue>): void {
    const preferred = this.edges(node.node_id, 'in', ['preferred']);
    const dispreferred = this.edges(node.node_id, 'out', ['dispreferred']);
    if (!preferred.length) this.add('PA_WITHOUT_PREFERRED', 'error', `PA node ${node.node_id} has no preferred edge`, ref);
    if (!dispreferred.length) this.add('PA_WITHOUT_DISPREFERRED', 'error', `PA node ${node.node_id} has no dispreferred edge`, ref);
    const kinds = new Set([
      ...preferred.map((edge) => this.nodes.get(edge.source)),
      ...dispreferred.map((edge) => this.nodes.get(edge.target)),
    ].flatMap((endpoint) => (endpoint ? [endpoint.type] : [])));
    if (kinds.size > 1) {
      this.add('PA_MIXED_ENDPOINTS', 'error', `PA node ${node.node_id} compares an I-node with an S-node; compare like with like`, ref);
    }
    if (!node.description?.trim()) {
      this.add('PA_WITHOUT_RATIONALE', 'warning', `PA node ${node.node_id} states no rationale for the preference`, ref);
    }
  }

  private checkInformationNode(node: A3InformationNode, position: number): void {
    const ref = { node_id: node.node_id };
    if (isPlaceholder(node.content)) {
      this.add('PLACEHOLDER_CONTENT', 'error', `Node ${node.node_id} contains placeholder text`, ref);
    }
    const sources = new Set(node.provenance.map((item) => item.source_type));
    const evidenceKind = node.content_kind === 'finding' || node.content_kind === 'observation';
    if (evidenceKind && !sources.has('paper')) {
      this.add('MISSING_PAPER_PROVENANCE', 'error', `Node ${node.node_id} is a ${node.content_kind} but has no paper provenance`, ref);
    }
    if (evidenceKind && sources.has('model')) {
      this.add('MODEL_ORIGINATED_FINDING', 'error', `Node ${node.node_id}: a model cannot be the source of a reported ${node.content_kind}`, ref);
    }
    if (node.content_kind === 'finding' && !node.provenance.some((item) => item.source_type === 'paper' && item.finding_id)) {
      this.add('FINDING_WITHOUT_FINDING_ID', 'error', `Finding node ${node.node_id} does not reference an extracted finding_id`, ref);
    }
    if (sources.size === 1 && sources.has('model')) {
      this.add('MODEL_GENERATED_PROPOSITION', 'warning', `Node ${node.node_id} is model-generated; a researcher must review it`, ref);
    }
    node.provenance.forEach((item, index) => this.checkProvenance(node, item, `/nodes/${position}/provenance/${index}`));
  }

  private checkProvenance(node: A3InformationNode, item: A3Provenance, path: string): void {
    const ref = { node_id: node.node_id, path };
    const { index } = this;
    if (item.source_type === 'paper' && !item.study_id) {
      this.add('PAPER_PROVENANCE_WITHOUT_STUDY', 'error', `Paper provenance of node ${node.node_id} names no study_id`, ref);
    }
    if (item.study_id && !index.studies.has(item.study_id)) {
      this.add('UNKNOWN_STUDY_ID', 'error', `study_id ${item.study_id} is not an included study`, ref);
    }
    const finding = item.finding_id ? index.findings.get(item.finding_id) : undefined;
    if (item.finding_id && !finding) this.add('UNKNOWN_FINDING_ID', 'error', `finding_id ${item.finding_id} is not in the extracted data`, ref);
    if (finding && item.study_id && finding.study_id !== item.study_id) {
      this.add('FINDING_STUDY_MISMATCH', 'error', `finding_id ${item.finding_id} belongs to study ${finding.study_id}, not ${item.study_id}`, ref);
    }
    if (finding && node.content_kind === 'finding' && item.source_type === 'paper') {
      const content = normalizeLabel(node.content);
      const extracted = normalizeLabel(finding.value_text);
      if (content !== extracted && !content.includes(extracted)) {
        this.add('FINDING_CONTENT_DIFFERS', 'warning',
          `Node ${node.node_id} words the finding differently from the extracted value of ${finding.finding_id}; check it is not reinterpreted`, ref);
      }
    }
    if (item.claim_id && !index.claims.has(item.claim_id)) {
      this.add('UNKNOWN_CLAIM_ID', 'error', `claim_id ${item.claim_id} is not a synthesis theme of this project`, ref);
    }
    const document = item.document_id ? index.documents.get(item.document_id) : undefined;
    if (item.document_id && !document) this.add('UNKNOWN_DOCUMENT_ID', 'error', `document_id ${item.document_id} is not a known source document`, ref);
    if (document && item.study_id && document.study_id !== item.study_id) {
      this.add('DOCUMENT_STUDY_MISMATCH', 'error', `document_id ${item.document_id} belongs to study ${document.study_id}`, ref);
    }
    const evidence = item.evidence_id ? index.evidence.get(item.evidence_id) : undefined;
    if (item.evidence_id && !evidence) this.add('UNKNOWN_EVIDENCE_ID', 'error', `evidence_id ${item.evidence_id} is not in the extracted evidence`, ref);
    if (evidence && item.study_id && evidence.study_id !== item.study_id) {
      this.add('EVIDENCE_STUDY_MISMATCH', 'error', `evidence_id ${item.evidence_id} belongs to study ${evidence.study_id}`, ref);
    }
    if (evidence && item.finding_id && !evidence.finding_ids.includes(item.finding_id)) {
      this.add('EVIDENCE_FINDING_MISMATCH', 'error', `evidence_id ${item.evidence_id} does not support finding ${item.finding_id}`, ref);
    }
    if (item.source_type === 'synthesis' && !item.claim_id && !item.finding_id) {
      this.add('SYNTHESIS_PROVENANCE_UNANCHORED', 'warning', `Synthesis provenance of node ${node.node_id} names no claim_id or finding_id`, ref);
    }

    // Evidence the quote and location may come from, narrowed by every id the provenance gives.
    let candidates: CorpusEvidence[] = evidence ? [evidence]
      : finding ? finding.evidence_ids.flatMap((id) => index.evidence.get(id) ?? [])
        : item.study_id ? index.corpus.evidence.filter((candidate) => candidate.study_id === item.study_id) : [];
    if (item.document_id) candidates = candidates.filter((candidate) => candidate.document_id === item.document_id);

    if (item.source_quote !== undefined) {
      if (isPlaceholder(item.source_quote)) {
        this.add('PLACEHOLDER_QUOTE', 'error', `Node ${node.node_id} has a placeholder instead of a source quote`, ref);
        return;
      }
      if (!item.study_id) {
        this.add('QUOTE_WITHOUT_STUDY', 'error', `A source quote on node ${node.node_id} must name its study_id`, ref);
        return;
      }
      candidates = candidates.filter((candidate) => candidate.quote.includes(item.source_quote!));
      if (!candidates.length) {
        this.add('QUOTE_NOT_IN_SOURCE', 'error', `The source quote on node ${node.node_id} does not match any extracted evidence quote`, ref);
        return;
      }
      if (!candidates.some((candidate) => candidate.quote_hash_verified)) {
        this.add('QUOTE_HASH_UNVERIFIED', 'warning', `The source quote on node ${node.node_id} comes from evidence without a verified quote hash`, ref);
      }
      if (candidates.every((candidate) => candidate.consensus_value_match === 'mismatch')) {
        this.add('EVIDENCE_VALUE_MISMATCH', 'warning',
          `The quote on node ${node.node_id} was cited by a reviewer whose value differs from the consensus`, ref);
      }
    }

    if (item.source_location) this.checkLocation(node, item, candidates, ref);
  }

  private checkLocation(node: A3InformationNode, item: A3Provenance, candidates: CorpusEvidence[], ref: Partial<ValidationIssue>): void {
    const location = item.source_location!;
    if (location.table_or_figure) {
      this.add('LOCATION_UNVERIFIABLE', 'error', `Node ${node.node_id}: extracted evidence records no table or figure, so it cannot be verified`, ref);
    }
    if (!candidates.length) {
      this.add('LOCATION_UNVERIFIABLE', 'error', `Node ${node.node_id} gives a source location that no extracted evidence supports`, ref);
      return;
    }
    const matches = candidates.some((candidate) => {
      const source = candidate.source_location;
      const quoteStart = item.source_quote && source.char_start !== undefined
        ? source.char_start + candidate.quote.indexOf(item.source_quote)
        : undefined;
      const same = (key: 'page' | 'section' | 'paragraph') =>
        location[key] === undefined || location[key] === null || location[key] === source[key];
      const startOk = location.char_start === undefined || location.char_start === source.char_start || location.char_start === quoteStart;
      const endOk = location.char_end === undefined || location.char_end === source.char_end
        || (quoteStart !== undefined && location.char_end === quoteStart + item.source_quote!.length);
      return same('page') && same('section') && same('paragraph') && startOk && endOk;
    });
    if (!matches) {
      this.add('LOCATION_MISMATCH', 'error', `The source location on node ${node.node_id} does not match the extracted evidence`, ref);
    }
  }

  private checkRatings(): void {
    const flag = (extensions: Record<string, unknown> | undefined, where: string, ref: Partial<ValidationIssue> = {}) => {
      for (const key of Object.keys(extensions ?? {})) {
        if (RATING_KEYS.test(key)) {
          this.add('A3_CONTAINS_QUALITY_RATING', 'error',
            `${where} carries "${key}"; risk-of-bias and certainty ratings belong to A4 and may only be linked`, ref);
        }
      }
    };
    flag(this.graph.extensions, 'The graph');
    this.graph.nodes.forEach((node) => flag(node.extensions, `Node ${node.node_id}`, { node_id: node.node_id }));
    this.graph.edges.forEach((edge) => flag(edge.extensions, `Edge ${edge.edge_id}`, { edge_id: edge.edge_id }));
  }
}

/** Layer B: graph rules, edge conventions, provenance resolution and inference checks against the corpus. */
export function validateA3Semantics(graph: A3Artifact, corpus: SlrArtifactCorpus | CorpusIndex): ValidationIssue[] {
  const index = corpus instanceof CorpusIndex ? corpus : new CorpusIndex(corpus);
  return new SemanticChecker(graph, index).run();
}

/**
 * Runs both layers. The graph is never changed: an invalid graph keeps its nodes and provenance and is
 * reported as invalid so a researcher can fix it.
 */
export function validateA3(payload: unknown, corpus: SlrArtifactCorpus | CorpusIndex): ValidationReport {
  const layerA = validateA3Schema(payload);
  const layerBIssues = layerA.valid ? validateA3Semantics(payload as A3Artifact, corpus) : [];
  const layerBValid = layerA.valid && !layerBIssues.some((issue) => issue.severity === 'error');
  const all = [...layerA.issues, ...layerBIssues];
  const errorCount = all.filter((issue) => issue.severity === 'error').length;
  const warningCount = all.length - errorCount;
  return {
    status: layerA.valid && layerBValid ? 'valid' : 'invalid',
    layer_a: layerA,
    layer_b: { valid: layerBValid, skipped: !layerA.valid, issues: layerBIssues },
    needs_human_review: errorCount > 0 || warningCount > 0,
    error_count: errorCount,
    warning_count: warningCount,
  };
}
