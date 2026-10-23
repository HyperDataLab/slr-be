import { buildExtractionCitation } from '../data-extraction/extraction.persistence.js';
import type { ExtractionField, ExtractionSection, ExtractionTemplate } from '../data-extraction/extraction.types.js';
import { isResolutionFinal } from '../quality-assessment/quality-dashboard.js';
import { resolveFieldRole } from './slr-artifacts.field-roles.js';
import {
  SLR_CORPUS_VERSION,
  type CorpusClaim,
  type CorpusDocument,
  type CorpusEvidence,
  type CorpusExtractionDecision,
  type CorpusFieldRoleBinding,
  type CorpusFinding,
  type CorpusIssue,
  type CorpusQuality,
  type CorpusQualityInstrument,
  type CorpusStudy,
  type FieldRole,
  type SlrArtifactCorpus,
} from './slr-artifacts.types.js';
import {
  contentHash,
  evidenceId,
  findingId,
  finiteNumber,
  isRecord,
  sha256,
  stableStringify,
  text,
  uniqueSorted,
} from './slr-artifacts.utils.js';

type Data = Record<string, unknown>;

/** Raw Firestore data of one included paper, as loaded by the service. */
export interface CorpusPaperSource {
  paperId: string;
  paper: Data;
  template: ExtractionTemplate | null;
  consensus: Data | null;
  reviewerRecords: Data[];
  qualityAssessments: Data[];
}

export interface CorpusSourceData {
  projectId: string;
  project: Data;
  protocol: Data | null;
  papers: CorpusPaperSource[];
  themes: Array<{ id: string; data: Data }>;
  qualityStrategies: Array<{ id: string; data: Data }>;
}

export interface CorpusBuildOptions {
  fieldRoles?: Record<string, FieldRole | null>;
  builtAt: string;
}

/** Shortest researcher excerpt that is matched against evidence quotes; shorter text matches by chance. */
export const MIN_EXCERPT_MATCH_LENGTH = 20;

interface NormalizedValue {
  text: string;
  values: string[];
  optionIds: string[];
  notReported: boolean;
}

function normalizeValue(value: unknown, field: ExtractionField): NormalizedValue | null | 'uninterpreted' {
  if (value === undefined || value === null) return null;
  const optionLabel = (optionId: string): string | null =>
    field.options.find((option) => option.optionId === optionId)?.value ?? null;
  const fromStrings = (items: string[]): NormalizedValue | null => {
    const trimmed = items.map((item) => item.trim()).filter(Boolean);
    if (!trimmed.length) return null;
    const isOptions = (field.fieldType === 4 || field.fieldType === 5) && trimmed.every((item) => optionLabel(item) !== null);
    const values = isOptions ? trimmed.map((item) => optionLabel(item)!) : trimmed;
    return { text: values.join('; '), values, optionIds: isOptions ? trimmed : [], notReported: false };
  };

  if (typeof value === 'string') return fromStrings([value]);
  if (typeof value === 'number' || typeof value === 'boolean') {
    return { text: String(value), values: [String(value)], optionIds: [], notReported: false };
  }
  if (Array.isArray(value)) {
    return value.every((item) => typeof item === 'string') ? fromStrings(value as string[]) : 'uninterpreted';
  }
  if (!isRecord(value)) return 'uninterpreted';
  if (value.isNotReported === true) return { text: 'Not reported', values: [], optionIds: [], notReported: true };
  if (typeof value.stringValue === 'string') return fromStrings([value.stringValue]);
  if (finiteNumber(value.numericValue) !== null) return normalizeValue(value.numericValue, field);
  if (typeof value.booleanValue === 'boolean') return normalizeValue(value.booleanValue, field);
  if (typeof value.optionId === 'string') return fromStrings([value.optionId]);
  if (Array.isArray(value.optionIds)) return normalizeValue(value.optionIds, field);
  if (Array.isArray(value.values)) return normalizeValue(value.values, field);
  return 'uninterpreted';
}

interface MatrixCell {
  columnId: string;
  columnName: string;
  rowIndex: number | null;
  cell: unknown;
}

function matrixCells(value: unknown, section: ExtractionSection): MatrixCell[] | null {
  const columns = section.matrixColumns ?? [];
  const nameOf = (columnId: string): string => columns.find((column) => column.columnId === columnId)?.name ?? columnId;
  if (isRecord(value) && !Array.isArray(value.cells)) {
    const keyed = columns
      .filter((column) => column.columnId && Object.prototype.hasOwnProperty.call(value, column.columnId))
      .map((column) => ({ columnId: column.columnId!, columnName: column.name, rowIndex: null, cell: value[column.columnId!] }));
    return keyed.length ? keyed : null;
  }
  const cells = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.cells) ? value.cells : null;
  if (!cells) return null;
  return cells.flatMap((cell): MatrixCell[] => {
    if (!isRecord(cell)) return [];
    const columnId = text(cell.matrixColumnId) ?? text(cell.columnId)
      ?? (typeof cell.matrixColumnIndex === 'number' ? columns[cell.matrixColumnIndex]?.columnId ?? null : null);
    if (!columnId) return [];
    return [{
      columnId,
      columnName: nameOf(columnId),
      rowIndex: typeof cell.matrixRowIndex === 'number' ? cell.matrixRowIndex : null,
      cell: cell.value ?? cell.answer ?? cell,
    }];
  });
}

function templateFields(template: ExtractionTemplate): Array<{ field: ExtractionField; section: ExtractionSection }> {
  const result: Array<{ field: ExtractionField; section: ExtractionSection }> = [];
  const visit = (field: ExtractionField, section: ExtractionSection): void => {
    if (field.fieldId) result.push({ field, section });
    field.subFields.forEach((subField) => visit(subField, section));
  };
  [...template.sections].sort((left, right) => left.orderIndex - right.orderIndex)
    .forEach((section) => [...section.fields].sort((left, right) => left.orderIndex - right.orderIndex)
      .forEach((field) => visit(field, section)));
  return result;
}

function keywordsOf(paper: Data): string[] {
  const raw = paper.keywords;
  const items = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string')
    : typeof raw === 'string' ? raw.split(/[;,]/) : [];
  return uniqueSorted(items.map((item) => item.trim()).filter(Boolean));
}

function reviewerValues(record: Data): Data {
  if (isRecord(record.values)) return record.values;
  return isRecord(record.draftValues) ? record.draftValues : {};
}

function readStudy(source: CorpusPaperSource, completed: boolean): CorpusStudy {
  const citation = buildExtractionCitation(source.paper);
  return {
    study_id: source.paperId,
    title: citation.title,
    authors: citation.authors.map((author) => (typeof author === 'string' ? author : author.name)),
    year: citation.year ?? null,
    doi: citation.doi ?? null,
    venue: citation.journal ?? null,
    keywords: keywordsOf(source.paper),
    extraction: {
      status: completed ? 'COMPLETED' : 'NOT_COMPLETED',
      template_id: source.template?.templateId ?? null,
      template_version: source.template?.version ?? null,
      consensus_version: completed ? finiteNumber(source.consensus?.version) : null,
      completed_at: completed ? text(source.consensus?.completedAt) : null,
    },
    document_ids: [],
  };
}

function readQuality(source: CorpusPaperSource): CorpusQuality {
  const resolution = isRecord(source.paper.qualityResolution) ? source.paper.qualityResolution : null;
  const resolved = isResolutionFinal(resolution);
  const decision = resolved ? Number(resolution!.finalDecision) : Number.NaN;
  const assessments = source.qualityAssessments.map((assessment) => ({
    reviewer_id: text(assessment.reviewerId) ?? text(assessment.id) ?? 'unknown',
    total_score: finiteNumber(assessment.totalScore),
    max_score: finiteNumber(assessment.maxScore),
    notes: text(assessment.notes),
    criterion_scores: isRecord(assessment.scores)
      ? Object.keys(assessment.scores).sort().map((criterionId) => {
        const score = (assessment.scores as Data)[criterionId];
        return {
          criterion_id: criterionId,
          score: isRecord(score) ? finiteNumber(score.score) : finiteNumber(score),
          comment: isRecord(score) ? text(score.comment) : null,
        };
      })
      : [],
    updated_at: text(assessment.updatedAt),
  })).sort((left, right) => left.reviewer_id.localeCompare(right.reviewer_id));
  return {
    study_id: source.paperId,
    status: resolved ? 'RESOLVED' : assessments.length ? 'UNRESOLVED' : 'NOT_ASSESSED',
    final_decision: resolved ? (decision === 1 ? 'HIGH' : 'LOW') : null,
    final_score: resolved ? finiteNumber(resolution!.finalScore) : null,
    method: resolved && (resolution!.method === 'MANUAL' || resolution!.method === 'AUTO') ? resolution!.method : null,
    resolved_by: resolved ? text(resolution!.resolvedBy) : null,
    resolved_at: resolved ? text(resolution!.resolvedAt) : null,
    resolution_notes: resolved ? text(resolution!.resolutionNotes) : null,
    assessments,
  };
}

function readInstruments(strategies: CorpusSourceData['qualityStrategies']): CorpusQualityInstrument[] {
  return [...strategies].sort((left, right) => left.id.localeCompare(right.id)).map(({ id, data }) => ({
    strategy_id: text(data.id) ?? id,
    description: text(data.description),
    criteria: (Array.isArray(data.checklists) ? data.checklists : []).filter(isRecord).flatMap((checklist) =>
      (Array.isArray(checklist.criteria) ? checklist.criteria : []).filter(isRecord).flatMap((criterion) => {
        const criterionId = text(criterion.id);
        const question = text(criterion.question);
        if (!criterionId || !question) return [];
        return [{
          criterion_id: criterionId,
          checklist_id: text(checklist.id) ?? '',
          checklist_name: text(checklist.name) ?? '',
          question,
          weight: finiteNumber(criterion.weight),
        }];
      })),
  }));
}

function displayAny(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return stableStringify(value);
}

/**
 * Builds the shared corpus that every artifact is generated from. It only reorganizes stored data:
 * ids are the stored ids (or composites of them), values are the completed extraction consensus, and
 * quotes are the reviewers' stored evidence. Nothing is inferred, and data that cannot be interpreted is
 * reported in `issues` instead of being guessed.
 */
export function buildArtifactCorpus(source: CorpusSourceData, options: CorpusBuildOptions): SlrArtifactCorpus {
  const issues: CorpusIssue[] = [];
  const protocol = source.protocol ?? {};
  const pico = isRecord(protocol.pico) ? protocol.pico : {};
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];

  const studies: CorpusStudy[] = [];
  const findings: CorpusFinding[] = [];
  const evidenceById = new Map<string, CorpusEvidence & { matches: Set<CorpusEvidence['consensus_value_match']> }>();
  const documents = new Map<string, CorpusDocument>();
  const bindings = new Map<string, CorpusFieldRoleBinding>();
  const decisions: CorpusExtractionDecision[] = [];
  const quality: CorpusQuality[] = [];

  const addDocument = (documentId: string, studyId: string, revision?: string | null, hash?: string | null): void => {
    const document = documents.get(documentId) ?? {
      document_id: documentId, study_id: studyId, kind: 'fulltext_markdown' as const, source_revisions: [], source_hashes: [],
    };
    if (document.study_id !== studyId) {
      issues.push({ code: 'DOCUMENT_SHARED_BY_STUDIES', message: `Document ${documentId} is cited by more than one study`, study_id: studyId });
      return;
    }
    if (revision) document.source_revisions = uniqueSorted([...document.source_revisions, revision]);
    if (hash) document.source_hashes = uniqueSorted([...document.source_hashes, hash]);
    documents.set(documentId, document);
  };

  for (const paperSource of [...source.papers].sort((left, right) => left.paperId.localeCompare(right.paperId))) {
    const { paperId, template, consensus } = paperSource;
    const completed = consensus?.status === 'COMPLETED' && template !== null && isRecord(consensus.values);
    const study = readStudy(paperSource, completed);
    studies.push(study);
    quality.push(readQuality(paperSource));

    const markdownAsset = isRecord(paperSource.paper.metadataFile) ? text(paperSource.paper.metadataFile.publicId) : null;
    if (markdownAsset) addDocument(markdownAsset, paperId);
    if (!completed) {
      if (consensus?.status !== 'COMPLETED') {
        issues.push({ code: 'EXTRACTION_NOT_COMPLETED', message: 'Included study has no completed extraction consensus', study_id: paperId });
      } else {
        issues.push({ code: 'TEMPLATE_SNAPSHOT_MISSING', message: 'Assigned extraction template snapshot is unavailable', study_id: paperId });
      }
      continue;
    }

    const consensusValues = consensus!.values as Data;
    const fieldFindings = new Map<string, CorpusFinding[]>();
    for (const { field, section } of templateFields(template!)) {
      const fieldId = field.fieldId!;
      const { role, source: roleSource } = resolveFieldRole(field, section, options.fieldRoles);
      const bindingKey = `${template!.templateId}@${template!.version}:${fieldId}`;
      if (!bindings.has(bindingKey)) {
        bindings.set(bindingKey, {
          template_id: template!.templateId,
          template_version: template!.version,
          field_id: fieldId,
          field_name: field.name,
          section_name: section.name,
          field_type: field.fieldType,
          role,
          source: roleSource,
          options: field.options.flatMap((option) => (option.optionId ? [{ option_id: option.optionId, label: option.value }] : [])),
        });
      }

      const value = consensusValues[fieldId];
      const isMatrix = section.sectionType === 1 && (section.matrixColumns?.length ?? 0) > 0;
      const cells = isMatrix ? matrixCells(value, section) : null;
      const entries: Array<{ matrix: MatrixCell | null; value: unknown }> = cells
        ? cells.map((cell) => ({ matrix: cell, value: cell.cell }))
        : [{ matrix: null, value }];

      for (const entry of entries) {
        const normalized = normalizeValue(entry.value, field);
        if (normalized === null) continue;
        if (normalized === 'uninterpreted') {
          issues.push({ code: 'UNINTERPRETED_VALUE', message: `Value of field ${fieldId} has an unsupported shape and was not used`, study_id: paperId });
          continue;
        }
        const finding: CorpusFinding = {
          finding_id: findingId(paperId, fieldId, entry.matrix ? { columnId: entry.matrix.columnId, rowIndex: entry.matrix.rowIndex } : undefined),
          study_id: paperId,
          template_id: template!.templateId,
          template_version: template!.version,
          field_id: fieldId,
          field_name: field.name,
          section_name: section.name,
          role,
          role_source: roleSource,
          value_text: normalized.text,
          values: normalized.values,
          option_ids: normalized.optionIds,
          is_not_reported: normalized.notReported,
          matrix: entry.matrix
            ? { column_id: entry.matrix.columnId, column_name: entry.matrix.columnName, row_index: entry.matrix.rowIndex }
            : null,
          evidence_ids: [],
        };
        findings.push(finding);
        fieldFindings.set(fieldId, [...(fieldFindings.get(fieldId) ?? []), finding]);
      }
    }

    for (const record of [...paperSource.reviewerRecords].sort((left, right) =>
      String(left.reviewerId ?? '').localeCompare(String(right.reviewerId ?? '')))) {
      const reviewerId = text(record.reviewerId) ?? 'unknown';
      const values = reviewerValues(record);
      for (const item of Array.isArray(record.evidence) ? record.evidence : []) {
        if (!isRecord(item)) continue;
        const fieldId = text(item.fieldId);
        const documentId = text(item.sourceAssetId);
        const quote = typeof item.quote === 'string' && item.quote.trim() ? item.quote : null;
        if (!fieldId || !documentId || !quote) {
          issues.push({ code: 'EVIDENCE_INCOMPLETE', message: 'Evidence without field, source asset, or quote was ignored', study_id: paperId });
          continue;
        }
        const sourceRevision = text(item.sourceRevision) ?? '';
        const startOffset = finiteNumber(item.startOffset);
        const endOffset = finiteNumber(item.endOffset);
        const id = evidenceId([paperId, fieldId, documentId, sourceRevision, startOffset ?? '', endOffset ?? '', quote]);
        const quoteHash = text(item.quoteHash);
        const match = !Object.prototype.hasOwnProperty.call(values, fieldId)
          ? 'unknown' as const
          : stableStringify(values[fieldId]) === stableStringify(consensusValues[fieldId]) ? 'match' as const : 'mismatch' as const;
        const existing = evidenceById.get(id);
        if (existing) {
          existing.reviewer_ids = uniqueSorted([...existing.reviewer_ids, reviewerId]);
          existing.matches.add(match);
          continue;
        }
        const linked = fieldFindings.get(fieldId) ?? [];
        if (!linked.length) {
          issues.push({ code: 'EVIDENCE_WITHOUT_FINDING', message: `Evidence for field ${fieldId} has no consensus value`, study_id: paperId });
        }
        addDocument(documentId, paperId, sourceRevision || null, text(item.sourceHash));
        evidenceById.set(id, {
          evidence_id: id,
          study_id: paperId,
          field_id: fieldId,
          finding_ids: linked.map((finding) => finding.finding_id),
          document_id: documentId,
          source_revision: sourceRevision,
          source_hash: text(item.sourceHash),
          source_location: {
            page: finiteNumber(item.pdfPage),
            section: text(item.section),
            paragraph: finiteNumber(item.paragraph),
            table_or_figure: null,
            ...(startOffset !== null ? { char_start: startOffset } : {}),
            ...(endOffset !== null ? { char_end: endOffset } : {}),
          },
          quote,
          quote_hash: quoteHash,
          quote_hash_verified: quoteHash !== null && sha256(quote) === quoteHash,
          reviewer_ids: [reviewerId],
          consensus_value_match: match,
          matches: new Set([match]),
        });
        linked.forEach((finding) => finding.evidence_ids.push(id));
      }
    }

    for (const decision of Array.isArray(consensus!.findings) ? consensus!.findings : []) {
      if (!isRecord(decision) || !text(decision.findingId) || !text(decision.fieldId)) continue;
      decisions.push({
        decision_id: `X:${paperId}:${text(decision.findingId)}`,
        study_id: paperId,
        field_id: text(decision.fieldId)!,
        kind: text(decision.kind) ?? 'UNKNOWN',
        status: text(decision.status) ?? 'UNKNOWN',
        reason: text(decision.reason),
        reviewer_values: [decision.reviewer1Value, decision.reviewer2Value].map(displayAny).filter(Boolean),
        resolution: displayAny(decision.resolution) || null,
      });
    }
  }

  const evidence: CorpusEvidence[] = [...evidenceById.values()].map(({ matches, ...item }) => ({
    ...item,
    consensus_value_match: matches.has('match') ? 'match' : matches.has('mismatch') ? 'mismatch' : 'unknown',
  }));
  const documentList = [...documents.values()].sort((left, right) => left.document_id.localeCompare(right.document_id));
  for (const study of studies) {
    study.document_ids = documentList.filter((document) => document.study_id === study.study_id).map((document) => document.document_id);
  }

  const studyIds = new Set(studies.map((study) => study.study_id));
  const claims: CorpusClaim[] = [];
  for (const { id, data } of [...source.themes].sort((left, right) => left.id.localeCompare(right.id))) {
    const title = text(data.title) ?? text(data.name);
    if (!title) {
      issues.push({ code: 'THEME_WITHOUT_TITLE', message: 'Synthesis theme without a title was ignored', claim_id: id });
      continue;
    }
    const rawItems = Array.isArray(data.evidence) ? data.evidence : Array.isArray(data.evidences) ? data.evidences : [];
    const items = rawItems.flatMap((item, index) => {
      const studyId = isRecord(item) ? text(item.paperId) : null;
      if (!isRecord(item) || !studyId) {
        issues.push({ code: 'THEME_ITEM_WITHOUT_STUDY', message: 'Theme evidence without a paper id was ignored', claim_id: id });
        return [];
      }
      const excerpt = text(item.excerpt) ?? '';
      const knownStudy = studyIds.has(studyId);
      if (!knownStudy) {
        issues.push({ code: 'THEME_ITEM_UNKNOWN_STUDY', message: `Theme cites paper ${studyId}, which is not an included study`, claim_id: id });
      }
      return [{
        item_id: text(item.id) ?? `${id}#${index}`,
        study_id: studyId,
        finding_summary: text(item.findingSummary) ?? '',
        excerpt,
        excerpt_evidence_ids: excerpt.length >= MIN_EXCERPT_MATCH_LENGTH
          ? evidence.filter((candidate) => candidate.study_id === studyId && candidate.quote.includes(excerpt))
            .map((candidate) => candidate.evidence_id)
          : [],
        known_study: knownStudy,
      }];
    });
    claims.push({
      claim_id: id,
      origin: 'researcher_theme',
      title,
      description: text(data.description),
      research_question_id: text(data.researchQuestionId),
      items,
    });
  }

  const content: Omit<SlrArtifactCorpus, 'corpus_hash' | 'built_at'> = {
    corpus_version: SLR_CORPUS_VERSION,
    project_id: source.projectId,
    project: { title: text(source.project.title) ?? text(source.project.name) },
    research_questions: (Array.isArray(protocol.researchQuestions) ? protocol.researchQuestions : []).filter(isRecord)
      .flatMap((question) => (text(question.id) && text(question.question)
        ? [{ rq_id: text(question.id)!, code: text(question.code), question: text(question.question)! }]
        : [])),
    picoc: {
      population: strings(pico.population),
      intervention: strings(pico.intervention),
      comparison: strings(pico.comparison),
      outcome: strings(pico.outcome),
      context: strings(pico.context),
    },
    studies,
    documents: documentList,
    findings,
    evidence,
    claims,
    quality,
    quality_instruments: readInstruments(source.qualityStrategies),
    extraction_decisions: decisions,
    field_roles: [...bindings.values()],
    issues,
  };
  return { ...content, corpus_hash: contentHash(content), built_at: options.builtAt };
}
