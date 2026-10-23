import { describe, expect, it } from 'vitest';
import { buildArtifactCorpus } from '../src/modules/slr-artifacts/slr-artifacts.corpus.js';
import { resolveFieldRole } from '../src/modules/slr-artifacts/slr-artifacts.field-roles.js';
import { BUILT_AT, DOCUMENTS, FIELDS, QUOTES, TEMPLATE, fixtureSource } from './fixtures/slr-artifacts/fixture-corpus.js';

const build = (source = fixtureSource(), fieldRoles?: Parameters<typeof buildArtifactCorpus>[1]['fieldRoles']) =>
  buildArtifactCorpus(source, { builtAt: BUILT_AT, fieldRoles });

describe('artifact corpus ids', () => {
  it('reuses the paper id as study id and derives finding ids from paper and field', () => {
    const corpus = build();
    expect(corpus.studies.map((study) => study.study_id)).toEqual(['paper_fx_1', 'paper_fx_2', 'paper_fx_3']);
    expect(corpus.findings.map((finding) => finding.finding_id)).toContain(`F:paper_fx_1:${FIELDS.findings}`);
    expect(corpus.findings.every((finding) => finding.finding_id.startsWith(`F:${finding.study_id}:${finding.field_id}`))).toBe(true);
  });

  it('uses the full-text asset id of the evidence as document id', () => {
    const corpus = build();
    expect(corpus.documents.map((document) => document.document_id)).toEqual([DOCUMENTS.paper_fx_1, DOCUMENTS.paper_fx_2]);
    expect(corpus.studies[0].document_ids).toEqual([DOCUMENTS.paper_fx_1]);
    expect(corpus.evidence.every((item) => corpus.documents.some((document) => document.document_id === item.document_id))).toBe(true);
  });

  it('keeps one evidence record for a quote that both reviewers cite', () => {
    const corpus = build();
    const shared = corpus.evidence.filter((item) => item.quote === QUOTES.p1Finding);
    expect(shared).toHaveLength(1);
    expect(shared[0].reviewer_ids).toEqual(['rev_fx_1', 'rev_fx_2']);
    expect(corpus.findings.find((finding) => finding.finding_id === `F:paper_fx_1:${FIELDS.findings}`)!.evidence_ids).toEqual([shared[0].evidence_id]);
  });

  it('copies quotes and locations unchanged and checks their hashes', () => {
    const source = fixtureSource();
    const tampered = source.papers[1].reviewerRecords[0].evidence as Array<Record<string, unknown>>;
    tampered[0].quoteHash = 'f'.repeat(64);
    const corpus = build(source);
    const p1 = corpus.evidence.find((item) => item.quote === QUOTES.p1Finding)!;
    expect(p1.source_location).toMatchObject({ page: 4, section: 'Results', paragraph: 1, table_or_figure: null });
    expect(p1.quote_hash_verified).toBe(true);
    expect(corpus.evidence.find((item) => item.quote === QUOTES.p2Finding)!.quote_hash_verified).toBe(false);
  });

  it('notes when the reviewer who cited a quote disagrees with the consensus value', () => {
    const source = fixtureSource();
    const record = source.papers[1].reviewerRecords[0];
    record.values = { ...(record.values as object), [FIELDS.findings]: 'Something else' };
    expect(build(source).evidence.find((item) => item.quote === QUOTES.p2Finding)!.consensus_value_match).toBe('mismatch');
  });

  it('hashes the content, not the build time', () => {
    const first = build();
    const again = buildArtifactCorpus(fixtureSource(), { builtAt: '2030-01-01T00:00:00.000Z' });
    expect(again.corpus_hash).toBe(first.corpus_hash);
    const changed = fixtureSource();
    (changed.papers[0].consensus!.values as Record<string, unknown>)[FIELDS.outcome] = 'Grades';
    expect(build(changed).corpus_hash).not.toBe(first.corpus_hash);
  });
});

describe('artifact corpus content', () => {
  it('keeps a study without completed extraction but takes no findings from it', () => {
    const corpus = build();
    expect(corpus.studies[2].extraction.status).toBe('NOT_COMPLETED');
    expect(corpus.findings.some((finding) => finding.study_id === 'paper_fx_3')).toBe(false);
    expect(corpus.issues).toContainEqual(expect.objectContaining({ code: 'EXTRACTION_NOT_COMPLETED', study_id: 'paper_fx_3' }));
  });

  it('turns option ids into labels and keeps "not reported" explicit', () => {
    const corpus = build();
    const design = corpus.findings.find((finding) => finding.finding_id === `F:paper_fx_1:${FIELDS.studyType}`)!;
    expect(design).toMatchObject({ value_text: 'Experiment', values: ['Experiment'], option_ids: ['opt_experiment'] });
    const limitation = corpus.findings.find((finding) => finding.finding_id === `F:paper_fx_2:${FIELDS.limitations}`)!;
    expect(limitation).toMatchObject({ is_not_reported: true, value_text: 'Not reported' });
  });

  it('reports values it cannot interpret instead of guessing', () => {
    const source = fixtureSource();
    (source.papers[0].consensus!.values as Record<string, unknown>)[FIELDS.notes] = { unexpected: { nested: true } };
    const corpus = build(source);
    expect(corpus.findings.some((finding) => finding.field_id === FIELDS.notes && finding.study_id === 'paper_fx_1')).toBe(false);
    expect(corpus.issues).toContainEqual(expect.objectContaining({ code: 'UNINTERPRETED_VALUE', study_id: 'paper_fx_1' }));
  });

  it('creates one finding per matrix cell', () => {
    const source = fixtureSource();
    const template = structuredClone(TEMPLATE);
    template.sections.push({
      sectionId: 'sec_matrix', templateId: 'tpl_fx', name: 'Outcome table', orderIndex: 3, sectionType: 1,
      matrixColumns: [{ columnId: 'col_a', name: 'Arm A', orderIndex: 1 }, { columnId: 'col_b', name: 'Arm B', orderIndex: 2 }],
      fields: [{ fieldId: 'fld_matrix', name: 'Completion rate', fieldType: 0, isRequired: false, orderIndex: 1, options: [], subFields: [] }],
    });
    source.papers[0].template = template;
    (source.papers[0].consensus!.values as Record<string, unknown>).fld_matrix = [
      { matrixColumnId: 'col_a', matrixRowIndex: 0, value: '80%' },
      { matrixColumnId: 'col_b', matrixRowIndex: 0, value: '65%' },
    ];
    const cells = build(source).findings.filter((finding) => finding.field_id === 'fld_matrix');
    expect(cells.map((cell) => [cell.finding_id, cell.value_text, cell.matrix?.column_name])).toEqual([
      ['F:paper_fx_1:fld_matrix:col_a:0', '80%', 'Arm A'],
      ['F:paper_fx_1:fld_matrix:col_b:0', '65%', 'Arm B'],
    ]);
  });

  it('ties a theme excerpt to evidence only when it is verbatim source text', () => {
    const corpus = build();
    const [matched, empty] = corpus.claims[0].items;
    expect(matched.excerpt_evidence_ids).toHaveLength(1);
    expect(empty.excerpt_evidence_ids).toEqual([]);
    expect(corpus.issues).toContainEqual(expect.objectContaining({ code: 'THEME_ITEM_UNKNOWN_STUDY', claim_id: 'theme_fx_2' }));
  });

  it('reads quality verdicts, reviewer scores and the checklist', () => {
    const corpus = build();
    expect(corpus.quality.map((quality) => [quality.study_id, quality.status, quality.final_decision])).toEqual([
      ['paper_fx_1', 'RESOLVED', 'HIGH'], ['paper_fx_2', 'RESOLVED', 'LOW'], ['paper_fx_3', 'NOT_ASSESSED', null],
    ]);
    expect(corpus.quality[0].assessments[0].criterion_scores).toEqual([{ criterion_id: 'qc1', score: 1, comment: 'Aims are explicit.' }]);
    expect(corpus.quality_instruments[0].criteria[0]).toMatchObject({ criterion_id: 'qc1', question: 'Are the aims clear?' });
  });
});

describe('field roles', () => {
  it('records where every role came from', () => {
    const roles = Object.fromEntries(build().field_roles.map((binding) => [binding.field_id, [binding.role, binding.source]]));
    expect(roles[FIELDS.findings]).toEqual(['finding', 'preset']);
    expect(roles[FIELDS.intervention]).toEqual(['intervention', 'name_heuristic']);
    expect(roles[FIELDS.notes]).toEqual([null, 'unmapped']);
  });

  it('lets an explicit mapping override presets and exclude fields', () => {
    const roles = Object.fromEntries(build(fixtureSource(), { [FIELDS.findings]: null, [FIELDS.notes]: 'moderator' })
      .field_roles.map((binding) => [binding.field_id, [binding.role, binding.source]]));
    expect(roles[FIELDS.findings]).toEqual([null, 'explicit']);
    expect(roles[FIELDS.notes]).toEqual(['moderator', 'explicit']);
  });

  it('never treats reviewer-typed evidence notes as evidence', () => {
    expect(resolveFieldRole({ fieldId: 'preset_standard_slr_evidence_quote', name: 'Evidence quote' }, {}, undefined))
      .toEqual({ role: null, source: 'preset' });
  });

  it('maps PICOC section fields by name', () => {
    expect(resolveFieldRole({ fieldId: 'f1', name: 'Comparison' }, { isPicoc: true }, undefined))
      .toEqual({ role: 'comparator', source: 'picoc_section' });
  });
});
