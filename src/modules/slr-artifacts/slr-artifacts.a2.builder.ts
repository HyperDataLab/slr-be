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


const distribution = (groups: LabelGroups<string>, keyPrefix: string): A2Distribution[] =>
  groups.entries().map(({ key, label, items }) => {
    const studyIds = uniqueSorted(items);
    return { key: `${keyPrefix}:${key}`, label, study_count: studyIds.length, study_ids: studyIds };
  });


// A2 ------------------------------------------------------------------------------------------------

function toA2Dimension(context: GenerationContext, dimension: ResolvedDimension): A2Dimension {
  const studies = context.index.synthesizedStudies();
  const assignments = new Map(studies.map((study) => [study.study_id, dimension.assign(study.study_id)]));
  return {
    dimension_id: dimension.dimension_id,
    name: dimension.name,
    source: dimension.source,
    categories: dimension.categories.map((category) => {
      const members = studies.filter((study) => assignments.get(study.study_id)!.categoryIds.includes(category.category_id));
      return {
        category_id: category.category_id,
        label: category.label,
        study_count: members.length,
        study_ids: members.map((study) => study.study_id),
        finding_ids: members.flatMap((study) => assignments.get(study.study_id)!.findingIds),
      };
    }),
    not_reported_study_ids: studies.filter((study) => assignments.get(study.study_id)!.notReported).map((study) => study.study_id),
    missing_study_ids: studies.filter((study) => !assignments.get(study.study_id)!.findingIds.length).map((study) => study.study_id),
  };
}


function yearOf(context: GenerationContext, study: CorpusStudy): number | null {
  if (study.year !== null) return study.year;
  const extracted = context.index.reportedFindings(study.study_id, ['publication_year'])
    .map((finding) => Number(finding.value_text)).find((value) => Number.isInteger(value));
  return extracted ?? null;
}


export function buildA2(context: GenerationContext): A2Artifact {
  const { index } = context;
  const studies = index.corpus.studies;
  const synthesized = index.synthesizedStudies();
  const selectDimensions = selectFieldDimensions(index);
  const roleDimensions = (['study_design', 'topic'] as FieldRole[])
    .filter((role) => !selectDimensions.some((dimension) => dimension.source.role === role))
    .flatMap((role) => resolveDimension(index, { role }) ?? []);
  const dimensions = [...selectDimensions, ...roleDimensions].map((dimension) => toA2Dimension(context, dimension));

  const taxonomy: A2TaxonomyNode = {
    node_id: 'T:root',
    label: index.corpus.project.title ?? 'Included studies',
    level: 'root',
    study_count: synthesized.length,
    study_ids: synthesized.map((study) => study.study_id),
    children: dimensions.map((dimension) => {
      const studyIds = uniqueSorted(dimension.categories.flatMap((category) => category.study_ids));
      return {
        node_id: `T:${dimension.dimension_id}`,
        label: dimension.name,
        level: 'dimension' as const,
        study_count: studyIds.length,
        study_ids: studyIds,
        children: dimension.categories.map((category) => ({
          node_id: `T:${dimension.dimension_id}:${category.category_id}`,
          label: category.label,
          level: 'category' as const,
          study_count: category.study_count,
          study_ids: category.study_ids,
          children: [],
        })),
      };
    }),
  };

  const years = new LabelGroups<string>();
  const venues = new LabelGroups<string>();
  const keywords = new LabelGroups<string>();
  for (const study of studies) {
    const year = yearOf(context, study);
    years.add(year === null ? 'Unknown' : String(year), study.study_id);
    venues.add(study.venue ?? 'Unknown', study.study_id);
    study.keywords.forEach((keyword) => keywords.add(keyword, study.study_id));
  }
  const contexts = new LabelGroups<string>();
  for (const study of synthesized) {
    for (const finding of index.reportedFindings(study.study_id, ['population_context', 'context'])) {
      finding.values.forEach((value) => contexts.add(value, study.study_id));
    }
  }
  const byQuestion: A2Distribution[] = index.corpus.research_questions.map((question) => {
    const studyIds = uniqueSorted(index.corpus.claims
      .filter((claim) => claim.research_question_id === question.rq_id)
      .flatMap((claim) => index.supportingStudyIds(claim)));
    return { key: `rq:${question.rq_id}`, label: question.code ?? question.question, study_count: studyIds.length, study_ids: studyIds };
  });

  const limitations = [
    'Bibliographic distributions (year, venue, keyword) cover every included study; classification dimensions cover studies with completed extraction.',
    'Free-text values are grouped by exact normalized text, so synonyms appear as separate categories.',
  ];
  if (!dimensions.length) limitations.push('No select field or field mapped to study_design/topic exists, so the taxonomy has no dimensions.');
  return {
    ...artifactBase(context, 'A2', { name: 'a2-research-landscape', limitations, related: ['A8', 'A10'] }),
    total_included_studies: studies.length,
    synthesized_study_ids: synthesized.map((study) => study.study_id),
    dimensions,
    taxonomy,
    distributions: {
      by_year: distribution(years, 'year').sort((left, right) => left.label.localeCompare(right.label)),
      by_venue: distribution(venues, 'venue'),
      by_keyword: distribution(keywords, 'keyword'),
      by_context: distribution(contexts, 'context'),
      by_research_question: byQuestion,
    },
  };
}