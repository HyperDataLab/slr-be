import type { ExtractionField, ExtractionSection, ExtractionTemplate } from './extraction.types.js';

function standardField(
  templateId: string,
  sectionId: string,
  fieldId: string,
  name: string,
  instruction: string,
  fieldType: ExtractionField['fieldType'],
  isRequired: boolean,
  orderIndex: number,
): ExtractionField {
  return {
    fieldId,
    templateId,
    sectionId,
    name,
    instruction,
    fieldType,
    isRequired,
    orderIndex,
    options: [],
    subFields: [],
  };
}

export function buildStandardExtractionTemplate(
  projectId: string,
  now = new Date().toISOString(),
): ExtractionTemplate {
  const templateId = `tpl_${projectId}`;
  const identificationSectionId = `sec_identification_${projectId}`;
  const findingsSectionId = `sec_findings_${projectId}`;
  const sections: ExtractionSection[] = [
    {
      sectionId: identificationSectionId,
      templateId,
      name: 'Thông tin nghiên cứu',
      orderIndex: 1,
      sectionType: 0,
      fields: [
        standardField(templateId, identificationSectionId, `fld_title_${projectId}`, 'Tiêu đề nghiên cứu', 'Tiêu đề đầy đủ của bài báo', 0, true, 1),
        standardField(templateId, identificationSectionId, `fld_authors_${projectId}`, 'Tác giả', 'Tác giả của nghiên cứu', 0, false, 2),
        standardField(templateId, identificationSectionId, `fld_year_${projectId}`, 'Năm xuất bản', 'Năm bài báo được xuất bản', 1, true, 3),
      ],
    },
    {
      sectionId: findingsSectionId,
      templateId,
      name: 'Kết quả chính',
      orderIndex: 2,
      sectionType: 0,
      fields: [
        standardField(templateId, findingsSectionId, `fld_summary_${projectId}`, 'Phát hiện chính', 'Tóm tắt kết quả và phát hiện chính', 0, true, 1),
        standardField(templateId, findingsSectionId, `fld_conclusions_${projectId}`, 'Kết luận', 'Kết luận được nêu trong nghiên cứu', 0, false, 2),
      ],
    },
  ];

  return {
    templateId,
    projectId,
    dataExtractionProcessId: `de_${projectId}`,
    name: 'Standard Extraction Form',
    description: 'Biểu mẫu trích xuất dữ liệu chuẩn cho tổng quan tài liệu có hệ thống.',
    sections,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
}
