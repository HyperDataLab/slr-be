export interface StudySelectionChecklistItem {
  id: string;
  sectionId: string;
  text: string;
  order: number;
}

export interface StudySelectionChecklistSection {
  id: string;
  templateId: string;
  title: string;
  description: string;
  order: number;
  items: StudySelectionChecklistItem[];
}

export interface StudySelectionChecklistTemplate {
  id: string;
  projectId: string;
  name: string;
  description: string;
  version: number;
  isActive: boolean;
  sections: StudySelectionChecklistSection[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateStudySelectionChecklistTemplateData {
  name: string;
  description: string;
  sections: Array<{
    title: string;
    description: string;
    order: number;
    items: Array<{
      text: string;
      order: number;
    }>;
  }>;
}
