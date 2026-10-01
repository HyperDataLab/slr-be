export interface QualityCriterion {
  id: string;
  question: string;
  description?: string;
  maxScore?: number;
  weight?: number;
}

export interface QualityTemplate {
  id: string;
  projectId: string;
  name: string;
  criteria: QualityCriterion[];
  checklists?: Array<{ checklistId: string; name: string; criteria: QualityCriterion[] }>;
  createdAt: string;
}

export interface QualityAssessment {
  id: string;
  projectId: string;
  paperId: string;
  reviewerId: string;
  templateId?: string;
  scores: Record<string, { score: number; comment?: string }>;
  totalScore: number;
  status: 'SUBMITTED' | 'REOPENED';
  createdAt: string;
  updatedAt: string;
}

export type QualityConsensusStatus = 'PENDING' | 'AWAITING_CONSENSUS' | 'RESOLVED';

export interface QualityConsensus {
  id: 'current';
  projectId: string;
  paperId: string;
  status: QualityConsensusStatus;
  scores?: Record<string, { score: number; comment?: string }>;
  totalScore?: number;
  resolvedBy?: string;
  resolutionComment?: string;
  resolvedAt?: string;
  updatedAt: string;
}
