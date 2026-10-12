export interface SelectionCriteriaGroupInput {
  description?: string;
  inclusionCriteria?: string[];
  exclusionCriteria?: string[];
}

export interface SelectionCriteriaSaveInput {
  studySelectionProcessId: string;
  rawJson?: string;
  criteriaGroups: SelectionCriteriaGroupInput[];
}

export interface InclusionCriterionDto {
  inclusionId: string;
  criteriaId: string;
  rule: string;
}

export interface ExclusionCriterionDto {
  exclusionId: string;
  criteriaId: string;
  rule: string;
}

export interface SelectionCriteriaGroup {
  criteriaId: string;
  studySelectionProcessId: string;
  description: string | null;
  inclusionCriteria: InclusionCriterionDto[];
  exclusionCriteria: ExclusionCriterionDto[];
  updatedAt: string;
}

export interface SelectionCriteriaSuggestion {
  description: string;
  inclusionCriteria: Array<{ text: string; sources: [] }>;
  exclusionCriteria: Array<{ text: string; sources: [] }>;
}
