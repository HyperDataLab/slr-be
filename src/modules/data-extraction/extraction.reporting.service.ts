import { createHash } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { cacheService } from '../../shared/cache/cache.service.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { hydratePaper } from '../papers/paper-assets.js';
import {
  buildExtractionCitation,
  extractionTemplateVersionRef,
  isExtractionDocumentData,
  readExtractionAssignment,
  readExtractionTemplate,
} from './extraction.persistence.js';
import { extractionData, indexExtractionFields } from './extraction.workflow.shared.js';
import type {
  ExtractionAssignment,
  ExtractionExportItem,
  ExtractionExportProjection,
  ExtractionField,
  ExtractionTemplate,
} from './extraction.types.js';

import { papersForProject } from '../papers/paper-collection.js';
const EXTRACTION_SUMMARY_CACHE_TTL_MS = 3_000;

function extractionSummaryCacheKey(kind: string, dimensions: unknown[]): string {
  const digest = createHash('sha256').update(JSON.stringify(dimensions)).digest('hex');
  return `extraction-summary:${kind}:${digest}`;
}

interface PaperStatusRow {
  paperId: string;
  title: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'AWAITING_CONSENSUS' | 'COMPLETED';
  assignment: ExtractionAssignment | null;
  reviewerStatuses: Array<{ reviewerId: string; status: string; updatedAt: string | null }>;
  ownStatus?: string;
  paper: Record<string, unknown>;
  consensus: Record<string, unknown>;
  lastUpdatedAt: string | null;
}
interface GridColumn {
  fieldId: string;
  sourceFieldId: string;
  headerName: string;
  sectionName: string;
  displayFieldName: string;
  fieldType: string;
  matrixColumnId: string | null;
  options: Array<{ optionId: string; value: string }>;
}



function getRecordStatus(value: unknown): string {
  return isExtractionDocumentData(value) && typeof value.status === 'string' ? value.status : 'NOT_STARTED';
}

function getUpdatedAt(value: unknown): string | null {
  return isExtractionDocumentData(value) && typeof value.updatedAt === 'string' ? value.updatedAt : null;
}

export function latestExtractionTimestamp(...values: Array<string | null | undefined>): string | null {
  return values
    .filter((value): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value)))
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? null;
}

function displayValue(value: unknown, field?: ExtractionField): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((item) => displayValue(item, field)).filter(Boolean).join('; ');
  if (!isExtractionDocumentData(value)) return '';
  if (value.isNotReported === true) return 'Not reported';
  if (typeof value.stringValue === 'string') return value.stringValue;
  if (typeof value.numericValue === 'number') return String(value.numericValue);
  if (typeof value.booleanValue === 'boolean') return String(value.booleanValue);
  if (typeof value.optionId === 'string') {
    return field?.options.find((option) => option.optionId === value.optionId)?.value ?? value.optionId;
  }
  if (Array.isArray(value.optionIds)) {
    return value.optionIds.map((optionId) => typeof optionId === 'string'
      ? field?.options.find((option) => option.optionId === optionId)?.value ?? optionId
      : '').filter(Boolean).join('; ');
  }
  const keys = Object.keys(value).sort();
  return keys.map((key) => displayValue(value[key], field)).filter(Boolean).join('; ');
}

function flattenFields(template: ExtractionTemplate): Array<{ key: string; label: string; field: ExtractionField }> {
  const result: Array<{ key: string; label: string; field: ExtractionField }> = [];
  const visit = (field: ExtractionField, sectionName: string): void => {
    if (field.fieldId) result.push({ key: `${template.templateId}:${field.fieldId}`, label: `${sectionName} — ${field.name}`, field });
    field.subFields.forEach((subField) => visit(subField, sectionName));
  };
  for (const section of template.sections) {
    section.fields.forEach((field) => visit(field, section.name));
  }
  return result;
}
function gridColumns(template: ExtractionTemplate): GridColumn[] {
  const columns: GridColumn[] = [];
  const visit = (field: ExtractionField, sectionName: string, matrixColumnIds: Array<{ columnId?: string | null; name: string }>): void => {
    if (field.fieldId) {
      const options = field.options.flatMap((option) => option.optionId ? [{ optionId: option.optionId, value: option.value }] : []);
      if (matrixColumnIds.length) {
        for (const matrixColumn of matrixColumnIds) {
          if (!matrixColumn.columnId) continue;
          columns.push({
            fieldId: `${template.templateId}:${field.fieldId}:${matrixColumn.columnId}`,
            sourceFieldId: field.fieldId,
            headerName: `${sectionName} — ${field.name} — ${matrixColumn.name}`,
            sectionName,
            displayFieldName: field.name,
            fieldType: String(field.fieldType),
            matrixColumnId: matrixColumn.columnId,
            options,
          });
        }
      } else {
        columns.push({
          fieldId: `${template.templateId}:${field.fieldId}`,
          sourceFieldId: field.fieldId,
          headerName: `${sectionName} — ${field.name}`,
          sectionName,
          displayFieldName: field.name,
          fieldType: String(field.fieldType),
          matrixColumnId: null,
          options,
        });
      }
    }
    field.subFields.forEach((subField) => visit(subField, sectionName, matrixColumnIds));
  };
  for (const section of template.sections) {
    const matrixColumnIds = section.sectionType === 1 ? section.matrixColumns ?? [] : [];
    section.fields.forEach((field) => visit(field, section.name, matrixColumnIds));
  }
  return columns;
}

function matrixRowIndices(values: Record<string, unknown>, columns: GridColumn[]): Array<number | null> {
  const rowIndices = new Set<number>();
  for (const column of columns) {
    if (!column.matrixColumnId) continue;
    const value = values[column.sourceFieldId];
    const cells = Array.isArray(value)
      ? value
      : isExtractionDocumentData(value) && Array.isArray(value.cells) ? value.cells : [];
    for (const cell of cells) {
      if (isExtractionDocumentData(cell) && typeof cell.matrixRowIndex === 'number') {
        rowIndices.add(cell.matrixRowIndex);
      }
    }
  }
  return rowIndices.size ? [...rowIndices].sort((left, right) => left - right) : [null];
}

function matrixCell(value: unknown, columnId: string, rowIndex: number | null): unknown {
  if (isExtractionDocumentData(value) && Object.prototype.hasOwnProperty.call(value, columnId)) {
    return value[columnId];
  }
  const cells = Array.isArray(value)
    ? value
    : isExtractionDocumentData(value) && Array.isArray(value.cells) ? value.cells : [];
  return cells.find((cell) => isExtractionDocumentData(cell)
    && (cell.matrixColumnId === columnId || cell.columnId === columnId)
    && (rowIndex === null
      ? cell.matrixRowIndex === undefined || cell.matrixRowIndex === null
      : cell.matrixRowIndex === rowIndex));
}

function matrixAnswer(value: unknown): unknown {
  if (!isExtractionDocumentData(value)) return value;
  return value.value ?? value.answer ?? value;
}

function hasNotReportedValue(value: unknown): boolean {
  if (!isExtractionDocumentData(value)) return false;
  return value.isNotReported === true || hasNotReportedValue(value.value) || hasNotReportedValue(value.answer);
}


function rowStatus(reviewerStatuses: string[], consensusStatus: string): PaperStatusRow['status'] {
  if (consensusStatus === 'COMPLETED') return 'COMPLETED';
  if (reviewerStatuses.length === 2 && reviewerStatuses.every((status) => status === 'SUBMITTED')) return 'AWAITING_CONSENSUS';
  if (reviewerStatuses.some((status) => status === 'DRAFT' || status === 'SUBMITTED' || status === 'REOPENED')) return 'IN_PROGRESS';
  return 'NOT_STARTED';
}

export class ExtractionReportingService {
  async getDashboard(
    projectId: string,
    viewerId: string,
    role: string,
    options: { pageNumber: number; pageSize: number; search?: string },
  ) {
    const cacheKey = extractionSummaryCacheKey('dashboard', [
      projectId,
      viewerId,
      role,
      options.pageNumber,
      options.pageSize,
      options.search?.toLocaleLowerCase().trim() || '',
    ]);
    const cached = await cacheService.get<any>(cacheKey);
    if (cached !== null) return cached;

    const projectRef = db.collection('projects').doc(projectId);
    const [projectSnapshot, paperSnapshot] = await Promise.all([
      projectRef.get(),
      papersForProject(projectRef).where('status', '==', 'INCLUDED').get(),
    ]);
    const project = extractionData(projectSnapshot.data());
    const phase = extractionData(project.dataExtraction);
    const phaseStartedAt = typeof phase.startedAt === 'string' ? phase.startedAt : null;
    const phaseUpdatedAt = getUpdatedAt(phase);
    const rows = await Promise.all(paperSnapshot.docs.map(async (paperSnapshotDoc): Promise<PaperStatusRow | null> => {
      const paper = extractionData(await hydratePaper(paperSnapshotDoc.data()));
      const paperId = paperSnapshotDoc.id;
      const assignmentSnapshot = await projectRef.collection('extractionAssignments').doc(paperId).get();
      const assignment = assignmentSnapshot.exists
        ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data())
        : null;
      if (role === 'REVIEWER' && (!assignment || !assignment.reviewerIds.includes(viewerId))) return null;

      const paperRef = papersForProject(projectRef).doc(paperId);
      const reviewerStatuses = assignment
        ? await Promise.all(assignment.reviewerIds.map(async (reviewerId) => {
          const record = await paperRef.collection('extractionRecords').doc(reviewerId).get();
          return { reviewerId, status: getRecordStatus(record.data()), updatedAt: getUpdatedAt(record.data()) };
        }))
        : [];
      const consensusSnapshot = await paperRef.collection('extractionRecords').doc('consensus').get();
      const consensusStatus = getRecordStatus(consensusSnapshot.data());
      const consensusUpdatedAt = getUpdatedAt(consensusSnapshot.data());
      const ownStatus = assignment?.reviewerIds.includes(viewerId)
        ? reviewerStatuses.find((status) => status.reviewerId === viewerId)?.status
        : undefined;
      return {
        paperId,
        title: typeof paper.title === 'string' ? paper.title : 'Untitled Paper',
        status: rowStatus(reviewerStatuses.map(({ status }) => status), consensusStatus),
        assignment,
        reviewerStatuses,
        ...(ownStatus ? { ownStatus } : {}),
        paper,
        consensus: extractionData(consensusSnapshot.data()),
        lastUpdatedAt: latestExtractionTimestamp(
          ...reviewerStatuses.map(({ updatedAt }) => updatedAt),
          consensusUpdatedAt,
        ),
      };
    }));
    const search = options.search?.toLocaleLowerCase();
    const eligibleRows = rows.filter((row): row is PaperStatusRow => row !== null);
    const visible = eligibleRows.filter((row) => !search
      || [row.title, row.paper.doi].some((value) => String(value || '').toLocaleLowerCase().includes(search)));
    const offset = (options.pageNumber - 1) * options.pageSize;
    const tasks = visible.slice(offset, offset + options.pageSize).map((row) => {
      const base = {
        paperId: row.paperId,
        title: row.title,
        citation: buildExtractionCitation(row.paper),
        pdfUrl: typeof row.paper.pdfUrl === 'string'
          ? row.paper.pdfUrl
          : isExtractionDocumentData(row.paper.pdf) && typeof row.paper.pdf.url === 'string'
            ? row.paper.pdf.url
            : null,
        status: row.status,
      };
      if (role === 'REVIEWER') return { ...base, ownStatus: row.ownStatus ?? 'NOT_STARTED' };
      return {
        ...base,
        reviewer1Id: row.assignment?.reviewerIds[0] ?? null,
        reviewer1Status: row.reviewerStatuses[0]?.status ?? 'NOT_STARTED',
        reviewer2Id: row.assignment?.reviewerIds[1] ?? null,
        reviewer2Status: row.reviewerStatuses[1]?.status ?? 'NOT_STARTED',
      };
    });
    const totalCount = visible.length;
    const completed = visible.filter((row) => row.status === 'COMPLETED').length;
    const awaitingConsensus = visible.filter((row) => row.status === 'AWAITING_CONSENSUS').length;
    const inProgress = visible.filter((row) => row.status === 'IN_PROGRESS').length;
    const result = {
      metadata: {
        startedAt: phaseStartedAt,
        lastUpdatedAt: latestExtractionTimestamp(phaseUpdatedAt, ...eligibleRows.map((row) => row.lastUpdatedAt)),
      },
      summary: { totalIncluded: totalCount, inProgress, awaitingConsensus, completed, notStarted: totalCount - completed - awaitingConsensus - inProgress },
      tasks: {
        items: tasks, totalCount, pageNumber: options.pageNumber, pageSize: options.pageSize,
        totalPages: Math.max(1, Math.ceil(totalCount / options.pageSize)),
      },
    };
    await cacheService.set(cacheKey, result, EXTRACTION_SUMMARY_CACHE_TTL_MS);
    return result;
  }

  async getWorkload(projectId: string, viewerId: string, role: string) {
    const cacheKey = extractionSummaryCacheKey('workload', [projectId, viewerId, role]);
    const cached = await cacheService.get<any>(cacheKey);
    if (cached !== null) return cached;

    const projectRef = db.collection('projects').doc(projectId);
    const [assignmentSnapshot, membersSnapshot] = await Promise.all([
      projectRef.collection('extractionAssignments').get(),
      projectRef.collection('members').get(),
    ]);
    const members = new Map(membersSnapshot.docs.map((member) => {
      const data = extractionData(member.data());
      const name = typeof data.displayName === 'string' ? data.displayName
        : typeof data.name === 'string' ? data.name
          : typeof data.email === 'string' ? data.email : member.id;
      return [member.id, name] as const;
    }));
    const assignments = assignmentSnapshot.docs.map((document) => readExtractionAssignment(projectId, document.id, document.data()))
      .filter((assignment): assignment is ExtractionAssignment => Boolean(assignment));
    const workloadByReviewer = new Map<string, { reviewerId: string; totalAssigned: number; completed: number; inProgress: number; notStarted: number }>();
    let completedAssignments = 0;
    let totalAssignments = 0;
    for (const assignment of assignments) {
      const paperRef = papersForProject(projectRef).doc(assignment.paperId);
      const paperSnapshot = await paperRef.get();
      if (!paperSnapshot.exists || paperSnapshot.data()?.status !== 'INCLUDED') continue;
      for (const reviewerId of assignment.reviewerIds) {
        if (role === 'REVIEWER' && reviewerId !== viewerId) continue;
        const recordSnapshot = await paperRef.collection('extractionRecords').doc(reviewerId).get();
        const status = getRecordStatus(recordSnapshot.data());
        const workload = workloadByReviewer.get(reviewerId) ?? { reviewerId, totalAssigned: 0, completed: 0, inProgress: 0, notStarted: 0 };
        workload.totalAssigned += 1;
        totalAssignments += 1;
        if (status === 'SUBMITTED') {
          workload.completed += 1;
          completedAssignments += 1;
        } else if (status === 'DRAFT' || status === 'REOPENED') {
          const isStarted = isExtractionDocumentData(recordSnapshot.data()) && typeof recordSnapshot.data()?.version === 'number';
          if (isStarted) workload.inProgress += 1;
          else workload.notStarted += 1;
        } else {
          workload.notStarted += 1;
        }
        workloadByReviewer.set(reviewerId, workload);
      }
    }
    const result = {
      overallProgressPercentage: totalAssignments ? Math.round((completedAssignments / totalAssignments) * 100) : 0,
      reviewerWorkloads: [...workloadByReviewer.values()].map((workload) => ({
        ...workload, reviewerName: members.get(workload.reviewerId) ?? workload.reviewerId,
      })),
    };
    await cacheService.set(cacheKey, result, EXTRACTION_SUMMARY_CACHE_TTL_MS);
    return result;
  }

  async getEditableGrid(projectId: string, viewerId: string, role: string) {
    const projectRef = db.collection('projects').doc(projectId);
    const paperSnapshot = await papersForProject(projectRef).where('status', '==', 'INCLUDED').get();
    const rows = await Promise.all(paperSnapshot.docs.map(async (paperDocument) => {
      const assignmentSnapshot = await projectRef.collection('extractionAssignments').doc(paperDocument.id).get();
      const assignment = assignmentSnapshot.exists
        ? readExtractionAssignment(projectId, paperDocument.id, assignmentSnapshot.data())
        : null;
      if (!assignment || (role === 'REVIEWER' && !assignment.reviewerIds.includes(viewerId))) return null;
      const paperRef = papersForProject(projectRef).doc(paperDocument.id);
      const [templateSnapshot, consensusSnapshot] = await Promise.all([
        extractionTemplateVersionRef(projectRef.collection('extractionTemplates').doc(assignment.templateId), assignment.templateVersion).get(),
        paperRef.collection('extractionRecords').doc('consensus').get(),
      ]);
      if (!templateSnapshot.exists) return null;
      const template = readExtractionTemplate(projectId, assignment.templateId, templateSnapshot.data());
      let values: Record<string, unknown> = {};
      if (role === 'REVIEWER') {
        const ownRecord = await paperRef.collection('extractionRecords').doc(viewerId).get();
        const ownData = extractionData(ownRecord.data());
        values = isExtractionDocumentData(ownData.values) ? ownData.values
          : isExtractionDocumentData(ownData.draftValues) ? ownData.draftValues : {};
      } else {
        const consensus = extractionData(consensusSnapshot.data());
        if (consensus.status === 'COMPLETED' || consensus.status === 'DRAFT') {
          values = isExtractionDocumentData(consensus.values) ? consensus.values : {};
        }
      }
      return { paper: extractionData(await hydratePaper(paperDocument.data())), paperId: paperDocument.id, assignment, template, values };
    }));
    const includedRows = rows.filter((row): row is NonNullable<typeof row> => row !== null);
    const columnMap = new Map<string, GridColumn>();
    for (const row of includedRows) {
      for (const column of gridColumns(row.template)) columnMap.set(column.fieldId, column);
    }
    const gridColumnValues = [...columnMap.values()];
    const columns = gridColumnValues.map((column) => ({
      fieldId: column.fieldId,
      headerName: column.headerName,
      sectionName: column.sectionName,
      displayFieldName: column.displayFieldName,
      fieldType: column.fieldType,
      options: column.options,
    }));
    const gridRows = includedRows.flatMap((row) => {
      const values = row.values;
      const fields = indexExtractionFields(row.template);
      const rowColumns = gridColumns(row.template);
      const rowIndices = matrixRowIndices(values, rowColumns);
      const citation = buildExtractionCitation(row.paper);
      return rowIndices.map((matrixRowIndex) => {
        const cells = Object.fromEntries(gridColumnValues.map((column) => {
          const fieldContext = fields.get(column.sourceFieldId);
          const hasColumn = fieldContext && (column.matrixColumnId === null
            || fieldContext.section.matrixColumns?.some((matrixColumn) => matrixColumn.columnId === column.matrixColumnId));
          if (!fieldContext || !hasColumn) {
            return [column.headerName, {
              value: null, paperId: null, fieldId: null,
              matrixColumnId: column.matrixColumnId,
              matrixRowIndex: column.matrixColumnId ? matrixRowIndex : null,
              fieldType: column.fieldType,
            }];
          }
          const rawValue = values[column.sourceFieldId];
          const cellValue = column.matrixColumnId
            ? matrixCell(rawValue, column.matrixColumnId, matrixRowIndex)
            : rawValue;
          const value = column.matrixColumnId ? matrixAnswer(cellValue) : cellValue;
          return [column.headerName, {
            value: displayValue(value, fieldContext.field) || null,
            paperId: row.paperId,
            fieldId: column.sourceFieldId,
            matrixColumnId: column.matrixColumnId,
            matrixRowIndex: column.matrixColumnId ? matrixRowIndex : null,
            ...(hasNotReportedValue(cellValue) ? { isNotReported: true } : {}),
            fieldType: String(fieldContext.field.fieldType),
          }];
        }));
        return {
          rowId: matrixRowIndex === null ? row.paperId : `${row.paperId}:${matrixRowIndex}`,
          paperTitle: citation.title,
          citation: [citation.authors.map((author) => typeof author === 'string' ? author : author.name).join(', '), citation.year, citation.doi].filter(Boolean).join(' · '),
          cells,
        };
      });
    });
    return { columns, rows: gridRows };
  }

  async getAuditLogs(projectId: string, viewerId: string, role: string, options: { paperId?: string; fieldId?: string; pageSize: number }) {
    const projectRef = db.collection('projects').doc(projectId);
    const papers = options.paperId
      ? [await papersForProject(projectRef).doc(options.paperId).get()]
      : (await papersForProject(projectRef).get()).docs;
    const logs = await Promise.all(papers.filter((paper) => paper.exists).map(async (paper) => {
      const snapshot = await papersForProject(projectRef).doc(paper.id).collection('extractionAuditLogs').get();
      return snapshot.docs.map((document) => extractionData(document.data()));
    }));
    const visible = logs.flat().filter((entry) => {
      if (options.fieldId && !(Array.isArray(entry.fieldIds) && entry.fieldIds.includes(options.fieldId))) return false;
      if (role === 'REVIEWER' && entry.actorId !== viewerId) return false;
      return true;
    }).sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));
    return { items: visible.slice(0, options.pageSize) };
  }

  async getExportProjection(projectId: string, search?: string): Promise<ExtractionExportProjection> {
    const projectRef = db.collection('projects').doc(projectId);
    const papers = await papersForProject(projectRef).where('status', '==', 'INCLUDED').get();
    const normalizedSearch = search?.toLocaleLowerCase();
    const candidates = await Promise.all(papers.docs.map(async (paperDocument): Promise<ExtractionExportItem | null> => {
      const paper = extractionData(await hydratePaper(paperDocument.data()));
      const paperId = paperDocument.id;
      const citation = buildExtractionCitation(paper);
      if (normalizedSearch && ![citation.title, citation.doi, citation.authors.map((author) => typeof author === 'string' ? author : author.name).join(' ')]
        .some((value) => String(value || '').toLocaleLowerCase().includes(normalizedSearch))) return null;
      const paperRef = papersForProject(projectRef).doc(paperId);
      const [assignmentSnapshot, consensusSnapshot] = await Promise.all([
        projectRef.collection('extractionAssignments').doc(paperId).get(),
        paperRef.collection('extractionRecords').doc('consensus').get(),
      ]);
      const assignment = assignmentSnapshot.exists
        ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data())
        : null;
      const consensus = extractionData(consensusSnapshot.data());
      if (!assignment || consensus.status !== 'COMPLETED' || !isExtractionDocumentData(consensus.values)) return null;
      const templateSnapshot = await extractionTemplateVersionRef(
        projectRef.collection('extractionTemplates').doc(assignment.templateId), assignment.templateVersion,
      ).get();
      if (!templateSnapshot.exists) throw new NotFoundError('Assigned template snapshot is unavailable');
      const templateSnapshotValue = readExtractionTemplate(projectId, assignment.templateId, templateSnapshot.data());
      return {
        paperId,
        citation,
        templateId: assignment.templateId,
        templateVersion: assignment.templateVersion,
        templateSnapshot: templateSnapshotValue,
        values: consensus.values,
      };
    }));
    const items = candidates.filter((item): item is ExtractionExportItem => item !== null)
      .sort((left, right) => left.citation.title.localeCompare(right.citation.title));
    return { schema: 'slr-extraction-json-v1', projectId, items };
  }

  async getExportPreview(projectId: string, search?: string) {
    const projection = await this.getExportProjection(projectId, search);
    const headerMap = new Map<string, string>();
    for (const item of projection.items) {
      for (const field of flattenFields(item.templateSnapshot)) headerMap.set(field.key, field.label);
    }
    const headers = ['Paper title', ...headerMap.values()];
    const rows = projection.items.map((item) => {
      const fieldValues = [...headerMap.keys()].map((key) => {
        const fieldId = key.split(':').slice(1).join(':');
        const field = indexExtractionFields(item.templateSnapshot).get(fieldId)?.field;
        return displayValue(item.values[fieldId], field);
      });
      return [item.citation.title, ...fieldValues];
    });
    return { headers, rows };
  }

  async renderExport(projectId: string, format: 'json' | 'markdown' | 'csv', search?: string): Promise<{ contentType: string; content: string }> {
    const projection = await this.getExportProjection(projectId, search);
    if (format === 'json') return { contentType: 'application/json; charset=utf-8', content: JSON.stringify(projection, null, 2) };

    const headerMap = new Map<string, string>();
    for (const item of projection.items) {
      for (const field of flattenFields(item.templateSnapshot)) headerMap.set(field.key, field.label);
    }
    const headers = ['Paper title', ...headerMap.values()];
    const rows = projection.items.map((item) => [item.citation.title, ...[...headerMap.keys()].map((key) => {
      const fieldId = key.split(':').slice(1).join(':');
      const field = indexExtractionFields(item.templateSnapshot).get(fieldId)?.field;
      return displayValue(item.values[fieldId], field);
    })]);
    if (format === 'markdown') {
      const escapeCell = (cell: string): string => cell.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
      const content = [
        `| ${headers.map(escapeCell).join(' | ')} |`,
        `| ${headers.map(() => '---').join(' | ')} |`,
        ...rows.map((row) => `| ${row.map(escapeCell).join(' | ')} |`),
      ].join('\n');
      return { contentType: 'text/markdown; charset=utf-8', content };
    }
    const escapeCsv = (cell: string): string => `"${cell.replace(/"/g, '""')}"`;
    const content = [headers, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\r\n');
    return { contentType: 'text/csv; charset=utf-8', content };
  }
}
