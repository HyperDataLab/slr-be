import { PrismaStatistics } from './prisma.types.js';

export interface RawPrismaCounts {
  totalImported: number;
  duplicates: number;
  passedTitleAbstract: number;
  excludedTitleAbstract: number;
  reportsSought: number;
  reportsNotRetrieved: number;
  reportsAssessed: number;
  excludedFullText: number;
  studiesIncluded: number;
}

export class PrismaCalculator {
  /**
   * Calculates complete PRISMA 2020 flowchart statistics from raw counts.
   * Guarantees that no fake or hardcoded percentages are used.
   */
  static compute(counts: RawPrismaCounts): PrismaStatistics {
    const recordsIdentified = counts.totalImported;
    const duplicatesRemoved = counts.duplicates;
    const recordsScreenedTitleAbstract = Math.max(0, recordsIdentified - duplicatesRemoved);
    const recordsExcludedTitleAbstract = counts.excludedTitleAbstract;

    const reportsSoughtForRetrieval = counts.reportsSought;
    const reportsNotRetrieved = counts.reportsNotRetrieved;
    const reportsAssessedForEligibility = counts.reportsAssessed;
    const reportsExcludedFullText = counts.excludedFullText;
    const studiesIncluded = counts.studiesIncluded;

    return {
      recordsIdentified,
      duplicatesRemoved,
      recordsScreenedTitleAbstract,
      recordsExcludedTitleAbstract,
      reportsSoughtForRetrieval,
      reportsNotRetrieved,
      reportsAssessedForEligibility,
      reportsExcludedFullText,
      studiesIncluded,
    };
  }
}
