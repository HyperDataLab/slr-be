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
  fields: ExtractionField[];
  createdAt: string;
}

export interface ExtractionRecord {
  id: string;
  projectId: string;
  paperId: string;
  reviewerId: string;
  templateId?: string;
  values: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}
