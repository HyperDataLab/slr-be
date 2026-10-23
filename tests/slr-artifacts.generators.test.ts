import { describe, expect, it } from 'vitest';
import { buildArtifactCorpus } from '../src/modules/slr-artifacts/slr-artifacts.corpus.js';
import { generateArtifactBundle, type GenerateBundleInput } from '../src/modules/slr-artifacts/slr-artifacts.generate.js';
import type { TraceabilitySource } from '../src/modules/slr-artifacts/slr-artifacts.traceability.js';
import {
  DEFAULT_GENERATION_OPTIONS,
  SLR_ARTIFACT_TYPES,
  type ArtifactGenerationOptions,
  type SlrArtifactBundle,
  type SlrArtifactCorpus,
} from '../src/modules/slr-artifacts/slr-artifacts.types.js';
import { contentHash } from '../src/modules/slr-artifacts/slr-artifacts.utils.js';
import { BUILT_AT, FIELDS, fixtureSource } from './fixtures/slr-artifacts/fixture-corpus.js';

const RUN_ID = 'run-20261001000000-abc123';
const traceability = (): TraceabilitySource => ({
  protocol: fixtureSource().protocol,
  searchSources: [{ id: 'src_fx_1', data: { name: 'Fixture index', strategies: [{ query: 'chatbot AND tutoring' }] } }],
  selectionCriteria: [],
  prismaReport: { id: 'prisma_fx_1', data: { generatedAt: BUILT_AT, statistics: { studiesIncluded: 3 } } },
  auditLogs: [{ paperId: 'paper_fx_1', data: { action: 'CONSENSUS_COMPLETED', actorId: 'owner_fx', fieldIds: [], createdAt: BUILT_AT } }],
  previousRuns: [],
  generatedBy: 'owner_fx',
});

async function generate(options: Partial<ArtifactGenerationOptions> = {}, extra: Partial<GenerateBundleInput> = {}) {
  const merged = { ...DEFAULT_GENERATION_OPTIONS, ...options };
  const corpus = buildArtifactCorpus(fixtureSource(), { builtAt: BUILT_AT, fieldRoles: merged.fieldRoles });
  return generateArtifactBundle({ corpus, runId: RUN_ID, generatedAt: BUILT_AT, options: merged, traceability: traceability(), ...extra });
}

/** Collects every id an artifact refers to, wherever it is nested. */
function referencedIds(value: unknown, found: Record<string, Set<string>> = {}): Record<string, Set<string>> {
  const add = (kind: string, id: unknown) => {
    if (typeof id === 'string') (found[kind] ??= new Set()).add(id);
  };
  if (Array.isArray(value)) value.forEach((item) => referencedIds(item, found));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      const kind = key.replace(/_ids?$/, '');
      if (['study', 'finding', 'evidence', 'document', 'claim'].includes(kind) && /_ids?$/.test(key)) {
        (Array.isArray(item) ? item : [item]).forEach((id) => add(kind, id));
      } else {
        referencedIds(item, found);
      }
    }
  }
  return found;
}

function expectIdsResolve(bundle: SlrArtifactBundle, corpus: SlrArtifactCorpus) {
  const known: Record<string, Set<string>> = {
    study: new Set(corpus.studies.map((study) => study.study_id)),
    finding: new Set(corpus.findings.map((finding) => finding.finding_id)),
    evidence: new Set(corpus.evidence.map((item) => item.evidence_id)),
    document: new Set(corpus.documents.map((document) => document.document_id)),
    claim: new Set(corpus.claims.map((claim) => claim.claim_id)),
  };
  for (const type of SLR_ARTIFACT_TYPES) {
    // A10 lists the corpus issues verbatim, including the theme item that cites a paper outside the corpus.
    const artifact = type === 'A10' ? { ...bundle.artifacts.A10, extraction_data: { ...bundle.artifacts.A10.extraction_data, corpus_issues: [] } } : bundle.artifacts[type];
    for (const [kind, ids] of Object.entries(referencedIds(artifact))) {
      for (const id of ids) expect(known[kind].has(id), `${type} refers to unknown ${kind} ${id}`).toBe(true);
    }
  }
}

describe('artifact bundle', () => {
  it('generates all ten artifacts from one corpus with run-scoped ids', async () => {
    const bundle = await generate();
    for (const type of SLR_ARTIFACT_TYPES) {
      const artifact = bundle.artifacts[type];
      expect(artifact.artifact_type).toBe(type);
      expect(artifact.artifact_id).toBe(`${RUN_ID}-${type}`);
      expect(artifact.metadata!.corpus.corpus_hash).toBe(bundle.corpus.corpus_hash);
      expect(artifact.metadata!.run_id).toBe(RUN_ID);
    }
    expect(bundle.artifacts.A3.extensions).toMatchObject({ a4_assessment_ref: `${RUN_ID}-A4`, a1_synthesis_ref: `${RUN_ID}-A1` });
  });

  it('refers only to studies, findings, evidence, documents and claims that exist in the corpus', async () => {
    const bundle = await generate();
    expectIdsResolve(bundle, bundle.corpus);
    const a3 = referencedIds(bundle.artifacts.A3);
    expect([a3.study?.size, a3.finding?.size, a3.evidence?.size, a3.document?.size, a3.claim?.size].every((size) => (size ?? 0) > 0)).toBe(true);
    expect(referencedIds(bundle.artifacts.A1).finding?.size).toBeGreaterThan(0);
  });

  it('is deterministic for the same corpus and options', async () => {
    const [first, second] = await Promise.all([generate(), generate()]);
    expect(second.artifacts).toEqual(first.artifacts);
  });
});

describe('A3 in the bundle', () => {
  it('builds a valid graph that mirrors researcher themes and invents no conflict', async () => {
    const { artifacts: { A3 } } = await generate();
    expect(A3.metadata!.validation!.status).toBe('valid');
    expect(A3.metadata!.validation_status).toBe('valid');
    expect(A3.metadata!.review_status).toBe('needs_human_review');
    const schemes = A3.nodes.filter((node) => node.type === 'S');
    expect(schemes.map((node) => node.type === 'S' && node.scheme_type)).toEqual(['RA', 'RA']);
    const findings = A3.nodes.filter((node) => node.type === 'I' && node.content_kind === 'finding');
    expect(findings).toHaveLength(2);
    expect(findings.every((node) => node.type === 'I' && node.provenance.every((item) => item.source_type === 'paper' && item.finding_id))).toBe(true);
    expect(A3.research_question).toBe('Does chatbot tutoring change course completion?');
  });

  it('uses the cited values as RA premises, reusing a finding node only for the same finding_id', async () => {
    const { artifacts: { A3 } } = await generate();
    const byId = new Map(A3.nodes.map((node) => [node.node_id, node]));
    const findingNodeOf = (findingId: string) => A3.nodes.find((node) => node.type === 'I' && node.content_kind === 'finding'
      && node.provenance.some((item) => item.finding_id === findingId))!;
    const premisesOf = (claimId: string) => {
      const ra = A3.nodes.find((node) => node.type === 'S' && node.extensions?.claim_id === claimId)!;
      return A3.edges.filter((edge) => edge.target === ra.node_id && edge.role === 'premise').map((edge) => byId.get(edge.source)!);
    };

    const themeOne = premisesOf('theme_fx_1');
    expect(themeOne.map((node) => node.node_id)).toEqual([
      findingNodeOf(`F:paper_fx_1:${FIELDS.findings}`).node_id,
      findingNodeOf(`F:paper_fx_2:${FIELDS.findings}`).node_id,
    ]);
    // The mechanism is not a reported finding, so it is a premise node of its own with paper provenance.
    const [mechanism] = premisesOf('theme_fx_2');
    expect(mechanism).toMatchObject({ type: 'I', content_kind: 'premise', content: 'Immediate feedback' });
    expect(mechanism.type === 'I' && mechanism.provenance[0]).toMatchObject({
      source_type: 'paper', study_id: 'paper_fx_1', finding_id: `F:paper_fx_1:${FIELDS.mechanism}`, document_id: 'md_fx_1',
    });
    expect(A3.extensions!.omitted_items).toEqual([
      { claim_id: 'theme_fx_2', item_id: 'ev_fx_4', link_status: 'unresolved', reason: 'study_not_included', finding_id: null },
      { claim_id: 'theme_fx_2', item_id: 'ev_fx_5', link_status: 'resolved_not_reported', reason: 'not_reported', finding_id: `F:paper_fx_2:${FIELDS.limitations}` },
    ]);
    const ra = A3.nodes.find((node) => node.type === 'S' && node.extensions?.claim_id === 'theme_fx_1')!;
    expect(ra.extensions!.cited_items).toEqual([
      { item_id: 'ev_fx_1', finding_id: `F:paper_fx_1:${FIELDS.findings}`, notes: 'Study A reports higher completion with chatbot tutoring.', value_drift: 'unchanged' },
      { item_id: 'ev_fx_2', finding_id: `F:paper_fx_2:${FIELDS.findings}`, notes: 'Study B reports no significant change.', value_drift: 'unchanged' },
    ]);
    expect(A3.metadata!.validation!.layer_b.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
  });

  it('never merges findings whose text is equal but whose identity differs', async () => {
    const source = fixtureSource();
    (source.papers[1].consensus!.values as Record<string, unknown>)[FIELDS.findings] = 'Higher course completion with chatbot tutoring than with no tutoring.';
    const corpus = buildArtifactCorpus(source, { builtAt: BUILT_AT });
    const { artifacts: { A3 } } = await generateArtifactBundle({
      corpus, runId: RUN_ID, generatedAt: BUILT_AT, options: DEFAULT_GENERATION_OPTIONS, traceability: traceability(),
    });
    const ra = A3.nodes.find((node) => node.type === 'S' && node.extensions?.claim_id === 'theme_fx_1')!;
    const premises = A3.edges.filter((edge) => edge.target === ra.node_id && edge.role === 'premise').map((edge) => edge.source);
    expect(new Set(premises).size).toBe(2);
  });

  it('keeps an invalid AI graph as it is and marks it invalid', async () => {
    const bundle = await generate({ a3Mode: 'ai' }, {
      a3Generator: {
        generate: async (context) => {
          const { attachA3Metadata } = await import('../src/modules/slr-artifacts/slr-artifacts.a3.builder.js');
          return attachA3Metadata(context, {
            artifact_id: context.ids.A3, artifact_type: 'A3', schema_version: '1.0.0',
            nodes: [{ node_id: 'I1', type: 'I', content: 'Invented', content_kind: 'finding', provenance: [{ source_type: 'model' }] }],
            edges: [{ edge_id: 'E1', source: 'I1', target: 'S9', role: 'premise' }],
          }, { name: 'test', kind: 'ai', limitations: [] });
        },
      },
    });
    const { A3, A7 } = bundle.artifacts;
    expect(A3.metadata!.validation_status).toBe('invalid');
    expect(A3.nodes).toHaveLength(1);
    expect(A7.entries.some((entry) => entry.category === 'argument_conflict')).toBe(false);
    expect(A7.metadata.limitations.join(' ')).toContain('A3 failed validation');
  });
});

describe('A1, A2, A4, A5 and A6', () => {
  it('A1 has one row per theme and lists findings no theme cites', async () => {
    const { artifacts: { A1 } } = await generate();
    expect(A1.rows.map((row) => [row.synthesis_group.claim_id, row.study_ids])).toEqual([
      ['theme_fx_1', ['paper_fx_1', 'paper_fx_2']],
      ['theme_fx_2', ['paper_fx_1']],
    ]);
    expect(A1.rows[0].synthesized_finding.origin).toBe('researcher');
    expect(A1.rows[0].citations.map((citation) => citation.title)).toEqual(['Fixture study A', 'Fixture study B']);
    expect(A1.rows[0].outcomes.map((ref) => ref.finding_id)).toContain(`F:paper_fx_1:${FIELDS.outcome}`);
    expect(A1.unsynthesized_findings).toEqual([]);
  });

  it('A1 shows the exact cited values and keeps unreported and unresolved citations apart', async () => {
    const { artifacts: { A1 } } = await generate();
    const [first, second] = A1.rows;
    expect(first.supporting_findings.map((item) => [item.item_id, item.cited_finding.finding_id, item.value_drift])).toEqual([
      ['ev_fx_1', `F:paper_fx_1:${FIELDS.findings}`, 'unchanged'],
      ['ev_fx_2', `F:paper_fx_2:${FIELDS.findings}`, 'unchanged'],
    ]);
    // The researcher's note, the stored snapshot and the current value stay separate fields.
    expect(first.supporting_findings[0]).toMatchObject({
      notes: 'Study A reports higher completion with chatbot tutoring.',
      cited_snapshot: { paper_id: 'paper_fx_1', field_id: FIELDS.findings },
      cited_finding: { text: 'Higher course completion with chatbot tutoring than with no tutoring.' },
    });
    expect(second.supporting_findings.map((item) => item.cited_finding.finding_id)).toEqual([`F:paper_fx_1:${FIELDS.mechanism}`]);
    expect(second.not_reported_items).toEqual([expect.objectContaining({
      item_id: 'ev_fx_5', study_id: 'paper_fx_2', cited_finding: expect.objectContaining({ is_not_reported: true }),
    })]);
    expect(second.unresolved_items).toEqual([expect.objectContaining({
      item_id: 'ev_fx_4', unresolved_reason: 'study_not_included', study_id: null, cited_snapshot: expect.objectContaining({ paper_id: 'paper_missing' }),
    })]);
    expect(second.study_ids).toEqual(['paper_fx_1']);
    expect(A1.metadata.limitations.join(' ')).toContain('1 citation(s) do not resolve');
  });

  it('A2 classifies studies by select fields and counts years for every included study', async () => {
    const { artifacts: { A2 } } = await generate();
    const design = A2.dimensions.find((dimension) => dimension.dimension_id === `field:${FIELDS.studyType}`)!;
    expect(design.categories.map((category) => [category.label, category.study_count])).toEqual([
      ['Experiment', 1], ['Case study', 0], ['Survey', 1],
    ]);
    expect(A2.distributions.by_year.map((entry) => [entry.label, entry.study_count])).toEqual([['2024', 1], ['2025', 2]]);
    expect(A2.taxonomy.children.map((child) => child.label)).toContain('Study type');
  });

  it('A4 reports study quality and never rates certainty', async () => {
    const { artifacts: { A4 } } = await generate();
    expect(A4.summary).toEqual({ high: 1, low: 1, unresolved: 0, not_assessed: 1 });
    expect(A4.study_assessments[0].rationale.criterion_comments[0]).toMatchObject({ question: 'Are the aims clear?', comment: 'Aims are explicit.' });
    expect(A4.certainty.every((entry) => entry.rating === null && entry.status === 'not_assessed')).toBe(true);
    expect(A4.certainty[0].evidence_profile).toMatchObject({ high_quality_study_ids: ['paper_fx_1'], low_quality_study_ids: ['paper_fx_2'] });
  });

  it('A5 groups studies by outcome with their observed scope', async () => {
    const { artifacts: { A5 } } = await generate();
    expect(A5.groups).toHaveLength(1);
    expect(A5.groups[0].study_ids).toEqual(['paper_fx_1', 'paper_fx_2']);
    expect(A5.groups[0].boundary_conditions.observed_populations).toEqual(['Secondary school students', 'University students']);
    expect(A5.ungrouped_study_ids).toEqual([]);
  });

  it('A6 links mechanisms by co-reporting only', async () => {
    const { artifacts: { A6 } } = await generate();
    expect(A6.table.map((row) => [row.study_id, row.evidence_status])).toEqual([['paper_fx_1', 'quote_supported']]);
    expect(A6.graph.edges.map((edge) => edge.relation)).toEqual(['acts_through', 'leads_to']);
    expect(A6.graph.edges.every((edge) => edge.basis === 'co_reported_in_study')).toBe(true);
    expect(A6.mechanisms[0]).toMatchObject({ label: 'Immediate feedback', evidence_status: 'reported_in_single_study' });
  });
});

describe('A7, A8 and A9', () => {
  it('A7 registers diverging results as an unverified candidate with comparability notes', async () => {
    const { artifacts: { A7 } } = await generate();
    const candidate = A7.entries.find((entry) => entry.category === 'candidate_contradiction')!;
    expect(candidate.status).toBe('unverified');
    expect(candidate.comparability).toMatchObject({ outcome: 'same', intervention: 'different', population_context: 'different' });
    expect(candidate.possible_explanations.join(' ')).toContain('intervention');
    expect(A7.entries.map((entry) => entry.category)).toEqual(expect.arrayContaining(['extraction_disagreement', 'evidence_quality']));
    expect(A7.metadata.review_status).toBe('needs_human_review');
  });

  it('A8 maps two select fields and marks empty and sparse cells', async () => {
    const { artifacts: { A8 } } = await generate({
      gapMap: { rows: { field_id: FIELDS.studyType }, columns: { field_id: FIELDS.direction } },
    });
    expect(A8.rows!.categories_complete).toBe(true);
    expect(A8.cells).toHaveLength(9);
    expect(A8.summary).toEqual({ empty: 7, sparse: 2, covered: 0 });
    expect(A8.cells.find((cell) => cell.cell_id === 'C:opt_experiment|opt_positive')).toMatchObject({
      study_ids: ['paper_fx_1'], quality: { high: 1, low: 0, unresolved_or_not_assessed: 0 }, status: 'sparse',
    });
  });

  it('A8 defaults to intervention by outcome', async () => {
    const { artifacts: { A8 } } = await generate();
    expect(A8.rows!.dimension.role).toBe('intervention');
    expect(A8.columns!.dimension.role).toBe('outcome');
    expect(A8.rows!.categories_complete).toBe(false);
  });

  it('A9 ranks template questions by rule and leaves feasibility to researchers', async () => {
    const { artifacts: { A9 } } = await generate({
      gapMap: { rows: { field_id: FIELDS.studyType }, columns: { field_id: FIELDS.direction } },
    });
    expect(A9.items[0].gap.gap_type).toBe('unverified_contradiction');
    expect(A9.items.map((item) => item.rank)).toEqual(A9.items.map((_, position) => position + 1));
    const order = { high: 0, medium: 1, low: 2 };
    expect(A9.items.every((item, position) => position === 0 || order[A9.items[position - 1].priority] <= order[item.priority])).toBe(true);
    expect(A9.items.every((item) => item.proposed_question.origin === 'template' && item.feasibility.rating === null)).toBe(true);
    expect(A9.items.map((item) => item.gap.gap_type)).toEqual(expect.arrayContaining(['empty_cell', 'sparse_cell', 'single_study_claim']));
  });
});

describe('A10', () => {
  it('lists every other artifact with the hash of its content', async () => {
    const bundle = await generate();
    const { A10 } = bundle.artifacts;
    expect(A10.artifact_manifest.map((entry) => entry.artifact_type)).toEqual(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9']);
    for (const entry of A10.artifact_manifest) {
      expect(entry.content_hash).toBe(contentHash(bundle.artifacts[entry.artifact_type]));
    }
    expect(A10.artifact_manifest.find((entry) => entry.artifact_type === 'A3')!.validation_status).toBe('valid');
  });

  it('records the protocol, search, selection, extraction rules, versions and logs', async () => {
    const { artifacts: { A10 }, corpus } = await generate();
    expect(A10.protocol.inclusion_criteria).toEqual([{ id: 'ic_fx_1', code: 'IC1', description: 'Empirical fixture studies' }]);
    expect(A10.search_strategy.sources[0]).toMatchObject({ source_id: 'src_fx_1', name: 'Fixture index' });
    expect(A10.selection.prisma).toMatchObject({ report_id: 'prisma_fx_1' });
    expect(A10.selected_studies).toHaveLength(3);
    expect(A10.extraction_data).toMatchObject({ corpus_hash: corpus.corpus_hash, evidence_count: 3, verified_evidence_count: 3 });
    expect(A10.extraction_data.templates).toEqual([{ template_id: 'tpl_fx', template_version: 1, study_ids: ['paper_fx_1', 'paper_fx_2'] }]);
    expect(A10.synthesis_rules.map((rule) => rule.rule_id)).toContain('A3.validation');
    expect(A10.versions.a3_schema_id).toBe('urn:researchpulse:slr-artifacts:a3-aif-profile:1');
    expect(A10.decision_log.map((entry) => entry.kind)).toEqual(expect.arrayContaining(['extraction_audit', 'quality_resolution', 'extraction_consensus_decision']));
    expect(A10.change_log).toEqual([{ run_id: RUN_ID, generated_at: BUILT_AT, generated_by: 'owner_fx', corpus_hash: corpus.corpus_hash, artifact_ids: SLR_ARTIFACT_TYPES.map((type) => `${RUN_ID}-${type}`) }]);
  });
});
