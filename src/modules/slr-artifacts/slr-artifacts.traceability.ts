import { A3_SCHEMA_ID } from './slr-artifacts.a3.validation.js';
import { artifactBase, type GenerationContext } from './slr-artifacts.context.js';
import {
  SLR_ARTIFACT_SCHEMA_VERSION,
  SLR_GENERATOR_VERSION,
  type A10Artifact,
  type A10DecisionLogEntry,
  type ArtifactReviewStatus,
  type SlrArtifact,
  type SlrArtifactType,
} from './slr-artifacts.types.js';
import { contentHash, finiteNumber, isRecord, jsonSafe, text, uniqueSorted } from './slr-artifacts.utils.js';

type Data = Record<string, unknown>;

export interface PreviousRunSummary {
  run_id: string;
  generated_at: string;
  generated_by: string | null;
  corpus_hash: string;
  artifact_ids: string[];
  reviews: Array<{ artifact_type: SlrArtifactType; decision: string; note: string | null; reviewer_id: string; at: string }>;
}

/** Stored records A10 reports as they are, without interpreting them. */
export interface TraceabilitySource {
  protocol: Data | null;
  searchSources: Array<{ id: string; data: Data }>;
  selectionCriteria: Array<{ id: string; data: Data }>;
  prismaReport: { id: string; data: Data } | null;
  auditLogs: Array<{ paperId: string; data: Data }>;
  previousRuns: PreviousRunSummary[];
  generatedBy: string | null;
}

function criteria(value: unknown): A10Artifact['protocol']['inclusion_criteria'] {
  return (Array.isArray(value) ? value : []).filter(isRecord).flatMap((item) => (text(item.id) && text(item.description)
    ? [{ id: text(item.id)!, code: text(item.code), description: text(item.description)! }]
    : []));
}

function synthesisRules(context: GenerationContext, a8Axes: { rows: unknown; columns: unknown }): A10Artifact['synthesis_rules'] {
  const { options } = context;
  return [
    { rule_id: 'corpus.consensus_only', artifact_type: 'A10', description: 'Only completed extraction consensus values enter the corpus; reviewer drafts never become findings.' },
    { rule_id: 'corpus.evidence', artifact_type: 'A10', description: 'Evidence quotes and locations are copied from reviewer extraction records; quote_hash_verified marks quotes whose SHA-256 matches their stored hash.' },
    {
      rule_id: 'corpus.field_roles',
      artifact_type: 'A10',
      description: 'Field roles: explicit mapping, then built-in preset keys, then PICOC section names, then field-name heuristics. Every binding records its source.',
      parameters: { explicit_field_roles: options.fieldRoles ?? {} },
    },
    {
      rule_id: 'corpus.theme_evidence_link',
      artifact_type: 'A10',
      description: 'Theme evidence is read from synthesisThemes/{themeId}/evidence. Its extractedDataValueId is matched against the ids buildSourceValueId gives every (study, field) pair of the corpus, never split. Statuses: resolved, resolved_not_reported (kept, never support), unresolved (with a reason). Duplicates within a theme keep the earliest citation. The cited snapshot is kept for audit and never used as the current value; value_drift compares it with the current value on typed fields. Evidence embedded in theme documents is ignored.',
    },
    { rule_id: 'A1.theme_rows', artifact_type: 'A1', description: 'One row per researcher synthesis theme; supporting findings are the resolved values the theme cites. Citations of unreported values and unresolved citations are listed apart.' },
    { rule_id: 'A2.dimensions', artifact_type: 'A2', description: 'Every select field, and fields mapped to study_design or topic, is a classification dimension.' },
    {
      rule_id: 'A3.generation',
      artifact_type: 'A3',
      description: options.a3Mode === 'ai'
        ? 'A language model proposed the graph from the corpus; only the envelope was set afterwards.'
        : 'Reported findings become finding I-nodes; each researcher theme becomes an RA from the reported values it cites to the theme claim. A cited reported finding is the same node as that finding (same finding_id). No CA or PA is generated.',
      parameters: { mode: options.a3Mode, research_question_id: options.researchQuestionId ?? null },
    },
    {
      rule_id: 'A3.validation',
      artifact_type: 'A3',
      description: 'Layer A JSON Schema and Layer B semantic validation run on every graph; an invalid graph is kept and marked invalid, never repaired.',
      parameters: { schema_id: A3_SCHEMA_ID },
    },
    { rule_id: 'A4.no_certainty_rating', artifact_type: 'A4', description: 'Study quality comes from the QA phase; certainty per claim is never rated automatically.' },
    { rule_id: 'A5.grouping', artifact_type: 'A5', description: 'Studies are grouped by the normalized values of one role.', parameters: { group_by: options.contextGroupBy } },
    { rule_id: 'A6.co_reporting', artifact_type: 'A6', description: 'Mechanism and moderator relationships are co-occurrences within one study.' },
    { rule_id: 'A7.candidate_contradiction', artifact_type: 'A7', description: 'Studies with the same outcome value and different effect_direction values form an unverified candidate contradiction.' },
    { rule_id: 'A8.axes', artifact_type: 'A8', description: 'Cells count studies classified under both categories; empty = 0, sparse = 1..threshold.', parameters: { ...a8Axes, sparse_threshold: options.sparseThreshold } },
    { rule_id: 'A9.priority', artifact_type: 'A9', description: 'High: unverified contradictions and empty cells between categories with at least 2 studies each. Medium: other empty cells, single-study claims, claims without high-quality support, sparse cells without high-quality studies. Low: other sparse cells.' },
  ];
}

function decisionLog(context: GenerationContext, source: TraceabilitySource): A10DecisionLogEntry[] {
  const { corpus } = context.index;
  const entries: A10DecisionLogEntry[] = [
    ...source.auditLogs.map(({ paperId, data }) => ({
      at: text(data.createdAt),
      actor_id: text(data.actorId),
      kind: 'extraction_audit' as const,
      ref: paperId,
      detail: [text(data.action) ?? 'UNKNOWN', Array.isArray(data.fieldIds) ? `(${data.fieldIds.join(', ')})` : ''].filter(Boolean).join(' '),
    })),
    ...corpus.extraction_decisions.map((decision) => ({
      at: null,
      actor_id: null,
      kind: 'extraction_consensus_decision' as const,
      ref: decision.decision_id,
      detail: `${decision.kind} on ${decision.field_id}: ${decision.status}${decision.reason ? ` (${decision.reason})` : ''}`,
    })),
    ...corpus.quality.filter((quality) => quality.status === 'RESOLVED').map((quality) => ({
      at: quality.resolved_at,
      actor_id: quality.resolved_by,
      kind: 'quality_resolution' as const,
      ref: quality.study_id,
      detail: `${quality.final_decision} quality (${quality.method ?? 'UNKNOWN'}${finiteNumber(quality.final_score) !== null ? `, score ${quality.final_score}` : ''})`,
    })),
    ...source.previousRuns.flatMap((run) => run.reviews.map((review) => ({
      at: review.at,
      actor_id: review.reviewer_id,
      kind: 'artifact_review' as const,
      ref: `${run.run_id}/${review.artifact_type}`,
      detail: `${review.decision}${review.note ? `: ${review.note}` : ''}`,
    }))),
  ];
  return entries.sort((left, right) => (left.at ?? '￿').localeCompare(right.at ?? '￿'));
}

export function buildA10(
  context: GenerationContext,
  related: { artifacts: Exclude<SlrArtifact, A10Artifact>[]; source: TraceabilitySource },
): A10Artifact {
  const { index } = context;
  const { corpus } = index;
  const { source } = related;
  const protocol = source.protocol ?? {};
  const templates = new Map<string, { template_id: string; template_version: number; study_ids: string[] }>();
  for (const study of corpus.studies) {
    const { template_id: templateId, template_version: version } = study.extraction;
    if (!templateId || version === null || study.extraction.status !== 'COMPLETED') continue;
    const key = `${templateId}@${version}`;
    const entry = templates.get(key) ?? { template_id: templateId, template_version: version, study_ids: [] };
    entry.study_ids.push(study.study_id);
    templates.set(key, entry);
  }
  const a8 = related.artifacts.find((artifact) => artifact.artifact_type === 'A8');
  const status = (artifact: Exclude<SlrArtifact, A10Artifact>) => ({
    review_status: (artifact.metadata?.review_status ?? 'unreviewed') as ArtifactReviewStatus,
    validation_status: artifact.metadata?.validation_status ?? 'not_applicable',
  });

  return {
    ...artifactBase(context, 'A10', {
      name: 'a10-traceability-package',
      related: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'],
      limitations: [
        'Search sources, selection criteria and the PRISMA report are copied as stored; A10 does not check them.',
        'The manifest hashes A1-A9; A10 cannot contain its own hash.',
      ],
    }),
    protocol: {
      research_questions: corpus.research_questions,
      picoc: corpus.picoc,
      inclusion_criteria: criteria(protocol.inclusionCriteria),
      exclusion_criteria: criteria(protocol.exclusionCriteria),
      updated_at: text(protocol.updatedAt),
    },
    search_strategy: {
      sources: source.searchSources.map(({ id, data }) => ({ source_id: id, ...(jsonSafe(data) as Data) })),
    },
    selection: {
      criteria_groups: source.selectionCriteria.map(({ id, data }) => ({ criteria_id: id, ...(jsonSafe(data) as Data) })),
      prisma: source.prismaReport ? { report_id: source.prismaReport.id, ...(jsonSafe(source.prismaReport.data) as Data) } : null,
    },
    selected_studies: corpus.studies.map((study) => ({
      study_id: study.study_id,
      citation: {
        study_id: study.study_id, title: study.title, authors: study.authors, year: study.year, doi: study.doi, venue: study.venue,
      },
      extraction: study.extraction,
      quality_status: index.quality.get(study.study_id)?.status ?? 'NOT_ASSESSED',
    })),
    extraction_data: {
      corpus_version: corpus.corpus_version,
      corpus_hash: corpus.corpus_hash,
      templates: [...templates.values()].map((entry) => ({ ...entry, study_ids: uniqueSorted(entry.study_ids) })),
      field_roles: corpus.field_roles,
      finding_count: corpus.findings.length,
      evidence_count: corpus.evidence.length,
      verified_evidence_count: corpus.evidence.filter((item) => item.quote_hash_verified).length,
      corpus_issues: corpus.issues,
    },
    synthesis_rules: synthesisRules(context, {
      rows: a8 && a8.artifact_type === 'A8' ? a8.rows?.dimension ?? null : null,
      columns: a8 && a8.artifact_type === 'A8' ? a8.columns?.dimension ?? null : null,
    }),
    versions: {
      artifact_schema_version: SLR_ARTIFACT_SCHEMA_VERSION,
      a3_schema_id: A3_SCHEMA_ID,
      generator_version: SLR_GENERATOR_VERSION,
      corpus_version: corpus.corpus_version,
    },
    artifact_manifest: related.artifacts.map((artifact) => ({
      artifact_id: artifact.artifact_id,
      artifact_type: artifact.artifact_type,
      schema_version: artifact.schema_version,
      content_hash: contentHash(artifact),
      ...status(artifact),
    })),
    decision_log: decisionLog(context, source),
    change_log: [
      ...source.previousRuns,
      {
        run_id: context.runId,
        generated_at: context.generatedAt,
        generated_by: source.generatedBy,
        corpus_hash: corpus.corpus_hash,
        artifact_ids: Object.values(context.ids),
        reviews: [],
      },
    ].sort((left, right) => left.generated_at.localeCompare(right.generated_at))
      .map(({ reviews: _reviews, ...run }) => run),
  };
}
