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


// A1 ------------------------------------------------------------------------------------------------

export function buildA1(context: GenerationContext): A1Artifact {
  const { index } = context;
  const citedFinding = (findingId: string) => toFindingRef(index.findings.get(findingId)!);
  const rows: A1Row[] = index.corpus.claims.map((claim) => {
    const studyIds = index.supportingStudyIds(claim);
    return {
      row_id: `A1:${claim.claim_id}`,
      synthesis_group: { claim_id: claim.claim_id, title: claim.title, research_question_id: claim.research_question_id },
      synthesized_finding: { text: claim.description ?? claim.title, origin: 'researcher', claim_id: claim.claim_id },
      supporting_findings: index.supportingItems(claim).map((item) => ({
        item_id: item.item_id,
        study_id: item.study_id!,
        cited_finding: citedFinding(item.finding_id!),
        value_drift: item.value_drift,
        notes: item.notes,
        cited_snapshot: item.cited_snapshot,
        related_findings: index.reportedFindings(item.study_id!, ['finding', 'conclusion'])
          .filter((finding) => finding.finding_id !== item.finding_id)
          .map(toFindingRef),
      })),
      not_reported_items: claim.items.filter((item) => item.link_status === 'resolved_not_reported').map((item) => ({
        item_id: item.item_id,
        study_id: item.study_id!,
        cited_finding: citedFinding(item.finding_id!),
        notes: item.notes,
        cited_snapshot: item.cited_snapshot,
      })),
      unresolved_items: claim.items.filter((item) => item.link_status === 'unresolved').map((item) => ({
        item_id: item.item_id,
        extracted_data_value_id: item.extracted_data_value_id,
        unresolved_reason: item.unresolved_reason!,
        study_id: item.study_id,
        notes: item.notes,
        cited_snapshot: item.cited_snapshot,
      })),
      outcomes: studyIds.flatMap((studyId) => index.reportedFindings(studyId, ['outcome']).map(toFindingRef)),
      limitations: studyIds.flatMap((studyId) => index.reportedFindings(studyId, ['limitation']).map(toFindingRef)),
      study_ids: studyIds,
      citations: studyIds.map((studyId) => citationOf(index.studies.get(studyId)!)),
    };
  });
  const cited = new Set(rows.flatMap((row) => row.study_ids));
  const count = (key: 'not_reported_items' | 'unresolved_items') => rows.reduce((total, row) => total + row[key].length, 0);
  const limitations = [
    "Synthesized findings are the review team's synthesis themes; no synthesized finding is generated automatically.",
    'Supporting findings are the extracted values each theme cites, read from the current consensus. Researcher notes and the snapshot stored when a value was cited are shown apart and never replace the current value.',
  ];
  if (!rows.length) limitations.push('No synthesis themes are defined yet, so the matrix has no synthesized findings.');
  if (count('not_reported_items')) limitations.push(`${count('not_reported_items')} citation(s) point to values the studies did not report; they are listed but not counted as support.`);
  if (count('unresolved_items')) limitations.push(`${count('unresolved_items')} citation(s) do not resolve to an extracted value of the corpus; see unresolved_items and the corpus issues.`);
  return {
    ...artifactBase(context, 'A1', { name: 'a1-knowledge-synthesis-matrix', limitations, related: ['A3', 'A4', 'A5', 'A10'] }),
    rows,
    unsynthesized_findings: index.synthesizedStudies()
      .filter((study) => !cited.has(study.study_id))
      .flatMap((study) => index.reportedFindings(study.study_id, ['finding', 'conclusion']).map(toFindingRef)),
  };
}