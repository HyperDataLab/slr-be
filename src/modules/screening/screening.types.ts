export type ScreeningStage = 'TITLE_ABSTRACT' | 'FULL_TEXT';
export type ScreeningDecisionValue = 'INCLUDE' | 'EXCLUDE' | 'UNCERTAIN';

export interface ScreeningDecision {
  id: string;
  projectId: string;
  paperId: string;
  reviewerId: string;
  stage: ScreeningStage;
  decision: ScreeningDecisionValue;
  exclusionReasonId?: string;
  comment?: string;
  createdAt: string;
  updatedAt: string;
}
