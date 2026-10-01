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

