export type ExtractionFieldType = 0 | 1 | 2 | 3 | 4 | 5;
export type ExtractionSectionType = 0 | 1;

export interface ExtractionFieldOption {
  optionId?: string | null;
  fieldId?: string | null;
  value: string;
  displayOrder: number;
}

export interface ExtractionMatrixColumn {
  columnId?: string | null;
  name: string;
  orderIndex: number;
}

export interface ExtractionField {
  fieldId?: string | null;
  templateId?: string | null;
  sectionId?: string | null;
  parentFieldId?: string | null;
  name: string;
  instruction?: string | null;
  fieldType: ExtractionFieldType;
  isRequired: boolean;
  orderIndex: number;
  options: ExtractionFieldOption[];
  subFields: ExtractionField[];
}

export interface ExtractionSection {
  sectionId?: string | null;
  templateId?: string | null;
  name: string;
  orderIndex: number;
  sectionType: ExtractionSectionType;
  isPicoc?: boolean;
  linkedResearchQuestionId?: string | null;
  fields: ExtractionField[];
  matrixColumns?: ExtractionMatrixColumn[];
}

export interface ExtractionTemplateInput {
  name: string;
  description?: string | null;
  sections?: ExtractionSection[];
  fields?: ExtractionField[];
}

export interface ExtractionTemplate extends ExtractionTemplateInput {
  templateId: string;
  projectId: string;
  dataExtractionProcessId?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  sections: ExtractionSection[];
}

export interface ExtractionAssignment {
  projectId: string;
  paperId: string;
  reviewerIds: [string, string];
  templateId: string;
  templateVersion: number;
  version: number;
  assignedBy: string;
  assignedAt: string;
  updatedAt: string;
}

export interface ExtractionCitation {
  title: string;
  authors: Array<string | { name: string; affiliation?: string }>;
  doi?: string;
  year?: number;
  journal?: string;
  abstract?: string;
}

export interface ExtractionRecord {
  id: string;
  projectId: string;
  paperId: string;
  reviewerId: string;
  templateId?: string;
  templateVersion?: number;
  citation?: ExtractionCitation;
  values: Record<string, unknown>;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export type ExtractionReviewerStatus = 'DRAFT' | 'SUBMITTED' | 'REOPENED';
export type ExtractionConsensusStatus = 'DRAFT' | 'COMPLETED' | 'REOPENED';
export type ExtractionFindingStatus = 'PENDING' | 'RESOLVED' | 'DISMISSED';
export type ExtractionConsensusComparisonStatus = 'AGREE' | 'SEMANTIC_AGREE' | 'CONFLICT' | 'MISSING';

export interface ExtractionConsensusFieldAnalysis {
  fieldId: string;
  fieldName?: string;
  sectionName?: string;
  isRequired?: boolean;
  status: ExtractionConsensusComparisonStatus;
  reviewer1Value?: unknown;
  reviewer2Value?: unknown;
  reviewer1Evidence?: ExtractionEvidence[];
  reviewer2Evidence?: ExtractionEvidence[];
  recommendedValue?: unknown;
  reason: string;
  checks: string[];
}

export interface ExtractionConsensusAnalysis {
  schemaVersion: 'leader-consensus-v1';
  status: 'READY' | 'CONFLICT';
  fields: ExtractionConsensusFieldAnalysis[];
  summary: string;
  generatedAt: string;
  sourceRevision: string;
  sourceHash: string;
}

export interface ExtractionFinding {
  findingId: string;
  fieldId: string;
  kind: 'VALUE_DISAGREEMENT' | 'MISSING_REQUIRED' | 'AI_SUGGESTION';
  status: ExtractionFindingStatus;
  reviewer1Value?: unknown;
  reviewer2Value?: unknown;
  proposedValue?: unknown;
  resolution?: unknown;
  reason?: string;
}

export interface ExtractionReviewerWorkflowRecord {
  id: string;
  projectId: string;
  paperId: string;
  reviewerId: string;
  templateId: string;
  templateVersion: number;
  citation: ExtractionCitation;
  draftValues: Record<string, unknown>;
  evidence?: ExtractionEvidence[];
  values?: Record<string, unknown>;
  status: ExtractionReviewerStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
}

export interface ExtractionEvidence {
  fieldId: string;
  sourceAssetId: string;
  sourceRevision: string;
  sourceHash: string;
  startOffset: number;
  endOffset: number;
  quote: string;
  quoteHash: string;
  section?: string;
  paragraph?: number;
  pdfPage?: number;
}

export interface ExtractionConsensusRecord {
  id: 'consensus';
  projectId: string;
  paperId: string;
  templateId: string;
  templateVersion: number;
  reviewerIds: [string, string];
  citation: ExtractionCitation;
  values: Record<string, unknown>;
  findings: ExtractionFinding[];
  sourceAssetId?: string;
  sourceRevision?: string;
  sourceHash?: string;
  status: ExtractionConsensusStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  agentAnalysis?: ExtractionConsensusAnalysis;
  finalizedByAgentId?: string;
  finalizedByTaskId?: string;
}

export interface ExtractionComment {
  id: string;
  projectId: string;
  paperId: string;
  fieldId: string;
  reviewerId: string;
  userId: string;
  text: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExtractionAuditEntry {
  id: string;
  projectId: string;
  paperId: string;
  actorId: string;
  action: string;
  fieldIds: string[];
  version: number;
  createdAt: string;
}

export interface ExtractionExportItem {
  paperId: string;
  citation: ExtractionCitation;
  templateId: string;
  templateVersion: number;
  templateSnapshot: ExtractionTemplate;
  values: Record<string, unknown>;
}

export interface ExtractionExportProjection {
  schema: 'slr-extraction-json-v1';
  projectId: string;
  items: ExtractionExportItem[];
}
