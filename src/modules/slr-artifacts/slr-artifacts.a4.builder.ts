import { LabelGroups } from './slr-artifacts.grouping.js';
import { artifactBase, type GenerationContext } from './slr-artifacts.context.js';
import { resolveDimension, selectFieldDimensions, type ResolvedDimension } from './slr-artifacts.dimensions.js';
import type {
  A1Artifact,
  A1Row,
  A2Artifact,
  A2Dimension,
  A2Distribution,
  A2TaxonomyNode,
  A4Artifact,
  A4CertaintyEntry,
  A4StudyAssessment,
  A5Artifact,
  A5Group,
  A5Row,
  A6Artifact,
  A6Edge,
  A6Node,
  A6Row,
  A8Artifact,
  A8Axis,
  A8Cell,
  CorpusStudy,
  DimensionRef,
  FieldRole,
} from './slr-artifacts.types.js';
import { citationOf, finiteNumber, normalizeLabel, toFindingRef, unique, uniqueSorted } from './slr-artifacts.utils.js';


// A4 ------------------------------------------------------------------------------------------------

export function buildA4(context: GenerationContext): A4Artifact {
  const { index } = context;
  const questions = new Map(index.corpus.quality_instruments.flatMap((instrument) =>
    instrument.criteria.map((criterion) => [criterion.criterion_id, criterion.question] as const)));
  const assessments: A4StudyAssessment[] = index.corpus.studies.map((study) => {
    const quality = index.quality.get(study.study_id)!;
    const criterionComments = quality.assessments.flatMap((assessment) => assessment.criterion_scores
      .filter((score) => score.comment)
      .map((score) => ({
        reviewer_id: assessment.reviewer_id,
        criterion_id: score.criterion_id,
        question: questions.get(score.criterion_id) ?? null,
        score: score.score,
        comment: score.comment!,
      })));
    const reviewerNotes = quality.assessments.flatMap((assessment) =>
      (assessment.notes ? [{ reviewer_id: assessment.reviewer_id, notes: assessment.notes }] : []));
    return {
      study_id: study.study_id,
      citation: citationOf(study),
      assessment_type: 'quality_checklist',
      status: quality.status,
      final_decision: quality.final_decision,
      final_score: quality.final_score,
      max_score: quality.assessments.map((assessment) => assessment.max_score).find((value) => finiteNumber(value) !== null) ?? null,
      method: quality.method,
      rationale: {
        resolution_notes: quality.resolution_notes,
        criterion_comments: criterionComments,
        reviewer_notes: reviewerNotes,
        available: Boolean(quality.resolution_notes || criterionComments.length || reviewerNotes.length),
      },
      reviewer_count: quality.assessments.length,
    };
  });

  const decisionOf = (studyId: string) => index.quality.get(studyId)?.final_decision ?? null;
  const certainty: A4CertaintyEntry[] = index.corpus.claims.map((claim) => {
    const studyIds = index.supportingStudyIds(claim);
    return {
      target: { kind: 'claim', claim_id: claim.claim_id, title: claim.title },
      method: null,
      rating: null,
      status: 'not_assessed',
      reason: 'No certainty-of-evidence method (such as GRADE or GRADE-CERQual) is recorded for this project, and certainty is never rated automatically.',
      evidence_profile: {
        supporting_study_ids: studyIds,
        high_quality_study_ids: studyIds.filter((studyId) => decisionOf(studyId) === 'HIGH'),
        low_quality_study_ids: studyIds.filter((studyId) => decisionOf(studyId) === 'LOW'),
        unresolved_or_not_assessed_study_ids: studyIds.filter((studyId) => decisionOf(studyId) === null),
      },
    };
  });

  const count = (decision: 'HIGH' | 'LOW') => assessments.filter((assessment) => assessment.final_decision === decision).length;
  return {
    ...artifactBase(context, 'A4', {
      name: 'a4-evidence-quality-matrix',
      related: ['A1', 'A3', 'A7', 'A9', 'A10'],
      limitations: [
        "Study-level assessments come from the project's quality checklist; it is a formal risk-of-bias tool only if the checklist was designed as one.",
        'Certainty per claim is not rated; evidence_profile only counts the quality verdicts of the supporting studies.',
      ],
    }),
    instruments: index.corpus.quality_instruments,
    study_assessments: assessments,
    certainty,
    summary: {
      high: count('HIGH'),
      low: count('LOW'),
      unresolved: assessments.filter((assessment) => assessment.status === 'UNRESOLVED').length,
      not_assessed: assessments.filter((assessment) => assessment.status === 'NOT_ASSESSED').length,
    },
  };
}