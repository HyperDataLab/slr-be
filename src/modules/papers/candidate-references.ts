import { createHash } from 'node:crypto';
import type { TeiReference } from '../grobid/tei-parser.js';
import { CandidateStatus, type CandidatePaperDto } from './candidate-papers.types.js';

/** What the project already holds, to tell a reference that is already a paper from a new one. */
export interface KnownPapers {
  dois: Set<string>;
  titles: Set<string>;
}

export const normalizeDoi = (doi: string | undefined): string => (doi ?? '').trim().toLowerCase();
export const normalizeTitle = (title: string | undefined): string => (title ?? '').trim().toLowerCase();

/** A promoted candidate is in the repository, but is not a duplicate match. */
export const countDuplicateCandidates = (
  candidates: Pick<CandidatePaperDto, 'status' | 'selectedAt'>[],
): number => candidates.filter(
  (candidate) => candidate.status === CandidateStatus.Matched && !candidate.selectedAt,
).length;

const ID_HASH_LENGTH = 12;

/** The same reference of the same paper always gets the same id, so extracting twice adds nothing. */
export const candidateIdOf = (paperId: string, reference: TeiReference): string => {
  const digest = createHash('sha256').update(reference.id || reference.text).digest('hex').slice(0, ID_HASH_LENGTH);
  return `cand_${paperId}_${digest}`;
};

/**
 * Turns the references GROBID found into candidates. Quality is the share of the fields a citation
 * should carry (title, authors, year, DOI) that were recognised; a reference whose DOI or title matches
 * a paper of the project is already in the repository.
 */
export const buildCandidates = (
  origin: { id: string; title: string },
  references: TeiReference[],
  known: KnownPapers,
): CandidatePaperDto[] =>
  references.map((reference) => {
    const title = reference.title?.trim() || reference.text.trim();
    const recognised = [
      { label: 'title', present: Boolean(reference.title?.trim()) },
      { label: 'authors', present: reference.authors.length > 0 },
      { label: 'year', present: reference.year !== undefined },
      { label: 'DOI', present: Boolean(reference.doi) },
    ];
    const missing = recognised.filter((field) => !field.present).map((field) => field.label);
    const quality = (recognised.length - missing.length) / recognised.length;
    const matched = (reference.doi !== undefined && known.dois.has(normalizeDoi(reference.doi)))
      || known.titles.has(normalizeTitle(reference.title));

    return {
      candidateId: candidateIdOf(origin.id, reference),
      originPaperId: origin.id,
      originPaperTitle: origin.title,
      title,
      authors: reference.authors.join(', ') || undefined,
      publicationYear: reference.year === undefined ? undefined : String(reference.year),
      doi: reference.doi,
      rawReference: reference.text,
      status: matched ? CandidateStatus.Matched : CandidateStatus.Detected,
      statusText: matched ? 'Matched' : 'Detected',
      confidenceScore: quality,
      extractionQualityScore: quality,
      matchConfidenceScore: matched ? 1 : 0,
      isSelectedInProjectRepository: matched,
      validationNote: missing.length ? `Not recognised in the reference: ${missing.join(', ')}` : undefined,
    };
  });
