import { describe, expect, it } from 'vitest';
import { buildCrossPaperRelationAif, validateAifEdgeSemantics } from '../src/modules/paper-ai-analysis/paper-ai-analysis.aif.js';
import { buildPaperAifGraph } from '../src/modules/paper-ai-analysis/paper-ai-analysis.service.js';

const base = {
  sourceNodeId: 'I1',
  targetNodeId: 'I2',
  schemeNodeId: 'S1',
  firstEdgeNumber: 1,
  rationale: 'The cited result narrows the target claim.',
  sourceEvidence: [{ evidence_id: 'source-q1', component: 'grounds-1', section: 'Results', quote: 'Source quotation.' }],
  targetEvidence: [{ evidence_id: 'target-q1', component: 'claim', section: 'Abstract', quote: 'Target quotation.' }],
};

describe('buildCrossPaperRelationAif', () => {
  it('represents qualification as a labeled reasoning scheme, not an attack', () => {
    const result = buildCrossPaperRelationAif({ ...base, relation: 'qualifies' });

    expect(result.scheme.scheme_type).toBe('RA');
    expect(result.scheme.scheme_id).toBe('cross_paper_qualification');
    expect(result.scheme.extensions.relation).toBe('qualifies');
    expect(result.edges.map((edge) => edge.role)).toEqual(['premise', 'conclusion']);
    expect(result.scheme.extensions.source_evidence).toEqual(base.sourceEvidence);
    expect(result.scheme.extensions.target_evidence).toEqual(base.targetEvidence);
  });

  it('keeps contradiction as an AIF conflict application', () => {
    const result = buildCrossPaperRelationAif({ ...base, relation: 'contradicts' });

    expect(result.scheme.scheme_type).toBe('CA');
    expect(result.edges.map((edge) => edge.role)).toEqual(['attacking_information', 'attacked_information']);
  });

  it.each(['supports', 'contradicts', 'qualifies'] as const)('validates grounded %s edges with the corresponding AIF scheme', (relation) => {
    const result = buildCrossPaperRelationAif({ ...base, relation });
    const nodes = [
      { node_id: 'I1', type: 'I' },
      { node_id: 'I2', type: 'I' },
      result.scheme,
    ];

    expect(validateAifEdgeSemantics(nodes, result.edges)).toEqual([]);
  });

  it('rejects a qualification incorrectly encoded as a conflict scheme', () => {
    const result = buildCrossPaperRelationAif({ ...base, relation: 'qualifies' });
    const nodes = [
      { node_id: 'I1', type: 'I' },
      { node_id: 'I2', type: 'I' },
      { ...result.scheme, scheme_type: 'CA' },
    ];

    expect(validateAifEdgeSemantics(nodes, result.edges).map((issue) => issue.code)).toContain('AIF_RELATION_SCHEME_MISMATCH');
  });

  it('rejects a Toulmin inference with no source-verified empirical ground', () => {
    const nodes = [
      { node_id: 'I1', type: 'I', extensions: { toulmin_role: 'warrant' }, provenance: [{ source_type: 'model' }] },
      { node_id: 'I2', type: 'I', extensions: { toulmin_role: 'claim' }, provenance: [{ source_type: 'paper', source_quote: 'The claim is directly stated.' }] },
      { node_id: 'S1', type: 'S', scheme_type: 'RA', scheme_id: 'toulmin_inference' },
    ];
    const edges = [
      { edge_id: 'E1', source: 'I1', target: 'S1', role: 'premise' },
      { edge_id: 'E2', source: 'S1', target: 'I2', role: 'conclusion' },
    ];

    expect(validateAifEdgeSemantics(nodes, edges).map((issue) => issue.code)).toContain('AIF_INFERENCE_UNGROUNDED');
  });

  it('builds per-paper inference edges from verified grounds and excludes unverified support and rebuttal edges', () => {
    const evidence = [{ text: 'reported finding', quote: 'The system reduced latency by 12%.', section: 'Results', quote_is_exact: true, source_location: { section: 'Results', paragraph: 3, char_start: 40, char_end: 73 } }];
    const unverified = [{ text: 'uncited assertion', quote: 'This is a generated paraphrase.', section: 'Results', quote_is_exact: false, source_location: { section: 'Results', paragraph: null } }];
    const graph = buildPaperAifGraph('paper-1', 'A study', 'revision', 'asset-1', [{
      argument_id: 'ARG1',
      claim: { text: 'The method reduces latency.', evidence },
      grounds: [{ text: 'The measured latency fell.', evidence }],
      warrant: { text: 'Lower measured latency indicates faster processing.', evidence: [] },
      backing: { text: 'Prior work established this.', evidence: unverified },
      qualifier: null,
      rebuttal: { text: 'An alternative explanation was reported.', evidence: unverified },
    }], []);

    expect(graph.edges.map((edge) => edge.role)).toEqual(['premise', 'premise', 'conclusion']);
    expect(graph.nodes.some((node) => (node as any).content === 'Prior work established this.')).toBe(false);
    expect(graph.nodes.some((node) => (node as any).content === 'An alternative explanation was reported.')).toBe(false);
    expect(validateAifEdgeSemantics(graph.nodes, graph.edges)).toEqual([]);
  });

  it('leaves an argument unconnected when no source-verified ground or backing exists', () => {
    const graph = buildPaperAifGraph('paper-1', 'A study', 'revision', null, [{
      argument_id: 'ARG1',
      claim: { text: 'A claim.', evidence: [{ text: 'claim', quote: 'An exact source sentence.', section: null, quote_is_exact: true, source_location: { section: null, paragraph: 1 } }] },
      grounds: [{ text: 'A generated ground.', evidence: [] }],
      warrant: null,
      backing: null,
      qualifier: null,
      rebuttal: null,
    }], []);

    expect(graph.edges).toEqual([]);
  });
});
