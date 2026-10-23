/**
 * Synthetic test data for the SLR artifact tests. Every study, author, quote and id here is invented
 * for the tests and labelled "Fixture"; none of it describes a real publication.
 */
import { createHash } from 'node:crypto';
import { normalizeExtractionTemplate } from '../../../src/modules/data-extraction/extraction.persistence.js';
import type { ExtractionField } from '../../../src/modules/data-extraction/extraction.types.js';
import type { CorpusSourceData } from '../../../src/modules/slr-artifacts/slr-artifacts.corpus.js';
import { buildSourceValueId } from '../../../src/modules/synthesis/synthesis-ids.js';

export const PROJECT_ID = 'project_fx';
export const BUILT_AT = '2026-10-01T00:00:00.000Z';
const NOW = '2026-09-30T00:00:00.000Z';

export const sha256 = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');

const option = (fieldId: string, optionId: string, value: string, displayOrder: number) => ({ optionId, fieldId, value, displayOrder });
const field = (fieldId: string, name: string, fieldType: ExtractionField['fieldType'], options: ExtractionField['options'] = []): ExtractionField => ({
  fieldId, name, fieldType, isRequired: false, orderIndex: 1, options, subFields: [],
});

export const FIELDS = {
  studyType: 'preset_standard_slr_study_type',
  population: 'preset_standard_slr_population_context',
  intervention: 'fld_intervention',
  findings: 'preset_standard_slr_main_findings',
  outcome: 'preset_standard_slr_outcomes_metrics',
  direction: 'fld_effect_direction',
  limitations: 'preset_standard_slr_limitations',
  mechanism: 'fld_mechanism',
  notes: 'fld_reviewer_notes',
} as const;

export const TEMPLATE = normalizeExtractionTemplate(PROJECT_ID, 'tpl_fx', {
  name: 'Fixture template',
  sections: [
    {
      sectionId: 'sec_design', name: 'Study design', orderIndex: 1, sectionType: 0,
      fields: [
        { ...field(FIELDS.studyType, 'Study type', 4, [
          option(FIELDS.studyType, 'opt_experiment', 'Experiment', 1),
          option(FIELDS.studyType, 'opt_case', 'Case study', 2),
          option(FIELDS.studyType, 'opt_survey', 'Survey', 3),
        ]), orderIndex: 1 },
        { ...field(FIELDS.population, 'Population / context', 0), orderIndex: 2 },
        { ...field(FIELDS.intervention, 'Intervention', 0), orderIndex: 3 },
      ],
    },
    {
      sectionId: 'sec_results', name: 'Results', orderIndex: 2, sectionType: 0,
      fields: [
        { ...field(FIELDS.findings, 'Main findings', 0), orderIndex: 1 },
        { ...field(FIELDS.outcome, 'Outcomes / metrics', 0), orderIndex: 2 },
        { ...field(FIELDS.direction, 'Effect direction', 4, [
          option(FIELDS.direction, 'opt_positive', 'Positive', 1),
          option(FIELDS.direction, 'opt_negative', 'Negative', 2),
          option(FIELDS.direction, 'opt_none', 'No effect', 3),
        ]), orderIndex: 3 },
        { ...field(FIELDS.limitations, 'Limitations / threats', 0), orderIndex: 4 },
        { ...field(FIELDS.mechanism, 'Proposed mechanism', 0), orderIndex: 5 },
        { ...field(FIELDS.notes, 'Reviewer notes', 0), orderIndex: 6 },
      ],
    },
  ],
}, 1, NOW);

/** Verbatim "paper" text of the fixture studies, quoted by the fixture evidence and the A3 fixture graph. */
export const QUOTES = {
  p1Finding: 'Fixture study A observed higher course completion in the chatbot tutoring group than in the control group.',
  p1Mechanism: 'Learners attributed their persistence to the immediate feedback of the tutoring chatbot.',
  p2Finding: 'Fixture study B found no significant change in course completion after rule-based hints were introduced.',
} as const;

export const MARKDOWN = {
  paper_fx_1: `# Fixture study A\n\nThis fixture text is synthetic.\n\n## Results\n\n${QUOTES.p1Finding}\n\n${QUOTES.p1Mechanism}`,
  paper_fx_2: `# Fixture study B\n\nThis fixture text is synthetic.\n\n## Results\n\n${QUOTES.p2Finding}`,
} as const;

export const DOCUMENTS = { paper_fx_1: 'md_fx_1', paper_fx_2: 'md_fx_2' } as const;

function evidence(paperId: keyof typeof MARKDOWN, fieldId: string, quote: string, paragraph: number, pdfPage: number) {
  const markdown = MARKDOWN[paperId];
  const startOffset = markdown.indexOf(quote);
  if (startOffset < 0) throw new Error('Fixture quote is not in its markdown');
  return {
    fieldId,
    sourceAssetId: DOCUMENTS[paperId],
    sourceRevision: `${DOCUMENTS[paperId]}:rev1`,
    sourceHash: sha256(markdown),
    startOffset,
    endOffset: startOffset + quote.length,
    quote,
    quoteHash: sha256(quote),
    section: 'Results',
    paragraph,
    pdfPage,
  };
}

const P1_VALUES = {
  [FIELDS.studyType]: { optionId: 'opt_experiment' },
  [FIELDS.population]: 'University students',
  [FIELDS.intervention]: 'Chatbot tutoring',
  [FIELDS.findings]: 'Higher course completion with chatbot tutoring than with no tutoring.',
  [FIELDS.outcome]: 'Course completion',
  [FIELDS.direction]: { optionId: 'opt_positive' },
  [FIELDS.limitations]: 'Single institution.',
  [FIELDS.mechanism]: 'Immediate feedback',
  [FIELDS.notes]: 'Checked twice.',
};

const P2_VALUES = {
  [FIELDS.studyType]: { optionId: 'opt_survey' },
  [FIELDS.population]: 'Secondary school students',
  [FIELDS.intervention]: 'Rule-based hints',
  [FIELDS.findings]: 'No significant change in course completion.',
  [FIELDS.outcome]: 'course completion',
  [FIELDS.direction]: { optionId: 'opt_none' },
  [FIELDS.limitations]: { isNotReported: true },
};

type Typed = { stringValue?: string | null; numericValue?: number | null; booleanValue?: boolean | null; optionId?: string | null; displayValue: string };

/**
 * One theme evidence document as `SynthesisService.addEvidence` stores it: the cited value's id, the
 * researcher's note, and a snapshot of the value at citation time.
 */
export function themeEvidence(
  id: string,
  cited: { paperId: string; paperTitle: string; fieldId: string; fieldName: string; value: Typed },
  notes: string | null,
  createdAt: string,
) {
  const extractedDataValueId = buildSourceValueId(cited.paperId, cited.fieldId);
  return {
    id,
    data: {
      extractedDataValueId,
      notes,
      source: {
        stringValue: null, numericValue: null, booleanValue: null, optionId: null, ...cited.value,
        extractedDataValueId,
        paperId: cited.paperId,
        paperTitle: cited.paperTitle,
        fieldId: cited.fieldId,
        fieldName: cited.fieldName,
        qaScore: null,
        isHighQuality: false,
      },
      createdById: 'owner_fx',
      createdAt,
      modifiedAt: createdAt,
    },
  };
}

const theme = (name: string, extra: Record<string, unknown> = {}) => ({
  projectId: PROJECT_ID, name, description: null, colorCode: null, researchQuestionId: null,
  createdById: 'owner_fx', createdAt: NOW, modifiedAt: NOW, ...extra,
});

/** A fresh copy of the fixture source data, so tests can change it freely. */
export function fixtureSource(): CorpusSourceData {
  const p1Finding = evidence('paper_fx_1', FIELDS.findings, QUOTES.p1Finding, 1, 4);
  const p1Mechanism = evidence('paper_fx_1', FIELDS.mechanism, QUOTES.p1Mechanism, 2, 4);
  const p2Finding = evidence('paper_fx_2', FIELDS.findings, QUOTES.p2Finding, 1, 7);
  return structuredClone({
    projectId: PROJECT_ID,
    project: { title: 'Fixture project' },
    protocol: {
      researchQuestions: [{ id: 'rq_fx_1', code: 'RQ1', question: 'Does chatbot tutoring change course completion?' }],
      pico: { population: ['Students'], intervention: ['Tutoring'], comparison: [], outcome: ['Completion'], context: [] },
      inclusionCriteria: [{ id: 'ic_fx_1', code: 'IC1', description: 'Empirical fixture studies' }],
      exclusionCriteria: [{ id: 'ec_fx_1', code: 'EC1', description: 'Fixture opinion pieces' }],
      updatedAt: NOW,
    },
    papers: [
      {
        paperId: 'paper_fx_1',
        paper: {
          title: 'Fixture study A', authors: ['Fixture Author A'], year: 2024, journal: 'Fixture Venue',
          keywords: ['chatbot', 'tutoring'], status: 'INCLUDED', metadataFile: { publicId: DOCUMENTS.paper_fx_1 },
          qualityResolution: { finalDecision: 1, finalScore: 3.5, method: 'MANUAL', resolvedBy: 'owner_fx', resolvedAt: NOW, resolutionNotes: 'Clear design.' },
        },
        template: TEMPLATE,
        consensus: { status: 'COMPLETED', templateId: 'tpl_fx', templateVersion: 1, version: 3, completedAt: NOW, values: P1_VALUES, findings: [] },
        reviewerRecords: [
          // Both reviewers cite the same finding quote; it must appear once with both reviewers.
          { reviewerId: 'rev_fx_1', values: P1_VALUES, evidence: [p1Finding, p1Mechanism] },
          { reviewerId: 'rev_fx_2', values: P1_VALUES, evidence: [p1Finding] },
        ],
        qualityAssessments: [
          { reviewerId: 'rev_fx_1', totalScore: 3.5, maxScore: 4, scores: { qc1: { score: 1, comment: 'Aims are explicit.' } } },
        ],
      },
      {
        paperId: 'paper_fx_2',
        paper: {
          title: 'Fixture study B', authors: ['Fixture Author B'], year: 2025, journal: 'Fixture Venue',
          status: 'INCLUDED', metadataFile: { publicId: DOCUMENTS.paper_fx_2 },
          qualityResolution: { finalDecision: 0, finalScore: 1.5, method: 'AUTO', resolvedBy: 'owner_fx', resolvedAt: NOW, resolutionNotes: null },
        },
        template: TEMPLATE,
        consensus: {
          status: 'COMPLETED', templateId: 'tpl_fx', templateVersion: 1, version: 2, completedAt: NOW, values: P2_VALUES,
          findings: [{
            findingId: 'cf_fx_1', fieldId: FIELDS.direction, kind: 'VALUE_DISAGREEMENT', status: 'RESOLVED',
            reviewer1Value: { optionId: 'opt_none' }, reviewer2Value: { optionId: 'opt_negative' }, resolution: { optionId: 'opt_none' },
            reason: 'Reviewers read the significance test differently.',
          }],
        },
        reviewerRecords: [
          { reviewerId: 'rev_fx_1', values: P2_VALUES, evidence: [p2Finding] },
          { reviewerId: 'rev_fx_2', values: { ...P2_VALUES, [FIELDS.direction]: { optionId: 'opt_negative' } }, evidence: [] },
        ],
        qualityAssessments: [{ reviewerId: 'rev_fx_2', totalScore: 1.5, maxScore: 4, scores: {} }],
      },
      {
        paperId: 'paper_fx_3',
        paper: { title: 'Fixture study C', authors: ['Fixture Author C'], year: 2025, status: 'INCLUDED' },
        template: TEMPLATE,
        consensus: { status: 'DRAFT', templateId: 'tpl_fx', templateVersion: 1, values: {} },
        reviewerRecords: [],
        qualityAssessments: [],
      },
    ],
    themes: [
      {
        id: 'theme_fx_1',
        data: theme('Chatbot tutoring and completion', {
          description: 'Chatbot tutoring is associated with higher course completion in some settings.',
          researchQuestionId: 'rq_fx_1',
        }),
        evidence: [
          themeEvidence('ev_fx_1', {
            paperId: 'paper_fx_1', paperTitle: 'Fixture study A', fieldId: FIELDS.findings, fieldName: 'Main findings',
            value: { stringValue: P1_VALUES[FIELDS.findings] as string, displayValue: P1_VALUES[FIELDS.findings] as string },
          }, 'Study A reports higher completion with chatbot tutoring.', '2026-09-29T10:00:00.000Z'),
          themeEvidence('ev_fx_2', {
            paperId: 'paper_fx_2', paperTitle: 'Fixture study B', fieldId: FIELDS.findings, fieldName: 'Main findings',
            value: { stringValue: P2_VALUES[FIELDS.findings] as string, displayValue: P2_VALUES[FIELDS.findings] as string },
          }, 'Study B reports no significant change.', '2026-09-29T10:05:00.000Z'),
        ],
      },
      {
        id: 'theme_fx_2',
        data: theme('Feedback as a driver'),
        evidence: [
          themeEvidence('ev_fx_3', {
            paperId: 'paper_fx_1', paperTitle: 'Fixture study A', fieldId: FIELDS.mechanism, fieldName: 'Proposed mechanism',
            value: { stringValue: 'Immediate feedback', displayValue: 'Immediate feedback' },
          }, 'Learners credit immediate feedback.', '2026-09-29T11:00:00.000Z'),
          // Cites a paper that is not an included study.
          themeEvidence('ev_fx_4', {
            paperId: 'paper_missing', paperTitle: 'Fixture study outside the review', fieldId: FIELDS.findings, fieldName: 'Main findings',
            value: { stringValue: 'A finding of an excluded fixture study.', displayValue: 'A finding of an excluded fixture study.' },
          }, null, '2026-09-29T11:05:00.000Z'),
          // Cites a value the study does not report.
          themeEvidence('ev_fx_5', {
            paperId: 'paper_fx_2', paperTitle: 'Fixture study B', fieldId: FIELDS.limitations, fieldName: 'Limitations / threats',
            value: { displayValue: 'Not reported' },
          }, 'Study B gives no limitations.', '2026-09-29T11:10:00.000Z'),
        ],
      },
    ],
    qualityStrategies: [{
      id: 'project_fx__strategy',
      data: {
        id: 'project_fx__strategy',
        description: 'Fixture checklist',
        checklists: [{ id: 'project_fx__strategy__default', name: 'Default', criteria: [{ id: 'qc1', question: 'Are the aims clear?', weight: 1 }] }],
      },
    }],
  });
}
