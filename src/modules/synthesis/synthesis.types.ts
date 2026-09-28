export interface SynthesisEvidence {
  id: string;
  paperId: string;
  excerpt: string;
  findingSummary: string;
  createdAt: string;
}

export interface SynthesisTheme {
  id: string;
  projectId: string;
  researchQuestionId?: string;
  title: string;
  description?: string;
  evidence: SynthesisEvidence[];
  createdAt: string;
  updatedAt: string;
}
