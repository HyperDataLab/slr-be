import type { DocumentReference } from 'firebase-admin/firestore';
import { NotFoundError } from '../../shared/errors/app-error.js';
import type {
  ExtractionAssignment,
  ExtractionCitation,
  ExtractionField,
  ExtractionSection,
  ExtractionTemplate,
  ExtractionTemplateInput,
} from './extraction.types.js';

export type ExtractionDocumentData = Record<string, unknown>;

export function isExtractionDocumentData(value: unknown): value is ExtractionDocumentData {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeField(
  field: ExtractionField,
  templateId: string,
  sectionId: string,
  fallbackId: string,
  parentFieldId?: string,
): ExtractionField {
  const fieldId = field.fieldId?.trim() || fallbackId;
  return {
    ...field,
    fieldId,
    templateId,
    sectionId,
    parentFieldId: field.parentFieldId ?? parentFieldId ?? null,
    options: (field.options || []).map((option, index) => ({
      ...option,
      optionId: option.optionId?.trim() || `opt_${fieldId}_${index + 1}`,
      fieldId,
    })),
    subFields: (field.subFields || []).map((subField, index) => (
      normalizeField(subField, templateId, sectionId, `fld_${fieldId}_${index + 1}`, fieldId)
    )),
  };
}

function normalizeSections(templateId: string, input: ExtractionTemplateInput): ExtractionSection[] {
  let sourceSections = input.sections || [];
  if (!sourceSections.length) {
    const groupedFields = new Map<string, ExtractionField[]>();
    for (const field of input.fields || []) {
      const sectionId = field.sectionId?.trim() || 'identification';
      const fields = groupedFields.get(sectionId) || [];
      fields.push(field);
      groupedFields.set(sectionId, fields);
    }
    sourceSections = Array.from(groupedFields, ([sectionId, fields], index) => ({
      sectionId,
      name: sectionId,
      orderIndex: index + 1,
      sectionType: 0,
      fields,
    }));
  }

  return sourceSections.map((section, index) => {
    const sectionId = section.sectionId?.trim() || `sec_${index + 1}`;
    return {
      ...section,
      sectionId,
      templateId,
      orderIndex: section.orderIndex || index + 1,
      fields: (section.fields || []).map((field, fieldIndex) => (
        normalizeField(field, templateId, sectionId, `fld_${sectionId}_${fieldIndex + 1}`)
      )),
      matrixColumns: section.matrixColumns?.map((column, columnIndex) => ({
        ...column,
        columnId: column.columnId?.trim() || `col_${sectionId}_${columnIndex + 1}`,
      })),
    };
  });
}

export function normalizeExtractionTemplate(
  projectId: string,
  templateId: string,
  input: ExtractionTemplateInput,
  version: number,
  now: string,
  createdAt = now,
  dataExtractionProcessId = `de_${projectId}`,
): ExtractionTemplate {
  const sections = normalizeSections(templateId, input);
  return {
    templateId,
    projectId,
    dataExtractionProcessId,
    name: input.name.trim(),
    description: input.description ?? null,
    sections,
    fields: sections.flatMap((section) => section.fields),
    version,
    createdAt,
    updatedAt: now,
  };
}

function mergeValue(existing: unknown, incoming: unknown): unknown {
  if (!isExtractionDocumentData(existing) || !isExtractionDocumentData(incoming)) {
    return incoming;
  }

  const merged: ExtractionDocumentData = { ...existing };
  for (const [key, value] of Object.entries(incoming)) {
    merged[key] = key in existing ? mergeValue(existing[key], value) : value;
  }
  return merged;
}

export function mergeExtractionValues(
  existing: unknown,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  if (!isExtractionDocumentData(existing)) {
    return incoming;
  }

  const merged: ExtractionDocumentData = { ...existing };
  for (const [fieldId, value] of Object.entries(incoming)) {
    merged[fieldId] = fieldId in existing ? mergeValue(existing[fieldId], value) : value;
  }
  return merged;
}

export function buildExtractionCitation(paper: ExtractionDocumentData): ExtractionCitation {
  const rawAuthors = paper.authors;
  const authors: ExtractionCitation['authors'] = [];
  if (Array.isArray(rawAuthors)) {
    for (const author of rawAuthors as unknown[]) {
      if (typeof author === 'string') {
        authors.push(author);
      } else if (isExtractionDocumentData(author) && typeof author.name === 'string') {
        authors.push({
          name: author.name,
          ...(typeof author.affiliation === 'string' ? { affiliation: author.affiliation } : {}),
        });
      }
    }
  } else if (typeof rawAuthors === 'string') {
    authors.push(...rawAuthors.split(',').map((name) => name.trim()).filter(Boolean));
  }

  return {
    title: typeof paper.title === 'string' ? paper.title : 'Untitled Paper',
    authors,
    ...(typeof paper.doi === 'string' ? { doi: paper.doi } : {}),
    ...(typeof paper.year === 'number' ? { year: paper.year } : {}),
    ...(typeof paper.journal === 'string' ? { journal: paper.journal } : {}),
    ...(typeof paper.abstract === 'string' ? { abstract: paper.abstract } : {}),
  };
}

export function readExtractionAssignment(
  projectId: string,
  paperId: string,
  value: unknown,
): ExtractionAssignment | null {
  if (!isExtractionDocumentData(value) || !Array.isArray(value.reviewerIds) || value.reviewerIds.length !== 2) {
    return null;
  }
  const [first, second] = value.reviewerIds;
  if (typeof first !== 'string' || typeof second !== 'string' || first === second) {
    return null;
  }
  if (typeof value.templateId !== 'string' || !value.templateId) {
    return null;
  }

  const now = new Date().toISOString();
  return {
    projectId,
    paperId,
    reviewerIds: [first, second],
    templateId: value.templateId,
    templateVersion: typeof value.templateVersion === 'number' ? value.templateVersion : 1,
    version: typeof value.version === 'number' ? value.version : 1,
    assignedBy: typeof value.assignedBy === 'string' ? value.assignedBy : 'legacy',
    assignedAt: typeof value.assignedAt === 'string' ? value.assignedAt : now,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : now,
  };
}

export function readExtractionTemplate(
  projectId: string,
  templateId: string,
  value: unknown,
): ExtractionTemplate {
  if (!isExtractionDocumentData(value) || typeof value.name !== 'string') {
    throw new NotFoundError('Extraction template data is invalid');
  }

  const now = new Date().toISOString();
  const version = typeof value.version === 'number' && value.version > 0 ? value.version : 1;
  const input: ExtractionTemplateInput = {
    name: value.name,
    description: typeof value.description === 'string' ? value.description : null,
    sections: Array.isArray(value.sections) ? value.sections as ExtractionSection[] : undefined,
    fields: Array.isArray(value.fields) ? value.fields as ExtractionField[] : undefined,
  };
  return normalizeExtractionTemplate(
    projectId,
    templateId,
    input,
    version,
    typeof value.updatedAt === 'string' ? value.updatedAt : now,
    typeof value.createdAt === 'string' ? value.createdAt : now,
    typeof value.dataExtractionProcessId === 'string' ? value.dataExtractionProcessId : `de_${projectId}`,
  );
}

export function extractionTemplateVersionRef(
  templateRef: DocumentReference,
  version: number,
): DocumentReference {
  return templateRef.collection('versions').doc(String(version));
}

