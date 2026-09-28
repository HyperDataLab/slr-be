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
  createdAt: string;
  updatedAt: string;
}
