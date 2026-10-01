export type ExtractionFieldType = 'TEXT' | 'NUMBER' | 'SINGLE_CHOICE' | 'MULTI_CHOICE' | 'BOOLEAN';

export interface ExtractionField {
  id: string;
  name: string;
  type: ExtractionFieldType;
  description?: string;
  options?: string[];
  required?: boolean;
}

export interface ExtractionTemplate {
  id: string;
  projectId: string;
  name: string;
  fields?: ExtractionField[];
  description?: string;
  dataExtractionProcessId?: string;
  sections?: any[];
  createdAt: string;
}

export interface ExtractionRecord {
  id: string;
  projectId: string;
  paperId: string;
  reviewerId: string;
  templateId?: string;
  values: Record<string, any>;
  status: 'DRAFT' | 'SUBMITTED' | 'AWAITING_CONSENSUS' | 'RESOLVED' | 'REOPENED';
  fieldConflicts?: Record<string, { reviewerValues: Record<string, any> }>;
  comments?: Array<{ authorId: string; text: string; fieldId?: string; createdAt: string }>;
  submittedAt?: string;
  resolvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExtractionConsensus {
  id: 'current';
  projectId: string;
  paperId: string;
  status: 'AWAITING_CONSENSUS' | 'RESOLVED' | 'REOPENED';
  values: Record<string, any>;
  fieldConflicts: Record<string, { reviewerValues: Record<string, any> }>;
  resolvedBy?: string;
  resolutionComment?: string;
  resolvedAt?: string;
  updatedAt: string;
}
