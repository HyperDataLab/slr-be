import { db } from '../../config/firebase.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { hydratePaper } from '../papers/paper-assets.js';
import {
  extractionTemplateVersionRef,
  isExtractionDocumentData,
  readExtractionAssignment,
  readExtractionTemplate,
} from './extraction.persistence.js';
import type { ExtractionAssignment, ExtractionField, ExtractionSection, ExtractionTemplate } from './extraction.types.js';
import { papersForProject } from '../papers/paper-collection.js';
export type ExtractionData = Record<string, unknown>;

export interface ExtractionFieldContext {
  field: ExtractionField;
  section: ExtractionSection;
}

export function extractionData(value: unknown): ExtractionData {
  return isExtractionDocumentData(value) ? value : {};
}

export function indexExtractionFields(template: ExtractionTemplate): Map<string, ExtractionFieldContext> {
  const fields = new Map<string, ExtractionFieldContext>();
  const addField = (field: ExtractionField, section: ExtractionSection): void => {
    if (field.fieldId) fields.set(field.fieldId, { field, section });
    field.subFields.forEach((subField) => addField(subField, section));
  };
  template.sections.forEach((section) => section.fields.forEach((field) => addField(field, section)));
  return fields;
}

function hasObjectValue(value: Record<string, unknown>): boolean {
  return value.isNotReported === true
    || (typeof value.stringValue === 'string' && value.stringValue.trim().length > 0)
    || (typeof value.numericValue === 'number' && Number.isFinite(value.numericValue))
    || typeof value.booleanValue === 'boolean'
    || (typeof value.optionId === 'string' && value.optionId.length > 0)
    || (Array.isArray(value.optionIds) && value.optionIds.length > 0)
    || (Array.isArray(value.values) && value.values.length > 0);
}

function isTypedValue(field: ExtractionField, value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (isExtractionDocumentData(value) && value.isNotReported === true) return true;

  if (field.fieldType === 0) {
    if (isExtractionDocumentData(value) && 'stringValue' in value) {
      return typeof value.stringValue === 'string' && value.stringValue.trim().length > 0;
    }
    return typeof value === 'string' && value.trim().length > 0;
  }
  if (field.fieldType === 1 || field.fieldType === 2) {
    const numericValue = isExtractionDocumentData(value) && 'numericValue' in value ? value.numericValue : value;
    return typeof numericValue === 'number' && Number.isFinite(numericValue)
      && (field.fieldType !== 1 || Number.isInteger(numericValue));
  }
  if (field.fieldType === 3) {
    const booleanValue = isExtractionDocumentData(value) && 'booleanValue' in value ? value.booleanValue : value;
    return typeof booleanValue === 'boolean';
  }

  const allowedOptionIds = new Set(field.options.map((option) => option.optionId).filter((id): id is string => Boolean(id)));
  if (field.fieldType === 4) {
    const optionId = isExtractionDocumentData(value) && 'optionId' in value ? value.optionId : value;
    return typeof optionId === 'string' && allowedOptionIds.has(optionId);
  }
  if (field.fieldType === 5) {
    if (Array.isArray(value)) {
      return value.length > 0 && value.every((optionId) => typeof optionId === 'string' && allowedOptionIds.has(optionId));
    }
    if (isExtractionDocumentData(value) && Array.isArray(value.optionIds)) {
      return value.optionIds.length > 0 && value.optionIds.every((optionId) => typeof optionId === 'string' && allowedOptionIds.has(optionId));
    }
    return isExtractionDocumentData(value)
      && typeof value.optionId === 'string'
      && allowedOptionIds.has(value.optionId);
  }
  return false;
}

function validateValueShape(field: ExtractionField, value: unknown): void {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    if (field.fieldType === 5) {
      if (!isTypedValue(field, value)) throw new BadRequestError(`Invalid multi-select value for field ${field.fieldId}`, 'INVALID_FIELD_VALUE');
      return;
    }
    for (const cell of value) {
      if (!isExtractionDocumentData(cell)) {
        throw new BadRequestError(`Invalid matrix value for field ${field.fieldId}`, 'INVALID_FIELD_VALUE');
      }
      const typedCell = cell.value ?? cell.answer ?? cell;
      if (hasObjectValue(cell) && !isTypedValue(field, typedCell)) {
        throw new BadRequestError(`Invalid matrix cell for field ${field.fieldId}`, 'INVALID_FIELD_VALUE');
      }
    }
    return;
  }
  if (!isExtractionDocumentData(value)) {
    if (typeof value === 'string' && value.trim().length === 0) return;
    if (!isTypedValue(field, value)) throw new BadRequestError(`Invalid value for field ${field.fieldId}`, 'INVALID_FIELD_VALUE');
    return;
  }
  if (value.isNotReported === true) return;
  const hasTypedKeys = ['stringValue', 'numericValue', 'booleanValue', 'optionId', 'optionIds', 'values']
    .some((key) => Object.prototype.hasOwnProperty.call(value, key));
  if (hasTypedKeys && hasObjectValue(value) && !isTypedValue(field, value)) {
    throw new BadRequestError(`Invalid value for field ${field.fieldId}`, 'INVALID_FIELD_VALUE');
  }
  if (field.fieldType === 5 && Array.isArray(value.optionIds) && value.optionIds.length === 0) return;
}

function matrixValue(value: unknown, columnId: string, columnIndex: number): unknown {
  if (isExtractionDocumentData(value)) {
    if (Object.prototype.hasOwnProperty.call(value, columnId)) return value[columnId];
    const cells = value.cells;
    if (Array.isArray(cells)) return cells.find((cell) => isExtractionDocumentData(cell)
      && (cell.matrixColumnId === columnId || cell.columnId === columnId || cell.matrixColumnIndex === columnIndex));
  }
  if (Array.isArray(value)) {
    return value.find((cell) => isExtractionDocumentData(cell)
      && (cell.matrixColumnId === columnId || cell.columnId === columnId || cell.matrixColumnIndex === columnIndex));
  }
  return undefined;
}

export function validateExtractionValues(
  template: ExtractionTemplate,
  values: Record<string, unknown>,
  requireComplete: boolean,
): void {
  const fields = indexExtractionFields(template);
  for (const fieldId of Object.keys(values)) {
    if (!fields.has(fieldId)) {
      throw new BadRequestError(`Field ${fieldId} is not part of the assigned template`, 'FIELD_NOT_IN_TEMPLATE');
    }
  }

  for (const [fieldId, { field, section }] of fields) {
    const value = values[fieldId];
    validateValueShape(field, value);
    if (!requireComplete || !field.isRequired) continue;

    if (isExtractionDocumentData(value) && value.isNotReported === true) continue;
    if (section.sectionType === 1 && section.matrixColumns?.length) {
      const missingColumn = section.matrixColumns.find((column, index) => {
        const cell = column.columnId ? matrixValue(value, column.columnId, index) : undefined;
        return !isTypedValue(field, isExtractionDocumentData(cell) && 'value' in cell ? cell.value : cell);
      });
      if (!missingColumn) continue;
      throw new BadRequestError(`Required matrix field ${fieldId} is incomplete`, 'REQUIRED_FIELD_MISSING');
    }
    if (!isTypedValue(field, value)) {
      throw new BadRequestError(`Required field ${fieldId} is blank`, 'REQUIRED_FIELD_MISSING');
    }
  }
}

export function extractionValuesEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}


export interface LoadedExtractionPaperContext {
  paper: ExtractionData;
  assignment: ExtractionAssignment;
  template: ExtractionTemplate;
}

export async function loadExtractionPaperContext(
  projectId: string,
  paperId: string,
): Promise<LoadedExtractionPaperContext> {
  const projectRef = db.collection('projects').doc(projectId);
  const paperSnapshot = await papersForProject(projectRef).doc(paperId).get();
  if (!paperSnapshot.exists) throw new NotFoundError('Extraction paper not found');
  const paper = extractionData(await hydratePaper(paperSnapshot.data() ?? {}));
  if (paper.status !== 'INCLUDED') throw new NotFoundError('Extraction paper not found');

  const assignmentSnapshot = await projectRef.collection('extractionAssignments').doc(paperId).get();
  const assignment = assignmentSnapshot.exists
    ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data())
    : null;
  if (!assignment) throw new NotFoundError('Extraction assignment not found');

  const templateSnapshot = await extractionTemplateVersionRef(
    projectRef.collection('extractionTemplates').doc(assignment.templateId),
    assignment.templateVersion,
  ).get();
  if (!templateSnapshot.exists) {
    throw new ConflictError('Assigned template snapshot is unavailable', 'TEMPLATE_SNAPSHOT_NOT_FOUND');
  }
  return {
    paper,
    assignment,
    template: readExtractionTemplate(projectId, assignment.templateId, templateSnapshot.data()),
  };
}
