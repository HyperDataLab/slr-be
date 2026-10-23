/**
 * Shared models for the SLR artifacts A1-A10.
 *
 * Every artifact is generated from one shared corpus (`SlrArtifactCorpus`) and refers to its records by
 * stable ids, so the same study, finding, claim or source location has the same id in every artifact:
 * - `study_id`: the included paper id.
 * - `document_id`: the full-text Markdown asset id that extraction evidence was taken from.
 * - `finding_id`: one extracted consensus value, `F:{paperId}:{fieldId}` (matrix cells add column and row).
 * - `evidence_id`: one verbatim evidence quote with its source coordinates.
 * - `claim_id`: one researcher-defined synthesis theme.
 *
 * A1-A10 are this application's artifact framework, not an official SLR standard.
 */

export const SLR_ARTIFACT_TYPES = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10'] as const;
export type SlrArtifactType = (typeof SLR_ARTIFACT_TYPES)[number];

export const SLR_ARTIFACT_TITLES: Record<SlrArtifactType, string> = {
  A1: 'Knowledge Synthesis Matrix',
  A2: 'Research Landscape & Taxonomy',
  A3: 'Scientific Argument Graph',
  A4: 'Evidence Quality & Confidence Matrix',
  A5: 'Context-Conditions-Outcomes Matrix',
  A6: 'Mechanism & Moderator Map',
  A7: 'Contradiction & Uncertainty Register',
  A8: 'Evidence Gap Map',
  A9: 'Research Agenda',
  A10: 'Traceability & Reproducibility Package',
};

export const SLR_ARTIFACT_SCHEMA_VERSION = '1.0.0';
/** v2 links theme evidence to extracted values by `extractedDataValueId`; v1 matched researcher excerpts. */
export const SLR_CORPUS_VERSION = 'slr-artifact-corpus-v2';
/** Corpus snapshots stored with earlier runs that can still be read and validated against. */
export const SLR_STORED_CORPUS_VERSIONS = ['slr-artifact-corpus-v1', SLR_CORPUS_VERSION] as const;
export type StoredCorpusVersion = (typeof SLR_STORED_CORPUS_VERSIONS)[number];
export const SLR_GENERATOR_VERSION = '1.1.0';

/** What a template field means for synthesis. Templates are user-defined, so this mapping is explicit data. */
export const FIELD_ROLES = [
  'finding',
  'conclusion',
  'outcome',
  'limitation',
  'population_context',
  'intervention',
  'comparator',
  'context',
  'study_design',
  'publication_year',
  'implementation_condition',
  'mechanism',
  'moderator',
  'effect_direction',
  'topic',
] as const;
export type FieldRole = (typeof FIELD_ROLES)[number];

/** Where a field role came from, so the mapping is traceable in A10. */
export type FieldRoleSource = 'explicit' | 'preset' | 'picoc_section' | 'name_heuristic' | 'unmapped';

export interface SourceLocation {
  page: number | null;
  section: string | null;
  /** 0-based paragraph index of the GROBID Markdown coordinate map, as stored on extraction evidence. */
  paragraph: number | null;
  table_or_figure: string | null;
  char_start?: number;
  char_end?: number;
}

export interface StudyCitation {
  study_id: string;
  title: string;
  authors: string[];
  year: number | null;
  doi: string | null;
  venue: string | null;
}

export interface CorpusStudy extends StudyCitation {
  keywords: string[];
  extraction: {
    status: 'COMPLETED' | 'NOT_COMPLETED';
    template_id: string | null;
    template_version: number | null;
    consensus_version: number | null;
    completed_at: string | null;
  };
  document_ids: string[];
}

export interface CorpusDocument {
  document_id: string;
  study_id: string;
  kind: 'fulltext_markdown';
  source_revisions: string[];
  source_hashes: string[];
}

export interface CorpusFinding {
  finding_id: string;
  study_id: string;
  template_id: string;
  template_version: number;
  field_id: string;
  field_name: string;
  section_name: string;
  role: FieldRole | null;
  role_source: FieldRoleSource;
  /** The consensus value as extracted by the reviewers (not a verbatim quote of the paper). */
  value_text: string;
  /** Option labels for select fields, otherwise `[value_text]`. */
  values: string[];
  option_ids: string[];
  is_not_reported: boolean;
  matrix: { column_id: string; column_name: string; row_index: number | null } | null;
  evidence_ids: string[];
}

export interface CorpusEvidence {
  evidence_id: string;
  study_id: string;
  field_id: string;
  finding_ids: string[];
  document_id: string;
  source_revision: string;
  source_hash: string | null;
  source_location: SourceLocation;
  /** Verbatim text of the paper, as stored on the reviewer's extraction evidence. */
  quote: string;
  quote_hash: string | null;
  /** True when `quote_hash` is the SHA-256 of `quote`. */
  quote_hash_verified: boolean;
  reviewer_ids: string[];
  /** Whether a reviewer who cited this quote recorded the same value as the consensus. */
  consensus_value_match: 'match' | 'mismatch' | 'unknown';
}

/** How a theme evidence item resolved against the corpus. */
export type ThemeEvidenceLinkStatus = 'resolved' | 'resolved_not_reported' | 'unresolved';

export type ThemeEvidenceUnresolvedReason =
  | 'missing_value_id'
  | 'ambiguous_id'
  | 'study_not_included'
  | 'extraction_not_completed'
  | 'matrix_not_citable'
  | 'value_missing'
  | 'unknown_reference';

/**
 * The value as Synthesis stored it when the researcher cited it. It is history, kept for audit: it is
 * never used as the current extraction value.
 */
export interface CitedSnapshot {
  paper_id: string | null;
  paper_title: string | null;
  field_id: string | null;
  field_name: string | null;
  display_value: string | null;
  string_value: string | null;
  numeric_value: number | null;
  boolean_value: boolean | null;
  option_id: string | null;
}

/** One theme evidence document (`synthesisThemes/{themeId}/evidence/{evidenceId}`). */
export interface CorpusClaimItem {
  item_id: string;
  extracted_data_value_id: string | null;
  link_status: ThemeEvidenceLinkStatus;
  unresolved_reason: ThemeEvidenceUnresolvedReason | null;
  /** The cited consensus value; set for resolved items only. */
  finding_id: string | null;
  /** A corpus study: the cited value's study, or the cited paper when it is included but has no citable value. */
  study_id: string | null;
  /** Whether the cited value changed since it was cited; `unknown` when it cannot be compared. */
  value_drift: 'unchanged' | 'changed' | 'unknown';
  /** Researcher-entered note; not source text. */
  notes: string | null;
  cited_snapshot: CitedSnapshot | null;
  created_by: string | null;
  created_at: string | null;
}

/** A researcher-defined synthesis theme, used as a synthesis group and a synthesized claim. */
export interface CorpusClaim {
  claim_id: string;
  origin: 'researcher_theme';
  title: string;
  description: string | null;
  research_question_id: string | null;
  items: CorpusClaimItem[];
}

export interface CorpusQualityAssessment {
  reviewer_id: string;
  total_score: number | null;
  max_score: number | null;
  notes: string | null;
  criterion_scores: Array<{ criterion_id: string; score: number | null; comment: string | null }>;
  updated_at: string | null;
}

export interface CorpusQuality {
  study_id: string;
  status: 'RESOLVED' | 'UNRESOLVED' | 'NOT_ASSESSED';
  final_decision: 'HIGH' | 'LOW' | null;
  final_score: number | null;
  method: 'MANUAL' | 'AUTO' | null;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_notes: string | null;
  assessments: CorpusQualityAssessment[];
}

export interface CorpusQualityInstrument {
  strategy_id: string;
  description: string | null;
  criteria: Array<{ criterion_id: string; checklist_id: string; checklist_name: string; question: string; weight: number | null }>;
}

/** A reviewer disagreement or missing value recorded while building the extraction consensus. */
export interface CorpusExtractionDecision {
  decision_id: string;
  study_id: string;
  field_id: string;
  kind: string;
  status: string;
  reason: string | null;
  reviewer_values: string[];
  resolution: string | null;
}

export interface CorpusFieldRoleBinding {
  template_id: string;
  template_version: number;
  field_id: string;
  field_name: string;
  section_name: string;
  field_type: number;
  role: FieldRole | null;
  source: FieldRoleSource;
  options: Array<{ option_id: string; label: string }>;
}

export interface CorpusIssue {
  code: string;
  message: string;
  study_id?: string;
  claim_id?: string;
}

export interface SlrArtifactCorpus {
  /** Newly built corpora are always `SLR_CORPUS_VERSION`; older values appear only in stored snapshots. */
  corpus_version: StoredCorpusVersion;
  project_id: string;
  /** SHA-256 of the corpus content (everything except `built_at` and the hash itself). */
  corpus_hash: string;
  built_at: string;
  project: { title: string | null };
  research_questions: Array<{ rq_id: string; code: string | null; question: string }>;
  picoc: { population: string[]; intervention: string[]; comparison: string[]; outcome: string[]; context: string[] };
  studies: CorpusStudy[];
  documents: CorpusDocument[];
  findings: CorpusFinding[];
  evidence: CorpusEvidence[];
  claims: CorpusClaim[];
  quality: CorpusQuality[];
  quality_instruments: CorpusQualityInstrument[];
  extraction_decisions: CorpusExtractionDecision[];
  field_roles: CorpusFieldRoleBinding[];
  issues: CorpusIssue[];
}

/** A classification dimension: a select field, or every field mapped to one role. */
export type DimensionRef = { field_id: string } | { role: FieldRole };

export interface ArtifactGenerationOptions {
  fieldRoles?: Record<string, FieldRole | null>;
  a3Mode: 'deterministic' | 'ai';
  researchQuestionId?: string;
  contextGroupBy: 'outcome' | 'intervention' | 'population_context' | 'context';
  gapMap?: { rows: DimensionRef; columns: DimensionRef };
  /** A gap-map cell with at least one and at most this many studies is sparse. */
  sparseThreshold: number;
}

export const DEFAULT_GENERATION_OPTIONS: ArtifactGenerationOptions = {
  a3Mode: 'deterministic',
  contextGroupBy: 'outcome',
  sparseThreshold: 1,
};

export type ArtifactReviewStatus = 'unreviewed' | 'needs_human_review' | 'approved' | 'rejected';
export type ArtifactValidationStatus = 'valid' | 'invalid' | 'not_applicable';

export interface ArtifactMetadata {
  project_id: string;
  run_id: string;
  generated_at: string;
  corpus: { corpus_version: string; corpus_hash: string };
  generator: {
    kind: 'deterministic' | 'ai';
    name: string;
    version: string;
    provider?: string;
    model?: string;
    post_processing?: string[];
  };
  review_status: ArtifactReviewStatus;
  validation_status: ArtifactValidationStatus;
  limitations: string[];
  related_artifacts: string[];
}

export interface ArtifactBase<T extends SlrArtifactType> {
  artifact_id: string;
  artifact_type: T;
  schema_version: string;
  title: string;
  metadata: ArtifactMetadata;
}

/** A compact, provenance-carrying reference to one extracted value. */
export interface FindingRef {
  finding_id: string;
  study_id: string;
  field_id: string;
  field_name: string;
  role: FieldRole | null;
  text: string;
  is_not_reported: boolean;
  evidence_ids: string[];
}

export interface ValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  path?: string;
  node_id?: string;
  edge_id?: string;
}

export interface ValidationReport {
  status: 'valid' | 'invalid';
  layer_a: { valid: boolean; issues: ValidationIssue[] };
  /** Semantic checks run only on a payload that passed the schema, so they never guess at malformed shapes. */
  layer_b: { valid: boolean; skipped: boolean; issues: ValidationIssue[] };
  /** Warnings and inference checks that a researcher must look at; they do not make the graph invalid. */
  needs_human_review: boolean;
  error_count: number;
  warning_count: number;
}

// A1 ------------------------------------------------------------------------------------------------

export interface A1Row {
  row_id: string;
  synthesis_group: { claim_id: string; title: string; research_question_id: string | null };
  synthesized_finding: { text: string; origin: 'researcher'; claim_id: string };
  /** Resolved citations: each is the exact consensus value the theme cites. */
  supporting_findings: Array<{
    item_id: string;
    study_id: string;
    cited_finding: FindingRef;
    value_drift: CorpusClaimItem['value_drift'];
    notes: string | null;
    cited_snapshot: CitedSnapshot | null;
    /** The study's reported findings and conclusions, for context; the theme did not cite them. */
    related_findings: FindingRef[];
  }>;
  /** Citations of a value the study did not report: kept with provenance, never counted as support. */
  not_reported_items: Array<{
    item_id: string;
    study_id: string;
    cited_finding: FindingRef;
    notes: string | null;
    cited_snapshot: CitedSnapshot | null;
  }>;
  /** Citations that do not resolve to an extracted value of the corpus. */
  unresolved_items: Array<{
    item_id: string;
    extracted_data_value_id: string | null;
    unresolved_reason: ThemeEvidenceUnresolvedReason;
    study_id: string | null;
    notes: string | null;
    cited_snapshot: CitedSnapshot | null;
  }>;
  outcomes: FindingRef[];
  limitations: FindingRef[];
  study_ids: string[];
  citations: StudyCitation[];
}

export interface A1Artifact extends ArtifactBase<'A1'> {
  rows: A1Row[];
  /** Findings of synthesized studies that no synthesis group cites yet. */
  unsynthesized_findings: FindingRef[];
}

// A2 ------------------------------------------------------------------------------------------------

export interface A2Category {
  category_id: string;
  label: string;
  study_count: number;
  study_ids: string[];
  finding_ids: string[];
}

export interface A2Dimension {
  dimension_id: string;
  name: string;
  source: { kind: 'select_field' | 'text_field' | 'role'; field_ids: string[]; role: FieldRole | null };
  categories: A2Category[];
  not_reported_study_ids: string[];
  missing_study_ids: string[];
}

export interface A2TaxonomyNode {
  node_id: string;
  label: string;
  level: 'root' | 'dimension' | 'category';
  study_count: number;
  study_ids: string[];
  children: A2TaxonomyNode[];
}

export interface A2Distribution {
  key: string;
  label: string;
  study_count: number;
  study_ids: string[];
}

export interface A2Artifact extends ArtifactBase<'A2'> {
  total_included_studies: number;
  synthesized_study_ids: string[];
  dimensions: A2Dimension[];
  taxonomy: A2TaxonomyNode;
  distributions: {
    by_year: A2Distribution[];
    by_venue: A2Distribution[];
    by_keyword: A2Distribution[];
    by_context: A2Distribution[];
    by_research_question: A2Distribution[];
  };
}

// A3 ------------------------------------------------------------------------------------------------

export interface A3Provenance {
  source_type: 'paper' | 'synthesis' | 'researcher' | 'model';
  study_id?: string;
  finding_id?: string;
  claim_id?: string;
  evidence_id?: string;
  document_id?: string;
  source_location?: SourceLocation;
  source_quote?: string;
}

export type A3ContentKind = 'finding' | 'claim' | 'premise' | 'conclusion' | 'definition' | 'assumption' | 'observation';

export interface A3InformationNode {
  node_id: string;
  type: 'I';
  content: string;
  content_kind: A3ContentKind;
  provenance: A3Provenance[];
  extensions?: Record<string, unknown>;
}

export interface A3SchemeNode {
  node_id: string;
  type: 'S';
  scheme_type: 'RA' | 'CA' | 'PA';
  label: string;
  scheme_id?: string;
  description?: string;
  extensions?: Record<string, unknown>;
}

export type A3Node = A3InformationNode | A3SchemeNode;

export type A3EdgeRole =
  | 'premise'
  | 'conclusion'
  | 'attacking_information'
  | 'attacked_information'
  | 'attacked_scheme'
  | 'preferred'
  | 'dispreferred';

export interface A3Edge {
  edge_id: string;
  source: string;
  target: string;
  role: A3EdgeRole;
  extensions?: Record<string, unknown>;
}

export interface A3Artifact {
  artifact_id: string;
  artifact_type: 'A3';
  schema_version: string;
  title?: string;
  research_question?: string;
  metadata?: ArtifactMetadata & { validation?: ValidationReport };
  nodes: A3Node[];
  edges: A3Edge[];
  extensions?: Record<string, unknown>;
}

// A4 ------------------------------------------------------------------------------------------------

export interface A4StudyAssessment {
  study_id: string;
  citation: StudyCitation;
  assessment_type: 'quality_checklist';
  status: CorpusQuality['status'];
  final_decision: CorpusQuality['final_decision'];
  final_score: number | null;
  max_score: number | null;
  method: CorpusQuality['method'];
  rationale: {
    resolution_notes: string | null;
    criterion_comments: Array<{ reviewer_id: string; criterion_id: string; question: string | null; score: number | null; comment: string }>;
    reviewer_notes: Array<{ reviewer_id: string; notes: string }>;
    available: boolean;
  };
  reviewer_count: number;
}

export interface A4CertaintyEntry {
  target: { kind: 'claim'; claim_id: string; title: string };
  method: null;
  rating: null;
  status: 'not_assessed';
  reason: string;
  /** Descriptive counts only; this is not a certainty rating. */
  evidence_profile: {
    supporting_study_ids: string[];
    high_quality_study_ids: string[];
    low_quality_study_ids: string[];
    unresolved_or_not_assessed_study_ids: string[];
  };
}

export interface A4Artifact extends ArtifactBase<'A4'> {
  instruments: CorpusQualityInstrument[];
  study_assessments: A4StudyAssessment[];
  certainty: A4CertaintyEntry[];
  summary: { high: number; low: number; unresolved: number; not_assessed: number };
}

// A5 ------------------------------------------------------------------------------------------------

export interface A5Row {
  study_id: string;
  population_context: FindingRef[];
  context: FindingRef[];
  intervention: FindingRef[];
  comparator: FindingRef[];
  implementation_conditions: FindingRef[];
  outcomes: FindingRef[];
  findings: FindingRef[];
  limitations: FindingRef[];
}

export interface A5Group {
  group_id: string;
  label: string;
  study_ids: string[];
  rows: A5Row[];
  boundary_conditions: {
    basis: 'observed_scope';
    observed_populations: string[];
    observed_contexts: string[];
    observed_interventions: string[];
    reported_limitations: FindingRef[];
  };
}

export interface A5Artifact extends ArtifactBase<'A5'> {
  group_by: ArtifactGenerationOptions['contextGroupBy'];
  groups: A5Group[];
  ungrouped_study_ids: string[];
}

// A6 ------------------------------------------------------------------------------------------------

export interface A6Node {
  node_id: string;
  kind: 'intervention' | 'mechanism' | 'moderator' | 'outcome';
  label: string;
  study_ids: string[];
  finding_ids: string[];
}

export interface A6Edge {
  edge_id: string;
  source: string;
  target: string;
  relation: 'acts_through' | 'leads_to' | 'moderates';
  basis: 'co_reported_in_study';
  study_ids: string[];
}

export interface A6Row {
  study_id: string;
  interventions: FindingRef[];
  mechanisms: FindingRef[];
  moderators: FindingRef[];
  outcomes: FindingRef[];
  evidence_status: 'quote_supported' | 'extracted_without_quote';
}

export interface A6Artifact extends ArtifactBase<'A6'> {
  graph: { nodes: A6Node[]; edges: A6Edge[] };
  table: A6Row[];
  mechanisms: Array<{
    node_id: string;
    label: string;
    study_ids: string[];
    evidence_status: 'reported_in_single_study' | 'reported_in_multiple_studies';
    quote_supported_study_ids: string[];
  }>;
}

// A7 ------------------------------------------------------------------------------------------------

export type ComparabilityValue = 'same' | 'different' | 'unknown';

export interface A7Entry {
  entry_id: string;
  register_type: 'contradiction' | 'uncertainty';
  category: 'candidate_contradiction' | 'argument_conflict' | 'extraction_disagreement' | 'missing_data' | 'evidence_quality';
  status: 'unverified' | 'open' | 'resolved';
  description: string;
  /** `study_id` is null only for an A3 position that has no study provenance (a model or researcher claim). */
  positions: Array<{ study_id: string | null; finding_ids: string[]; value: string }>;
  comparability?: Record<'population_context' | 'intervention' | 'outcome' | 'study_design' | 'context', ComparabilityValue>;
  possible_explanations: string[];
  sources: { study_ids: string[]; finding_ids: string[]; claim_ids: string[]; a3_node_ids: string[] };
}

export interface A7Artifact extends ArtifactBase<'A7'> {
  entries: A7Entry[];
  summary: { contradictions: number; uncertainties: number };
}

// A8 ------------------------------------------------------------------------------------------------

export interface A8Axis {
  dimension: { name: string; field_ids: string[]; role: FieldRole | null };
  categories: Array<{ category_id: string; label: string }>;
  categories_complete: boolean;
}

export interface A8Cell {
  cell_id: string;
  row_category_id: string;
  column_category_id: string;
  study_count: number;
  study_ids: string[];
  quality: { high: number; low: number; unresolved_or_not_assessed: number };
  status: 'empty' | 'sparse' | 'covered';
}

export interface A8Artifact extends ArtifactBase<'A8'> {
  rows: A8Axis | null;
  columns: A8Axis | null;
  cells: A8Cell[];
  sparse_threshold: number;
  summary: { empty: number; sparse: number; covered: number };
}

// A9 ------------------------------------------------------------------------------------------------

export interface A9Item {
  agenda_item_id: string;
  rank: number;
  gap: {
    gap_type: 'empty_cell' | 'sparse_cell' | 'unverified_contradiction' | 'single_study_claim' | 'low_quality_evidence';
    description: string;
    source_refs: Array<{ artifact_type: SlrArtifactType; ref_id: string }>;
  };
  proposed_question: { text: string; origin: 'template' };
  rationale: string;
  supporting_evidence: { study_ids: string[]; finding_ids: string[] };
  priority: 'high' | 'medium' | 'low';
  priority_rationale: string;
  feasibility: { rating: null; rationale: string; indicators: Record<string, number> };
}

export interface A9Artifact extends ArtifactBase<'A9'> {
  items: A9Item[];
}

// A10 -----------------------------------------------------------------------------------------------

export interface A10DecisionLogEntry {
  at: string | null;
  actor_id: string | null;
  kind: 'extraction_audit' | 'extraction_consensus_decision' | 'quality_resolution' | 'artifact_review';
  ref: string;
  detail: string;
}

export interface A10Artifact extends ArtifactBase<'A10'> {
  protocol: {
    research_questions: SlrArtifactCorpus['research_questions'];
    picoc: SlrArtifactCorpus['picoc'];
    inclusion_criteria: Array<{ id: string; code: string | null; description: string }>;
    exclusion_criteria: Array<{ id: string; code: string | null; description: string }>;
    updated_at: string | null;
  };
  search_strategy: { sources: Array<Record<string, unknown>> };
  selection: { criteria_groups: Array<Record<string, unknown>>; prisma: Record<string, unknown> | null };
  selected_studies: Array<{
    study_id: string;
    citation: StudyCitation;
    extraction: CorpusStudy['extraction'];
    quality_status: CorpusQuality['status'];
  }>;
  extraction_data: {
    corpus_version: string;
    corpus_hash: string;
    templates: Array<{ template_id: string; template_version: number; study_ids: string[] }>;
    field_roles: CorpusFieldRoleBinding[];
    finding_count: number;
    evidence_count: number;
    verified_evidence_count: number;
    corpus_issues: CorpusIssue[];
  };
  synthesis_rules: Array<{ rule_id: string; artifact_type: SlrArtifactType; description: string; parameters?: Record<string, unknown> }>;
  versions: {
    artifact_schema_version: string;
    a3_schema_id: string;
    generator_version: string;
    corpus_version: string;
  };
  artifact_manifest: Array<{
    artifact_id: string;
    artifact_type: SlrArtifactType;
    schema_version: string;
    content_hash: string;
    review_status: ArtifactReviewStatus;
    validation_status: ArtifactValidationStatus;
  }>;
  decision_log: A10DecisionLogEntry[];
  change_log: Array<{ run_id: string; generated_at: string; generated_by: string | null; corpus_hash: string; artifact_ids: string[] }>;
}

export type SlrArtifact =
  | A1Artifact | A2Artifact | A3Artifact | A4Artifact | A5Artifact
  | A6Artifact | A7Artifact | A8Artifact | A9Artifact | A10Artifact;

export interface SlrArtifactBundle {
  run_id: string;
  corpus: SlrArtifactCorpus;
  artifacts: {
    A1: A1Artifact; A2: A2Artifact; A3: A3Artifact; A4: A4Artifact; A5: A5Artifact;
    A6: A6Artifact; A7: A7Artifact; A8: A8Artifact; A9: A9Artifact; A10: A10Artifact;
  };
}
