import { createHash } from 'node:crypto';
import type {
  ComparabilityValue,
  CorpusFinding,
  CorpusStudy,
  FieldRole,
  FindingRef,
  SlrArtifactCorpus,
  StudyCitation,
} from './slr-artifacts.types.js';

export const sha256 = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

export const finiteNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort()
    .filter((key) => value[key] !== undefined)
    .map((key) => [key, sortKeys(value[key])]));
}

/** JSON with sorted keys, so equal content always hashes the same. */
export const stableStringify = (value: unknown): string => JSON.stringify(sortKeys(value));

export const contentHash = (value: unknown): string => sha256(stableStringify(value));

/** Splits a string without separating a UTF-16 surrogate pair at a storage boundary. */
export function splitStringAtCodePointBoundaries(value: string, maxChars: number): string[] {
  if (!Number.isInteger(maxChars) || maxChars < 1) throw new RangeError('maxChars must be a positive integer');
  const chunks: string[] = [];
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + maxChars, value.length);
    if (end < value.length) {
      const previous = value.charCodeAt(end - 1);
      const next = value.charCodeAt(end);
      const splitsSurrogatePair = previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
      if (splitsSurrogatePair) end += 1;
    }
    chunks.push(value.slice(start, end));
    start = end;
  }
  return chunks.length ? chunks : [''];
}

/** Copies stored data into plain JSON: timestamps become ISO strings, functions and undefined are dropped. */
export function jsonSafe(value: unknown): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (isRecord(value)) {
    if (typeof value.toDate === 'function') return (value.toDate as () => Date)().toISOString();
    return Object.fromEntries(Object.entries(value)
      .filter(([, item]) => item !== undefined && typeof item !== 'function')
      .map(([key, item]) => [key, jsonSafe(item)]));
  }
  return null;
}

/** Comparison key for free-text category values: case, spacing and Unicode form do not matter. */
export const normalizeLabel = (value: string): string =>
  value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export const uniqueSorted = (values: Iterable<string>): string[] => [...new Set(values)].sort();

export const unique = <T>(values: Iterable<T>): T[] => [...new Set(values)];

export function findingId(paperId: string, fieldId: string, matrix?: { columnId: string; rowIndex: number | null }): string {
  const base = `F:${paperId}:${fieldId}`;
  return matrix ? `${base}:${matrix.columnId}:${matrix.rowIndex ?? '-'}` : base;
}

export function evidenceId(parts: Array<string | number>): string {
  return `E:${sha256(parts.join('\u0000')).slice(0, 20)}`;
}

export const artifactId = (runId: string, type: string): string => `${runId}-${type}`;

export const citationOf = (study: CorpusStudy): StudyCitation => ({
  study_id: study.study_id,
  title: study.title,
  authors: study.authors,
  year: study.year,
  doi: study.doi,
  venue: study.venue,
});

export const toFindingRef = (finding: CorpusFinding): FindingRef => ({
  finding_id: finding.finding_id,
  study_id: finding.study_id,
  field_id: finding.field_id,
  field_name: finding.field_name,
  role: finding.role,
  text: finding.value_text,
  is_not_reported: finding.is_not_reported,
  evidence_ids: finding.evidence_ids,
});

/** Lookups over one corpus, so every generator resolves ids the same way. */
export class CorpusIndex {
  readonly studies: Map<string, CorpusStudy>;
  readonly findings: Map<string, CorpusFinding>;
  readonly findingsByStudy = new Map<string, CorpusFinding[]>();
  readonly evidence: Map<string, SlrArtifactCorpus['evidence'][number]>;
  readonly documents: Map<string, SlrArtifactCorpus['documents'][number]>;
  readonly claims: Map<string, SlrArtifactCorpus['claims'][number]>;
  readonly quality: Map<string, SlrArtifactCorpus['quality'][number]>;

  constructor(readonly corpus: SlrArtifactCorpus) {
    this.studies = new Map(corpus.studies.map((study) => [study.study_id, study]));
    this.findings = new Map(corpus.findings.map((finding) => [finding.finding_id, finding]));
    for (const finding of corpus.findings) {
      this.findingsByStudy.set(finding.study_id, [...(this.findingsByStudy.get(finding.study_id) ?? []), finding]);
    }
    this.evidence = new Map(corpus.evidence.map((item) => [item.evidence_id, item]));
    this.documents = new Map(corpus.documents.map((document) => [document.document_id, document]));
    this.claims = new Map(corpus.claims.map((claim) => [claim.claim_id, claim]));
    this.quality = new Map(corpus.quality.map((quality) => [quality.study_id, quality]));
  }

  /** Studies whose extraction consensus is completed; only these feed the synthesis artifacts. */
  synthesizedStudies(): CorpusStudy[] {
    return this.corpus.studies.filter((study) => study.extraction.status === 'COMPLETED');
  }

  studyFindings(studyId: string, roles?: FieldRole[]): CorpusFinding[] {
    const findings = this.findingsByStudy.get(studyId) ?? [];
    return roles ? findings.filter((finding) => finding.role !== null && roles.includes(finding.role)) : findings;
  }

  /** Reported (not "not reported") values of a study for the given roles. */
  reportedFindings(studyId: string, roles: FieldRole[]): CorpusFinding[] {
    return this.studyFindings(studyId, roles).filter((finding) => !finding.is_not_reported);
  }

  /** Theme citations that resolved to a reported value: the only items that count as support. */
  supportingItems(claim: SlrArtifactCorpus['claims'][number]) {
    return claim.items.filter((item) => item.link_status === 'resolved' && item.finding_id !== null && item.study_id !== null);
  }

  supportingStudyIds(claim: SlrArtifactCorpus['claims'][number]): string[] {
    return uniqueSorted(this.supportingItems(claim).map((item) => item.study_id!));
  }

  hasQuoteEvidence(finding: CorpusFinding): boolean {
    return finding.evidence_ids.some((id) => this.evidence.get(id)?.quote_hash_verified);
  }

  /** Normalized reported values of the given studies for one role. */
  roleValues(studyIds: string[], role: FieldRole): Set<string> {
    return new Set(studyIds.flatMap((studyId) => this.reportedFindings(studyId, [role])
      .flatMap((finding) => (finding.values.length ? finding.values : [finding.value_text]))
      .map(normalizeLabel)));
  }
}

/** The PICO-style dimensions checked before two findings are treated as comparable. */
export const COMPARABILITY_ROLES = ['population_context', 'intervention', 'outcome', 'study_design', 'context'] as const;
export type ComparabilityRole = (typeof COMPARABILITY_ROLES)[number];

/**
 * Compares the recorded values of two groups of studies per dimension: `same` when they share a value,
 * `different` when both have values and none is shared, `unknown` when either side recorded nothing.
 * The comparison is textual, so `different` can hide synonyms; it is a prompt for review, not a verdict.
 */
export function compareStudyGroups(
  index: CorpusIndex,
  left: string[],
  right: string[],
): Record<ComparabilityRole, ComparabilityValue> {
  const result = {} as Record<ComparabilityRole, ComparabilityValue>;
  for (const role of COMPARABILITY_ROLES) {
    const leftValues = index.roleValues(left, role);
    const rightValues = index.roleValues(right, role);
    result[role] = !leftValues.size || !rightValues.size ? 'unknown'
      : [...leftValues].some((value) => rightValues.has(value)) ? 'same' : 'different';
  }
  return result;
}
