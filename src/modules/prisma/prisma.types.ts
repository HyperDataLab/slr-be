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
  version: number | string;
  generatedBy: string;
  generatedAt: string;
  notes?: string | null;
  statistics: PrismaStatistics;
}

export interface PrismaBreakdown {
  label: string;
  count: number;
}

export interface PrismaSideBox {
  stage: string;
  total: number;
  breakdown?: PrismaBreakdown[];
  reasons?: PrismaBreakdown[];
}

export interface PrismaNode {
  stage: string;
  total: number;
  breakdown?: PrismaBreakdown[];
  reasons?: PrismaBreakdown[];
  sideBox?: PrismaSideBox;
  notes?: string[];
}

export interface PrismaFormattedReport {
  id: string;
  reviewProcessId: string;
  projectId: string;
  version: string;
  generatedAt: string;
  notes?: string | null;
  generatedBy?: string | null;
  statistics: PrismaStatistics;
  nodes: PrismaNode[];
  included: PrismaNode;
  createdAt: string;
  modifiedAt: string;
}

export type PrismaSourceGroup = 'DATABASES_AND_REGISTERS' | 'OTHER_METHODS' | 'UNCLASSIFIED';

export interface PrismaWritingPaper {
  id: string;
  title: string;
  authors: Array<string | { name: string; affiliation?: string }>;
  year: number | null;
  journal: string | null;
  doi: string | null;
  source: string;
  importBatchId: string | null;
  sourceGroup: PrismaSourceGroup;
  status: string;
  isDuplicate: boolean;
  screeningStage: string | null;
  exclusionReason: string | null;
}

/** Structured evidence package for the PRISMA 2020 flow and the next writing step. */
export interface PrismaWritingExport {
  schemaVersion: 'slr-prisma-writing-v1';
  reviewType: 'NEW_REVIEW';
  generatedAt: string;
  project: { id: string; title: string; description: string | null; domain: string | null };
  flow: {
    recordsIdentified: { databasesAndRegisters: number; otherMethods: number; unclassified: number };
    recordsRemovedBeforeScreening: { duplicates: number; automation: null; otherReasons: number };
    recordsScreened: number;
    recordsExcluded: number;
    reportsSoughtForRetrieval: number;
    reportsNotRetrieved: number;
    reportsAssessedForEligibility: number;
    reportsExcluded: Array<{ reason: string; count: number }>;
    studiesIncluded: number;
    reportsOfIncludedStudies: null;
  };
  includedStudies: PrismaWritingPaper[];
  excludedReports: PrismaWritingPaper[];
  limitations: string[];
}

