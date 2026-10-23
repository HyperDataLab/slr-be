export interface QualityCriterion {
  id: string;
  question: string;
  description?: string;
  weight: number;
}

export interface QualityChecklist {
  id: string;
  name: string;
  criteria: QualityCriterion[];
}

/** One QA strategy per project (`projects/{id}/qualityTemplates/{strategyId}`). */
export interface QualityStrategy {
  id: string;
  projectId: string;
  description: string;
  checklists: QualityChecklist[];
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

/** Contract consumed by the frontend (`QualityAssessmentStrategy` and children). */
export interface QualityCriterionDto {
  criterionId: string;
  checklistId: string;
  question: string;
  description: string | null;
  weight: number;
}

export interface QualityChecklistDto {
  checklistId: string;
  qaStrategyId: string;
  name: string;
  criteria: QualityCriterionDto[];
}

export interface QualityStrategyDto {
  qaStrategyId: string;
  qualityAssessmentProcessId: string;
  description: string;
  checklists: QualityChecklistDto[];
}

/** Source-bound evidence attached to one quality criterion answer. */
export interface QualityEvidence {
  criterionId: string;
  quote: string;
  sourceAssetId: string;
  sourceRevision: string;
  sourceHash: string;
  startOffset?: number;
  endOffset?: number;
  quoteHash: string;
  pdfPage?: number;
  section?: string;
}

export interface QualityScore {
  score: number;
  comment?: string;
  pdfHighlightCoordinates?: string;
  evidence?: QualityEvidence[];
}

/** One reviewer's scores for one paper (`papers/{paperId}/qualityAssessments/{reviewerId}`). */
export interface QualityAssessment {
  id: string;
  projectId: string;
  paperId: string;
  reviewerId: string;
  reviewerName?: string;
  scores: Record<string, QualityScore>;
  totalScore: number;
  maxScore: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

/** One reviewer assigned to one paper (`projects/{id}/qualityAssignments/{paperId}__{userId}`). */
export interface QualityAssignment {
  id: string;
  projectId: string;
  paperId: string;
  userId: string;
  assignedBy: string;
  assignedAt: string;
}
