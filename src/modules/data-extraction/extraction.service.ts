import { randomUUID } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { normalizeProjectRole } from '../../middleware/role.middleware.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { hydratePapers } from '../papers/paper-assets.js';
import { buildStandardExtractionTemplate } from './extraction.templates.js';
import {
  buildExtractionCitation,
  extractionTemplateVersionRef,
  isExtractionDocumentData,
  mergeExtractionValues,
  normalizeExtractionTemplate,
  readExtractionAssignment,
  readExtractionTemplate,
} from './extraction.persistence.js';
import type {
  ExtractionAssignment,
  ExtractionTemplate,
  ExtractionTemplateInput,
} from './extraction.types.js';

import { papersForProject } from '../papers/paper-collection.js';
type DocumentData = Record<string, unknown>;
type TemplateMutation = { template: ExtractionTemplate; version: number };
export class ExtractionService {
  async listTemplates(projectId: string): Promise<ExtractionTemplate[]> {
    const projectRef = db.collection('projects').doc(projectId);
    const standardTemplateId = `tpl_${projectId}`;
    const standardTemplateRef = projectRef.collection('extractionTemplates').doc(standardTemplateId);

    await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(standardTemplateRef);
      if (existing.exists) return;

      const standard = buildStandardExtractionTemplate(projectId);
      transaction.set(standardTemplateRef, standard);
      transaction.set(extractionTemplateVersionRef(standardTemplateRef, 1), standard);
    });

    const snapshot = await projectRef.collection('extractionTemplates').get();
    return snapshot.docs
      .map((document) => readExtractionTemplate(projectId, document.id, document.data()))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  async getTemplate(projectId: string, templateId: string): Promise<ExtractionTemplate> {
    const templateSnapshot = await db.collection('projects').doc(projectId)
      .collection('extractionTemplates').doc(templateId).get();
    if (!templateSnapshot.exists) {
      throw new NotFoundError('Extraction template not found');
    }
    return readExtractionTemplate(projectId, templateId, templateSnapshot.data());
  }

  async createTemplate(projectId: string, input: ExtractionTemplateInput): Promise<TemplateMutation> {
    const projectRef = db.collection('projects').doc(projectId);
    const templateId = `tpl_${randomUUID()}`;
    const templateRef = projectRef.collection('extractionTemplates').doc(templateId);
    const now = new Date().toISOString();
    const template = normalizeExtractionTemplate(projectId, templateId, input, 1, now);

    await db.runTransaction(async (transaction) => {
      transaction.set(templateRef, template);
      transaction.set(extractionTemplateVersionRef(templateRef, 1), template);
    });

    return { template, version: template.version };
  }

  async updateTemplate(
    projectId: string,
    templateId: string,
    expectedVersion: number,
    input: ExtractionTemplateInput,
  ): Promise<TemplateMutation> {
    const templateRef = db.collection('projects').doc(projectId).collection('extractionTemplates').doc(templateId);
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(templateRef);
      if (!snapshot.exists) {
        throw new NotFoundError('Extraction template not found');
      }

      const current = readExtractionTemplate(projectId, templateId, snapshot.data());
      if (current.version !== expectedVersion) {
        throw new ConflictError('Template version is stale', 'STALE_TEMPLATE_VERSION');
      }

      const now = new Date().toISOString();
      const template = normalizeExtractionTemplate(
        projectId,
        templateId,
        input,
        current.version + 1,
        now,
        current.createdAt,
        current.dataExtractionProcessId,
      );
      transaction.set(templateRef, template);
      transaction.set(extractionTemplateVersionRef(templateRef, template.version), template);
      return { template, version: template.version };
    });
  }

  async saveLegacyTemplate(
    projectId: string,
    processId: string,
    templateId: string | undefined,
    expectedVersion: number | undefined,
    input: ExtractionTemplateInput,
  ): Promise<ExtractionTemplate> {
    const projectRef = db.collection('projects').doc(projectId);
    const resolvedTemplateId = templateId || `tpl_${randomUUID()}`;
    const templateRef = projectRef.collection('extractionTemplates').doc(resolvedTemplateId);
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(templateRef);
      const current = snapshot.exists ? readExtractionTemplate(projectId, resolvedTemplateId, snapshot.data()) : null;
      if (current && current.version !== expectedVersion) {
        throw new ConflictError('Template version is stale or missing', 'STALE_TEMPLATE_VERSION');
      }
      const version = current ? current.version + 1 : 1;
      const now = new Date().toISOString();
      const template = normalizeExtractionTemplate(
        projectId,
        resolvedTemplateId,
        input,
        version,
        now,
        current?.createdAt || now,
        processId,
      );
      transaction.set(templateRef, template);
      transaction.set(extractionTemplateVersionRef(templateRef, version), template);
      return template;
    });
  }

  async cloneTemplate(projectId: string, templateId: string, name: string): Promise<TemplateMutation> {
    const source = await this.getTemplate(projectId, templateId);
    const cloneId = `tpl_${randomUUID()}`;
    const now = new Date().toISOString();
    const template = normalizeExtractionTemplate(projectId, cloneId, {
      name,
      description: source.description,
      sections: source.sections,
    }, 1, now);
    const templateRef = db.collection('projects').doc(projectId).collection('extractionTemplates').doc(cloneId);

    await db.runTransaction(async (transaction) => {
      transaction.set(templateRef, template);
      transaction.set(extractionTemplateVersionRef(templateRef, 1), template);
    });

    return { template, version: template.version };
  }

  async deleteTemplate(projectId: string, templateId: string): Promise<{ deleted: true }> {
    const projectRef = db.collection('projects').doc(projectId);
    const templateRef = projectRef.collection('extractionTemplates').doc(templateId);
    return db.runTransaction(async (transaction) => {
      const templateSnapshot = await transaction.get(templateRef);
      if (!templateSnapshot.exists) {
        throw new NotFoundError('Extraction template not found');
      }

      const assignmentQuery = projectRef.collection('extractionAssignments')
        .where('templateId', '==', templateId);
      const assignmentSnapshot = await transaction.get(assignmentQuery);
      if (!assignmentSnapshot.empty) {
        throw new ConflictError('Template is assigned to one or more papers', 'TEMPLATE_IN_USE');
      }

      const versionsSnapshot = await transaction.get(templateRef.collection('versions'));
      for (const version of versionsSnapshot.docs) {
        transaction.delete(version.ref);
      }
      transaction.delete(templateRef);
      return { deleted: true };
    });
  }

  async assignPaper(
    projectId: string,
    paperId: string,
    reviewerIds: [string, string],
    templateId: string,
    assignedBy: string,
  ): Promise<ExtractionAssignment> {
    if (reviewerIds[0] === reviewerIds[1]) {
      throw new BadRequestError('Exactly two distinct reviewers must be assigned', 'INVALID_ASSIGNMENT');
    }

    const projectRef = db.collection('projects').doc(projectId);
    const paperRef = papersForProject(projectRef).doc(paperId);
    const assignmentRef = projectRef.collection('extractionAssignments').doc(paperId);
    const templateRef = projectRef.collection('extractionTemplates').doc(templateId);
    const reviewerRefs = reviewerIds.map((reviewerId) => projectRef.collection('members').doc(reviewerId));

    return db.runTransaction(async (transaction) => {
      const [paperSnapshot, templateSnapshot, firstReviewer, secondReviewer, assignmentSnapshot] = await Promise.all([
        transaction.get(paperRef),
        transaction.get(templateRef),
        transaction.get(reviewerRefs[0]),
        transaction.get(reviewerRefs[1]),
        transaction.get(assignmentRef),
      ]);
      if (!paperSnapshot.exists) {
        throw new NotFoundError('Paper not found');
      }

      const paper = (paperSnapshot.data() || {}) as DocumentData;
      if (paper.status !== 'INCLUDED') {
        throw new BadRequestError('Only papers included in Phase 1 can be assigned', 'PAPER_NOT_INCLUDED');
      }
      if (!templateSnapshot.exists) {
        throw new NotFoundError('Extraction template not found');
      }

      const firstRole = firstReviewer.exists ? normalizeProjectRole(firstReviewer.data()?.role) : null;
      const secondRole = secondReviewer.exists ? normalizeProjectRole(secondReviewer.data()?.role) : null;
      if (firstRole !== 'REVIEWER' || secondRole !== 'REVIEWER') {
        throw new BadRequestError('Both assignees must be REVIEWER members of this project', 'INVALID_REVIEWER_ASSIGNMENT');
      }

      const template = readExtractionTemplate(projectId, templateId, templateSnapshot.data());
      const currentAssignment = assignmentSnapshot.exists
        ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data())
        : null;
      const extractionRecords = await transaction.get(paperRef.collection('extractionRecords'));
      const sameAssignment = currentAssignment
        && currentAssignment.templateId === templateId
        && currentAssignment.templateVersion === template.version
        && currentAssignment.reviewerIds[0] === reviewerIds[0]
        && currentAssignment.reviewerIds[1] === reviewerIds[1];
      if (extractionRecords.docs.length && !sameAssignment) {
        throw new ConflictError('An assignment cannot change after extraction records exist', 'ASSIGNMENT_IN_USE');
      }

      const now = new Date().toISOString();
      const assignment: ExtractionAssignment = {
        projectId,
        paperId,
        reviewerIds,
        templateId,
        templateVersion: template.version,
        version: currentAssignment ? currentAssignment.version + (sameAssignment ? 0 : 1) : 1,
        assignedBy,
        assignedAt: currentAssignment?.assignedAt || now,
        updatedAt: sameAssignment ? currentAssignment.updatedAt : now,
      };
      const versionRef = extractionTemplateVersionRef(templateRef, template.version);
      const versionSnapshot = await transaction.get(versionRef);
      if (!versionSnapshot.exists) {
        transaction.set(versionRef, template);
      }
      if (!sameAssignment) {
        transaction.set(assignmentRef, assignment);
      }
      return sameAssignment ? currentAssignment : assignment;
    });
  }

  async listEligiblePapers(
    projectId: string,
    viewerId: string,
    role: string,
    options: { pageNumber: number; pageSize: number; search?: string },
  ) {
    const projectRef = db.collection('projects').doc(projectId);
    const paperSnapshot = await papersForProject(projectRef).get();
    const includedPapers: Array<DocumentData & { id: string }> = (await hydratePapers(paperSnapshot.docs
      .map((document) => ({ ...document.data(), id: document.id } as DocumentData & { id: string }))))
      .filter((paper) => paper.status === 'INCLUDED');
    const rows = await Promise.all(includedPapers.map(async (paper) => {
      const assignmentSnapshot = await projectRef.collection('extractionAssignments').doc(paper.id).get();
      const assignment = assignmentSnapshot.exists
        ? readExtractionAssignment(projectId, paper.id, assignmentSnapshot.data())
        : null;
      return { paper, assignment };
    }));
    const search = options.search?.toLocaleLowerCase();
    const visibleRows = rows.filter(({ paper, assignment }) => {
      if (role === 'REVIEWER' && !assignment?.reviewerIds.includes(viewerId)) {
        return false;
      }
      if (!search) return true;
      const authorText = Array.isArray(paper.authors)
        ? paper.authors.map((author: unknown) => typeof author === 'string' ? author : isExtractionDocumentData(author) ? author.name : '').join(' ')
        : String(paper.authors || '');
      return [paper.title, paper.doi, authorText].some((value) => String(value || '').toLocaleLowerCase().includes(search));
    });
    const offset = (options.pageNumber - 1) * options.pageSize;
    const items = visibleRows.slice(offset, offset + options.pageSize).map(({ paper, assignment }) => ({
      paperId: paper.id,
      title: typeof paper.title === 'string' ? paper.title : 'Untitled Paper',
      citation: buildExtractionCitation(paper),
      status: 'INCLUDED' as const,
      assignment,
    }));
    const totalPages = Math.max(1, Math.ceil(visibleRows.length / options.pageSize));
    return {
      items,
      summary: {
        totalIncluded: includedPapers.length,
        totalVisible: visibleRows.length,
        assigned: visibleRows.filter((row) => row.assignment !== null).length,
        unassigned: visibleRows.filter((row) => row.assignment === null).length,
      },
      pagination: {
        pageNumber: options.pageNumber,
        pageSize: options.pageSize,
        totalCount: visibleRows.length,
        totalPages,
      },
    };
  }

}
