import type { Paper } from '../papers/papers.types.js';
import type { PrismaStatistics } from './prisma.types.js';

/** The fields of a paper that decide where it sits in the PRISMA 2020 flow. */
export type PrismaPaperFacts = Partial<Pick<Paper, 'status' | 'isDuplicate' | 'screeningStage' | 'pdfUrl'>> & {
  pdf?: Partial<Pick<NonNullable<Paper['pdf']>, 'storagePath'>>;
};

/** Same rules the paper pool applies: a duplicate is flagged by status or by `isDuplicate`; full text by a PDF. */
const isDuplicate = (paper: PrismaPaperFacts): boolean => paper.status === 'DUPLICATE' || paper.isDuplicate === true;

const hasFullText = (paper: PrismaPaperFacts): boolean => Boolean(paper.pdfUrl || paper.pdf?.storagePath);

export class PrismaCalculator {
  /**
   * PRISMA 2020 flow numbers, counted from the papers themselves:
   * - identified: every paper; removed before screening: duplicates (`DUPLICATE` status or `isDuplicate`).
   * - screened: records with a screening decision or active screening status; `IMPORTED` remains pre-screening.
   * - excluded at Title/Abstract: `EXCLUDED` papers whose last screening stage was not Full Text. Papers
   *   still waiting for a decision are not excluded.
   * - sought for retrieval: papers that passed Title/Abstract, whether or not they are decided yet.
   * - not retrieved: papers waiting for a Full Text decision that have no full text yet.
   * - assessed: only reports with a final full-text outcome (`INCLUDED` or full-text `EXCLUDED`).
   * - excluded at Full Text: `EXCLUDED` papers whose last screening stage was Full Text.
   * A review in progress does not balance: undecided papers are neither excluded nor included.
   */
  static fromPapers(papers: PrismaPaperFacts[]): PrismaStatistics {
    const eligibleForScreening = papers.filter((paper) => !isDuplicate(paper));
    const screened = eligibleForScreening.filter((paper) => paper.status !== 'IMPORTED');
    const excluded = screened.filter((paper) => paper.status === 'EXCLUDED');
    const excludedFullText = excluded.filter((paper) => paper.screeningStage === 'FULL_TEXT').length;
    const awaitingFullText = screened.filter((paper) => paper.status === 'SCREENING_FULL_TEXT');
    const studiesIncluded = screened.filter((paper) => paper.status === 'INCLUDED').length;

    const reportsSoughtForRetrieval = awaitingFullText.length + studiesIncluded + excludedFullText;
    const reportsNotRetrieved = awaitingFullText.filter((paper) => !hasFullText(paper)).length;

    return {
      recordsIdentified: papers.length,
      duplicatesRemoved: papers.length - eligibleForScreening.length,
      recordsScreenedTitleAbstract: screened.length,
      recordsExcludedTitleAbstract: excluded.length - excludedFullText,
      reportsSoughtForRetrieval,
      reportsNotRetrieved,
      reportsAssessedForEligibility: studiesIncluded + excludedFullText,
      reportsExcludedFullText: excludedFullText,
      studiesIncluded,
    };
  }
}
