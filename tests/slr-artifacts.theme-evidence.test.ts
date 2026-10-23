import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateA3 } from '../src/modules/slr-artifacts/slr-artifacts.a3.validation.js';
import { buildArtifactCorpus, readStoredCorpus, type CorpusSourceData } from '../src/modules/slr-artifacts/slr-artifacts.corpus.js';
import { generateArtifactBundle } from '../src/modules/slr-artifacts/slr-artifacts.generate.js';
import { DEFAULT_GENERATION_OPTIONS, SLR_CORPUS_VERSION } from '../src/modules/slr-artifacts/slr-artifacts.types.js';
import { buildSourceValueId } from '../src/modules/synthesis/synthesis-ids.js';
import { BUILT_AT, FIELDS, TEMPLATE, fixtureSource, themeEvidence } from './fixtures/slr-artifacts/fixture-corpus.js';

const build = (source: CorpusSourceData = fixtureSource()) => buildArtifactCorpus(source, { builtAt: BUILT_AT });
const items = (source: CorpusSourceData, claimId: string) => build(source).claims.find((claim) => claim.claim_id === claimId)!.items;
const issueCodes = (source: CorpusSourceData) => build(source).issues.map((issue) => issue.code);
const fixtureGraph = () => JSON.parse(readFileSync(new URL('./fixtures/slr-artifacts/a3-argument-graph.valid.json', import.meta.url), 'utf8'));

const P1 = { paperId: 'paper_fx_1', paperTitle: 'Fixture study A' };
const LATER = '2026-09-30T09:00:00.000Z';

/** Adds one evidence document to a fixture theme. */
function cite(source: CorpusSourceData, themeId: string, document: ReturnType<typeof themeEvidence>) {
  source.themes.find((theme) => theme.id === themeId)!.evidence.push(document);
  return source;
}

function withField(source: CorpusSourceData, fieldId: string, value: unknown, sectionType: 0 | 1 = 0) {
  const template = structuredClone(TEMPLATE);
  template.sections.push({
    sectionId: `sec_${fieldId}`, templateId: 'tpl_fx', name: 'Extra', orderIndex: 9, sectionType,
    ...(sectionType === 1 ? { matrixColumns: [{ columnId: 'col_a', name: 'Arm A', orderIndex: 1 }] } : {}),
    fields: [{ fieldId, name: 'Extra field', fieldType: 0, isRequired: false, orderIndex: 1, options: [], subFields: [] }],
  });
  for (const paper of source.papers) paper.template = template;
  (source.papers[0].consensus!.values as Record<string, unknown>)[fieldId] = value;
  return source;
}

describe('theme evidence ids', () => {
  it('builds corpus v2 and resolves the ids Synthesis creates with buildSourceValueId', () => {
    const corpus = build();
    expect(corpus.corpus_version).toBe(SLR_CORPUS_VERSION);
    const [first] = corpus.claims[0].items;
    expect(first.extracted_data_value_id).toBe(buildSourceValueId('paper_fx_1', FIELDS.findings));
    expect(first).toMatchObject({ link_status: 'resolved', finding_id: `F:paper_fx_1:${FIELDS.findings}`, study_id: 'paper_fx_1' });
  });

  it('resolves ids whose parts contain the separator, because it never splits them', () => {
    const fieldId = 'fld__with__separators';
    const source = cite(withField(fixtureSource(), fieldId, 'Value of an awkward field id'), 'theme_fx_1',
      themeEvidence('ev_sep', { ...P1, fieldId, fieldName: 'Extra field', value: { stringValue: 'Value of an awkward field id', displayValue: 'Value of an awkward field id' } }, null, LATER));
    expect(items(source, 'theme_fx_1').find((item) => item.item_id === 'ev_sep')).toMatchObject({
      link_status: 'resolved', finding_id: `F:paper_fx_1:${fieldId}`, value_drift: 'unchanged',
    });
  });

  it('refuses an id that two (study, field) pairs produce', () => {
    // "paper_fx_1" + "dup__fld" and "paper_fx_1__dup" + "fld" give the same id.
    const source = withField(fixtureSource(), 'dup__fld', 'First reading');
    const clone = structuredClone(source.papers[0]);
    clone.paperId = 'paper_fx_1__dup';
    clone.reviewerRecords = [];
    clone.consensus!.values = { fld: 'Second reading' };
    clone.template!.sections.at(-1)!.fields[0].fieldId = 'fld';
    source.papers.push(clone);
    cite(source, 'theme_fx_1', themeEvidence('ev_amb', { ...P1, fieldId: 'dup__fld', fieldName: 'Extra field', value: { displayValue: 'First reading' } }, null, LATER));
    expect(buildSourceValueId('paper_fx_1', 'dup__fld')).toBe(buildSourceValueId('paper_fx_1__dup', 'fld'));
    expect(items(source, 'theme_fx_1').find((item) => item.item_id === 'ev_amb')).toMatchObject({
      link_status: 'unresolved', unresolved_reason: 'ambiguous_id', finding_id: null,
    });
    expect(issueCodes(source)).toContain('SOURCE_VALUE_ID_AMBIGUOUS');
  });
});

describe('theme evidence statuses', () => {
  it('keeps a citation of an unreported value with its provenance, as not reported', () => {
    const item = items(fixtureSource(), 'theme_fx_2').find((candidate) => candidate.item_id === 'ev_fx_5')!;
    expect(item).toMatchObject({ link_status: 'resolved_not_reported', finding_id: `F:paper_fx_2:${FIELDS.limitations}`, study_id: 'paper_fx_2' });
    expect(build().issues).toContainEqual(expect.objectContaining({ code: 'THEME_EVIDENCE_NOT_REPORTED', claim_id: 'theme_fx_2', study_id: 'paper_fx_2' }));
  });

  it.each([
    ['a study that is not included', () => fixtureSource(), 'ev_fx_4', 'study_not_included', null],
    ['a study without completed extraction', () => cite(fixtureSource(), 'theme_fx_1', themeEvidence('ev_x', {
      paperId: 'paper_fx_3', paperTitle: 'Fixture study C', fieldId: FIELDS.findings, fieldName: 'Main findings', value: { displayValue: 'Draft value' },
    }, null, LATER)), 'ev_x', 'extraction_not_completed', 'paper_fx_3'],
    ['a field without a consensus value', () => cite(fixtureSource(), 'theme_fx_1', themeEvidence('ev_x', {
      paperId: 'paper_fx_2', paperTitle: 'Fixture study B', fieldId: FIELDS.notes, fieldName: 'Reviewer notes', value: { displayValue: 'Old note' },
    }, null, LATER)), 'ev_x', 'value_missing', 'paper_fx_2'],
    ['a field that is no longer in the template', () => cite(fixtureSource(), 'theme_fx_1', themeEvidence('ev_x', {
      ...P1, fieldId: 'fld_removed', fieldName: 'Removed field', value: { displayValue: 'Old value' },
    }, null, LATER)), 'ev_x', 'value_missing', 'paper_fx_1'],
    ['a matrix field', () => cite(withField(fixtureSource(), 'fld_matrix', [{ matrixColumnId: 'col_a', matrixRowIndex: 0, value: '80%' }], 1), 'theme_fx_1',
      themeEvidence('ev_x', { ...P1, fieldId: 'fld_matrix', fieldName: 'Extra field', value: { displayValue: '80%' } }, null, LATER)), 'ev_x', 'matrix_not_citable', 'paper_fx_1'],
  ])('reports a citation of %s as unresolved', (_label, makeSource, itemId, reason, studyId) => {
    const source = makeSource();
    const claimId = itemId === 'ev_fx_4' ? 'theme_fx_2' : 'theme_fx_1';
    expect(items(source, claimId).find((item) => item.item_id === itemId)).toMatchObject({
      link_status: 'unresolved', unresolved_reason: reason, finding_id: null, study_id: studyId, value_drift: 'unknown',
    });
    expect(build(source).issues).toContainEqual(expect.objectContaining({ code: 'THEME_EVIDENCE_UNRESOLVED', claim_id: claimId }));
  });

  it('reports evidence without a value id, and an id with no snapshot to explain it', () => {
    const source = fixtureSource();
    const missing = themeEvidence('ev_noid', { ...P1, fieldId: FIELDS.findings, fieldName: 'Main findings', value: { displayValue: 'x' } }, 'note', LATER);
    delete (missing.data as Record<string, unknown>).extractedDataValueId;
    cite(source, 'theme_fx_1', missing);
    cite(source, 'theme_fx_1', { id: 'ev_bare', data: { extractedDataValueId: 'nothing__here', createdAt: LATER } } as never);
    const claimItems = items(source, 'theme_fx_1');
    expect(claimItems.find((item) => item.item_id === 'ev_noid')).toMatchObject({ link_status: 'unresolved', unresolved_reason: 'missing_value_id', notes: 'note' });
    expect(claimItems.find((item) => item.item_id === 'ev_bare')).toMatchObject({ unresolved_reason: 'unknown_reference', cited_snapshot: null });
    expect(issueCodes(source)).toContain('THEME_EVIDENCE_WITHOUT_VALUE_ID');
  });
});

describe('duplicates, drift and legacy data', () => {
  it('keeps the earliest of two citations of one value in a theme', () => {
    const source = fixtureSource();
    const repeat = themeEvidence('ev_repeat', { ...P1, fieldId: FIELDS.findings, fieldName: 'Main findings', value: { displayValue: 'x' } }, null, '2026-09-28T00:00:00.000Z');
    cite(source, 'theme_fx_1', repeat);
    const claimItems = items(source, 'theme_fx_1');
    expect(claimItems.filter((item) => item.finding_id === `F:paper_fx_1:${FIELDS.findings}`).map((item) => item.item_id)).toEqual(['ev_repeat']);
    expect(build(source).issues).toContainEqual(expect.objectContaining({ code: 'THEME_EVIDENCE_DUPLICATE', claim_id: 'theme_fx_1' }));
  });

  it('allows two themes to cite one value, which is then one shared premise in A3', async () => {
    const source = cite(fixtureSource(), 'theme_fx_2', themeEvidence('ev_shared', {
      ...P1, fieldId: FIELDS.findings, fieldName: 'Main findings',
      value: { stringValue: 'Higher course completion with chatbot tutoring than with no tutoring.', displayValue: 'Higher course completion with chatbot tutoring than with no tutoring.' },
    }, null, LATER));
    const corpus = build(source);
    expect(corpus.issues.map((issue) => issue.code)).not.toContain('THEME_EVIDENCE_DUPLICATE');
    const { artifacts: { A3 } } = await generateArtifactBundle({
      corpus, runId: 'run-20261001000000-abc123', generatedAt: BUILT_AT, options: DEFAULT_GENERATION_OPTIONS,
      traceability: { protocol: null, searchSources: [], selectionCriteria: [], prismaReport: null, auditLogs: [], previousRuns: [], generatedBy: null },
    });
    const sharedNode = A3.nodes.find((node) => node.type === 'I' && node.content_kind === 'finding'
      && node.provenance.some((item) => item.finding_id === `F:paper_fx_1:${FIELDS.findings}`))!;
    const inferences = A3.edges.filter((edge) => edge.source === sharedNode.node_id && edge.role === 'premise').map((edge) => edge.target);
    expect(new Set(inferences).size).toBe(2);
    expect(A3.metadata!.validation!.status).toBe('valid');
  });

  it('flags a value that changed after it was cited and shows the current value, never the snapshot', async () => {
    const source = fixtureSource();
    const cited = source.themes[0].evidence[0].data.source as Record<string, unknown>;
    cited.stringValue = 'An older wording of the finding.';
    cited.displayValue = 'An older wording of the finding.';
    const corpus = build(source);
    expect(corpus.claims[0].items[0]).toMatchObject({ value_drift: 'changed', cited_snapshot: { string_value: 'An older wording of the finding.' } });
    expect(corpus.issues).toContainEqual(expect.objectContaining({ code: 'THEME_EVIDENCE_VALUE_CHANGED', claim_id: 'theme_fx_1' }));
    const { artifacts: { A1 } } = await generateArtifactBundle({
      corpus, runId: 'run-20261001000000-abc123', generatedAt: BUILT_AT, options: DEFAULT_GENERATION_OPTIONS,
      traceability: { protocol: null, searchSources: [], selectionCriteria: [], prismaReport: null, auditLogs: [], previousRuns: [], generatedBy: null },
    });
    expect(A1.rows[0].supporting_findings[0].cited_finding.text).toBe('Higher course completion with chatbot tutoring than with no tutoring.');
  });

  it('compares option, missing and mismatched snapshots on typed values', () => {
    const option = (optionId: string, id: string) => themeEvidence(id, {
      ...P1, fieldId: FIELDS.studyType, fieldName: 'Study type', value: { optionId, displayValue: 'any label' },
    }, null, LATER);
    const source = cite(cite(fixtureSource(), 'theme_fx_1', option('opt_experiment', 'ev_same')), 'theme_fx_2', option('opt_case', 'ev_other'));
    const noSnapshot = themeEvidence('ev_plain', { ...P1, fieldId: FIELDS.outcome, fieldName: 'Outcomes / metrics', value: { displayValue: 'x' } }, null, LATER);
    delete (noSnapshot.data as Record<string, unknown>).source;
    cite(source, 'theme_fx_1', noSnapshot);
    const mismatch = themeEvidence('ev_mismatch', { ...P1, fieldId: FIELDS.population, fieldName: 'Population / context', value: { stringValue: 'University students', displayValue: 'University students' } }, null, LATER);
    (mismatch.data.source as Record<string, unknown>).paperId = 'paper_fx_2';
    cite(source, 'theme_fx_2', mismatch);
    const all = build(source).claims.flatMap((claim) => claim.items);
    const drift = (id: string) => all.find((item) => item.item_id === id)!.value_drift;
    expect([drift('ev_same'), drift('ev_other'), drift('ev_plain'), drift('ev_mismatch')]).toEqual(['unchanged', 'changed', 'unknown', 'unknown']);
    expect(issueCodes(source)).toContain('THEME_EVIDENCE_SNAPSHOT_MISMATCH');
  });

  it('ignores evidence embedded in the theme document and says so', () => {
    const source = fixtureSource();
    source.themes[0].data.evidence = [{ id: 'old', paperId: 'paper_fx_1', excerpt: 'old excerpt', findingSummary: 'old summary' }];
    source.themes[1].data = { title: 'Feedback as a driver' };
    const corpus = build(source);
    expect(corpus.claims[0].items.map((item) => item.item_id)).toEqual(['ev_fx_1', 'ev_fx_2']);
    expect(corpus.claims[1].title).toBe('Feedback as a driver');
    expect(corpus.issues).toContainEqual(expect.objectContaining({ code: 'LEGACY_THEME_EVIDENCE_IGNORED', claim_id: 'theme_fx_1' }));
  });

  it('does not depend on the order themes and evidence are read in', () => {
    const shuffled = fixtureSource();
    shuffled.themes.reverse();
    shuffled.themes.forEach((theme) => theme.evidence.reverse());
    const [left, right] = [build(), build(shuffled)];
    expect(right.corpus_hash).toBe(left.corpus_hash);
    expect(right.claims).toEqual(left.claims);
  });
});

describe('stored v1 corpus snapshots', () => {
  const v1 = () => JSON.parse(readFileSync(new URL('./fixtures/slr-artifacts/corpus-v1.snapshot.json', import.meta.url), 'utf8'));

  it('reads a v1 snapshot for validation without inventing v2 links', () => {
    const stored = v1();
    const corpus = readStoredCorpus(stored);
    expect(corpus.corpus_version).toBe('slr-artifact-corpus-v1');
    expect(corpus.corpus_hash).toBe(stored.corpus_hash);
    expect(corpus.claims.map((claim) => [claim.claim_id, claim.items])).toEqual([['theme_fx_1', []], ['theme_fx_2', []]]);
    expect(corpus.findings).toEqual(stored.findings);
  });

  it('validates the fixture graph against a v1 snapshot as before', () => {
    expect(validateA3(fixtureGraph(), readStoredCorpus(v1())).status).toBe('valid');
  });

  it('returns a v2 corpus as it is and rejects unknown versions', () => {
    const current = build();
    expect(readStoredCorpus(current)).toBe(current);
    expect(() => readStoredCorpus({ ...current, corpus_version: 'slr-artifact-corpus-v9' })).toThrow(expect.objectContaining({ code: 'CORPUS_VERSION_UNSUPPORTED' }));
    expect(() => readStoredCorpus(null)).toThrow(expect.objectContaining({ code: 'CORPUS_VERSION_UNSUPPORTED' }));
  });
});
