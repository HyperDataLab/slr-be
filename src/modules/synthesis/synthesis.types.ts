export type SynthesisStatusText = 'NotStarted' | 'InProgress' | 'Completed';

export const FINDING_STATUSES = ['Draft', 'Finalized'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const SYNTHESIS_TYPES = [
  'DescriptiveStatistics',
  'NarrativeThematic',
  'CrossTabulation',
  'QuantitativeMetaAnalysis',
] as const;
export type SynthesisType = (typeof SYNTHESIS_TYPES)[number];

export interface SynthesisProcess {
  id: string;
  reviewProcessId: string;
  status: SynthesisStatusText;
  startedAt: string | null;
  completedAt: string | null;
}

/** One value of the consensus extraction of an included paper, as Synthesis cites it. */
export interface SourceDataValue {
  extractedDataValueId: string;
  paperId: string;
  paperTitle: string;
  stringValue: string | null;
  numericValue: number | null;
  booleanValue: boolean | null;
  optionId: string | null;
  displayValue: string;
  qaScore: number | null;
  isHighQuality: boolean;
}

export interface SourceDataGroup {
  fieldId: string;
  fieldName: string;
  values: SourceDataValue[];
}

export interface ThemeEvidence extends SourceDataValue {
  id: string;
  themeId: string;
  fieldName: string;
  notes: string | null;
  createdById: string;
  createdAt: string;
  modifiedAt: string;
}

export interface SynthesisTheme {
  id: string;
  name: string;
  description: string | null;
  colorCode: string | null;
  researchQuestionId: string | null;
  createdById: string;
  createdAt: string;
  modifiedAt: string;
  evidences: ThemeEvidence[];
}

export interface ResearchQuestionFinding {
  id: string;
  researchQuestionId: string;
  questionText: string;
  answerText: string;
  status: FindingStatus;
  authorId: string;
  createdAt: string;
  modifiedAt: string;
}

export interface SynthesisStrategy {
  synthesisStrategyId: string;
  synthesisProcessId: string;
  synthesisType: SynthesisType;
  description: string;
  targetResearchQuestionIds: string[];
  dataGroupingPlan: string | null;
  sensitivityAnalysisPlan: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SynthesisWorkspace {
  process: SynthesisProcess;
  totalExtractedPapers: number;
  themes: SynthesisTheme[];
  findings: ResearchQuestionFinding[];
}
