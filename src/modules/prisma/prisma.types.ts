export interface PrismaStatistics {
  recordsIdentified: number;
  duplicatesRemoved: number;
  recordsScreenedTitleAbstract: number;
  recordsExcludedTitleAbstract: number;
  reportsSoughtForRetrieval: number;
  reportsNotRetrieved: number;
  reportsAssessedForEligibility: number;
  reportsExcludedFullText: number;
  studiesIncluded: number;
}

export interface PrismaReport {
  id: string;
  projectId: string;
  version: number;
  generatedBy: string;
  generatedAt: string;
  statistics: PrismaStatistics;
}
