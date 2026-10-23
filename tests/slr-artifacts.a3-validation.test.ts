import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildArtifactCorpus } from '../src/modules/slr-artifacts/slr-artifacts.corpus.js';
import { parseA3Json, validateA3 } from '../src/modules/slr-artifacts/slr-artifacts.a3.validation.js';
import type { A3Artifact, ValidationReport } from '../src/modules/slr-artifacts/slr-artifacts.types.js';
import { BUILT_AT, fixtureSource } from './fixtures/slr-artifacts/fixture-corpus.js';

const corpus = buildArtifactCorpus(fixtureSource(), { builtAt: BUILT_AT });
const fixtureText = readFileSync(new URL('./fixtures/slr-artifacts/a3-argument-graph.valid.json', import.meta.url), 'utf8');
const graph = (): A3Artifact => JSON.parse(fixtureText) as A3Artifact;
const codes = (report: ValidationReport, severity?: 'error' | 'warning') =>
  [...report.layer_a.issues, ...report.layer_b.issues]
    .filter((issue) => !severity || issue.severity === severity)
    .map((issue) => issue.code);

describe('A3 fixture payload', () => {
  it('passes the JSON Schema and the semantic validation', () => {
    const report = validateA3(graph(), corpus);
    expect(report.layer_a).toEqual({ valid: true, issues: [] });
    expect(codes(report, 'error')).toEqual([]);
    expect(report.status).toBe('valid');
  });

  it('flags the comparability of its conflict and the single-study inference for human review', () => {
    const report = validateA3(graph(), corpus);
    expect(codes(report, 'warning')).toEqual(expect.arrayContaining(['CA_COMPARABILITY_UNVERIFIED', 'SINGLE_STUDY_GENERALIZATION']));
    expect(report.needs_human_review).toBe(true);
  });

  it('does not change the graph it validates', () => {
    const payload = graph();
    validateA3(payload, corpus);
    expect(payload).toEqual(graph());
  });
});

describe('A3 layer A: JSON Schema', () => {
  it('reports text that is not JSON', () => {
    const parsed = parseA3Json('{"nodes": [');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.issue.code).toBe('INVALID_JSON');
  });

  it('rejects missing fields, bad ids and unknown enum values, and skips the semantic layer', () => {
    const payload = graph() as unknown as Record<string, any>;
    delete payload.edges;
    payload.nodes[0].node_id = 'N1';
    payload.nodes[3].scheme_type = 'XA';
    payload.unexpected = true;
    const report = validateA3(payload, corpus);
    expect(report.status).toBe('invalid');
    expect(report.layer_a.valid).toBe(false);
    expect(report.layer_b).toEqual({ valid: false, skipped: true, issues: [] });
    expect(codes(report)).toEqual(expect.arrayContaining(['SCHEMA_REQUIRED', 'SCHEMA_ADDITIONALPROPERTIES']));
  });

  it('requires provenance on every I-node', () => {
    const payload = graph();
    (payload.nodes[2] as any).provenance = [];
    expect(codes(validateA3(payload, corpus))).toContain('SCHEMA_MINITEMS');
  });
});

describe('A3 layer B: graph structure', () => {
  it('rejects an edge to a node that does not exist', () => {
    const payload = graph();
    payload.edges[1].target = 'I99';
    const report = validateA3(payload, corpus);
    expect(codes(report, 'error')).toEqual(expect.arrayContaining(['EDGE_TARGET_MISSING', 'RA_WITHOUT_CONCLUSION']));
    expect(report.status).toBe('invalid');
  });

  it('rejects duplicate node and edge ids', () => {
    const payload = graph();
    payload.nodes.push({ ...payload.nodes[2] });
    payload.edges.push({ ...payload.edges[0], source: 'I3' });
    expect(codes(validateA3(payload, corpus), 'error')).toEqual(expect.arrayContaining(['DUPLICATE_NODE_ID', 'DUPLICATE_EDGE_ID']));
  });

  it('rejects an RA without premise or without conclusion', () => {
    const noPremise = graph();
    noPremise.edges = noPremise.edges.filter((edge) => edge.edge_id !== 'E1');
    expect(codes(validateA3(noPremise, corpus), 'error')).toContain('RA_WITHOUT_PREMISE');

    const noConclusion = graph();
    noConclusion.edges = noConclusion.edges.filter((edge) => edge.edge_id !== 'E2');
    expect(codes(validateA3(noConclusion, corpus), 'error')).toContain('RA_WITHOUT_CONCLUSION');
  });

  it('rejects an RA with two conclusions and one that uses its conclusion as a premise', () => {
    const payload = graph();
    payload.edges.push({ edge_id: 'E5', source: 'S1', target: 'I2', role: 'conclusion' });
    payload.edges.push({ edge_id: 'E6', source: 'I3', target: 'S1', role: 'premise' });
    expect(codes(validateA3(payload, corpus), 'error')).toEqual(expect.arrayContaining(['RA_MULTIPLE_CONCLUSIONS']));

    const circular = graph();
    circular.edges.push({ edge_id: 'E5', source: 'I3', target: 'S1', role: 'premise' });
    expect(codes(validateA3(circular, corpus), 'error')).toContain('RA_CIRCULAR');
  });

  it('enforces the documented edge directions', () => {
    // The undercut points from the CA to the attacked RA; the reverse direction is rejected.
    const reversed = graph();
    reversed.edges[3] = { edge_id: 'E4', source: 'S1', target: 'S2', role: 'attacked_scheme' };
    const report = validateA3(reversed, corpus);
    expect(codes(report, 'error')).toEqual(expect.arrayContaining(['EDGE_ROLE_INVALID', 'CA_WITHOUT_TARGET']));

    const direct = graph();
    direct.edges.push({ edge_id: 'E5', source: 'I1', target: 'I3', role: 'premise' });
    expect(codes(validateA3(direct, corpus), 'error')).toContain('I_TO_I_EDGE');
  });

  it('requires an attacker for every CA', () => {
    const payload = graph();
    payload.edges = payload.edges.filter((edge) => edge.edge_id !== 'E3');
    expect(codes(validateA3(payload, corpus), 'error')).toContain('CA_WITHOUT_ATTACKER');
  });

  it('requires a PA to compare like with like and asks for its rationale', () => {
    const payload = graph();
    payload.nodes.push({ node_id: 'S3', type: 'S', scheme_type: 'PA', label: 'Preference' });
    payload.edges.push({ edge_id: 'E5', source: 'I1', target: 'S3', role: 'preferred' });
    payload.edges.push({ edge_id: 'E6', source: 'S3', target: 'S1', role: 'dispreferred' });
    const report = validateA3(payload, corpus);
    expect(codes(report, 'error')).toContain('PA_MIXED_ENDPOINTS');
    expect(codes(report, 'warning')).toContain('PA_WITHOUT_RATIONALE');
  });
});

describe('A3 layer B: provenance', () => {
  it('rejects ids that do not resolve to the extracted data', () => {
    const payload = graph();
    const provenance = (payload.nodes[0] as any).provenance[0];
    provenance.study_id = 'paper_unknown';
    provenance.finding_id = 'F:paper_unknown:field';
    provenance.document_id = 'md_unknown';
    provenance.evidence_id = 'E:unknown';
    (payload.nodes[2] as any).provenance[0].claim_id = 'theme_unknown';
    expect(codes(validateA3(payload, corpus), 'error')).toEqual(expect.arrayContaining([
      'UNKNOWN_STUDY_ID', 'UNKNOWN_FINDING_ID', 'UNKNOWN_DOCUMENT_ID', 'UNKNOWN_EVIDENCE_ID', 'UNKNOWN_CLAIM_ID',
    ]));
  });

  it('rejects a finding attributed to the wrong study or document', () => {
    const payload = graph();
    const provenance = (payload.nodes[0] as any).provenance[0];
    provenance.study_id = 'paper_fx_2';
    expect(codes(validateA3(payload, corpus), 'error')).toEqual(expect.arrayContaining(['FINDING_STUDY_MISMATCH', 'DOCUMENT_STUDY_MISMATCH']));
  });

  it('rejects findings without paper provenance or with a model as their source', () => {
    const payload = graph();
    (payload.nodes[0] as any).provenance = [{ source_type: 'model' }];
    expect(codes(validateA3(payload, corpus), 'error')).toEqual(expect.arrayContaining([
      'MISSING_PAPER_PROVENANCE', 'MODEL_ORIGINATED_FINDING', 'FINDING_WITHOUT_FINDING_ID',
    ]));
  });

  it('rejects paper provenance that names no study', () => {
    const payload = graph();
    delete (payload.nodes[0] as any).provenance[0].study_id;
    expect(codes(validateA3(payload, corpus), 'error')).toEqual(expect.arrayContaining(['PAPER_PROVENANCE_WITHOUT_STUDY', 'QUOTE_WITHOUT_STUDY']));
  });

  it('never accepts a placeholder as a source quote', () => {
    const payload = graph();
    (payload.nodes[0] as any).provenance[0].source_quote = '[Replace with exact verified source text]';
    const report = validateA3(payload, corpus);
    expect(codes(report, 'error')).toContain('PLACEHOLDER_QUOTE');
    expect(report.status).toBe('invalid');
  });

  it('rejects quotes and locations that the extracted evidence does not contain', () => {
    const fabricated = graph();
    (fabricated.nodes[0] as any).provenance[0].source_quote = 'Fixture study A proved that tutoring always works.';
    expect(codes(validateA3(fabricated, corpus), 'error')).toContain('QUOTE_NOT_IN_SOURCE');

    const wrongPage = graph();
    (wrongPage.nodes[0] as any).provenance[0].source_location.page = 12;
    expect(codes(validateA3(wrongPage, corpus), 'error')).toContain('LOCATION_MISMATCH');

    const table = graph();
    (table.nodes[0] as any).provenance[0].source_location.table_or_figure = 'Table 3';
    expect(codes(validateA3(table, corpus), 'error')).toContain('LOCATION_UNVERIFIABLE');
  });

  it('accepts a verbatim part of an evidence quote with its exact character offsets', () => {
    const payload = graph();
    const evidence = corpus.evidence.find((item) => item.finding_ids.includes('F:paper_fx_1:preset_standard_slr_main_findings'))!;
    const part = 'higher course completion in the chatbot tutoring group';
    const start = evidence.source_location.char_start! + evidence.quote.indexOf(part);
    Object.assign((payload.nodes[0] as any).provenance[0], {
      source_quote: part,
      source_location: { page: 4, section: 'Results', paragraph: 1, table_or_figure: null, char_start: start, char_end: start + part.length },
    });
    expect(codes(validateA3(payload, corpus), 'error')).toEqual([]);
  });

  it('flags a finding whose wording differs from the extracted value', () => {
    const payload = graph();
    (payload.nodes[0] as any).content = 'Chatbots double completion.';
    expect(codes(validateA3(payload, corpus), 'warning')).toContain('FINDING_CONTENT_DIFFERS');
  });

  it('marks model-generated propositions for review without rejecting them', () => {
    const payload = graph();
    (payload.nodes[2] as any).provenance = [{ source_type: 'model', finding_id: 'F:paper_fx_1:preset_standard_slr_main_findings' }];
    const report = validateA3(payload, corpus);
    expect(codes(report, 'warning')).toContain('MODEL_GENERATED_PROPOSITION');
    expect(report.status).toBe('valid');
  });
});

describe('A3 layer B: inference checks', () => {
  it('flags universal generalization from few studies', () => {
    const payload = graph();
    (payload.nodes[2] as any).content = 'Chatbot tutoring always improves course completion.';
    expect(codes(validateA3(payload, corpus), 'warning')).toContain('UNIVERSAL_GENERALIZATION');
  });

  it('refuses quality or certainty ratings inside A3', () => {
    const payload = graph();
    (payload.nodes[2] as any).extensions = { certainty: 'moderate' };
    payload.extensions = { ...payload.extensions, risk_of_bias: 'low' };
    expect(codes(validateA3(payload, corpus), 'error').filter((code) => code === 'A3_CONTAINS_QUALITY_RATING')).toHaveLength(2);
  });

  it('accepts a minimal empty graph but flags it', () => {
    const report = validateA3({ ...graph(), nodes: [], edges: [] }, corpus);
    expect(report.status).toBe('valid');
    expect(codes(report, 'warning')).toEqual(['EMPTY_GRAPH']);
  });
});
