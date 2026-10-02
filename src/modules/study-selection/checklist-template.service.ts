import { db } from '../../config/firebase.js';
import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import type {
  CreateStudySelectionChecklistTemplateData,
  StudySelectionChecklistTemplate,
} from './checklist-template.types.js';

const COLLECTION = 'studySelectionChecklistTemplates';

const isProjectAdmin = (role: unknown) => role === 'OWNER' || role === 'ADMIN';

export class StudySelectionChecklistTemplateService {
  async listTemplates(projectId: string): Promise<StudySelectionChecklistTemplate[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection(COLLECTION)
      .get();

    return snapshot.docs
      .map((doc: QueryDocumentSnapshot) => doc.data() as StudySelectionChecklistTemplate)
      .sort((left: StudySelectionChecklistTemplate, right: StudySelectionChecklistTemplate) => right.version - left.version);
  }

  async createTemplate(
    projectId: string,
    data: CreateStudySelectionChecklistTemplateData,
  ): Promise<StudySelectionChecklistTemplate> {
    const templatesRef = db.collection('projects').doc(projectId).collection(COLLECTION);
    const existing = await templatesRef.get();
    const version = existing.docs.reduce((max: number, doc: QueryDocumentSnapshot) => {
      const candidate = Number(doc.data().version) || 0;
      return Math.max(max, candidate);
    }, 0) + 1;

    const templateRef = templatesRef.doc();
    const sections = data.sections.map((section, sectionIndex) => {
      const sectionId = `${templateRef.id}_section_${sectionIndex + 1}`;

      return {
        id: sectionId,
        templateId: templateRef.id,
        title: section.title.trim(),
        description: section.description.trim(),
        order: section.order,
        items: section.items.map((item, itemIndex) => ({
          id: `${sectionId}_item_${itemIndex + 1}`,
          sectionId,
          text: item.text.trim(),
          order: item.order,
        })),
      };
    });

    const now = new Date().toISOString();
    const template: StudySelectionChecklistTemplate = {
      id: templateRef.id,
      projectId,
      name: data.name.trim(),
      description: data.description.trim(),
      version,
      isActive: false,
      sections,
      createdAt: now,
      updatedAt: now,
    };

    await templateRef.set(template);
    return template;
  }

  async getTemplate(projectId: string, templateId: string): Promise<StudySelectionChecklistTemplate> {
    const doc = await db
      .collection('projects')
      .doc(projectId)
      .collection(COLLECTION)
      .doc(templateId)
      .get();

    if (!doc.exists) {
      throw new NotFoundError('Study selection checklist template not found');
    }

    return doc.data() as StudySelectionChecklistTemplate;
  }

  async activateTemplate(
    templateId: string,
    userId: string,
    isGlobalAdmin: boolean,
  ): Promise<boolean> {
    // The activation endpoint intentionally only receives the template id.
    // Resolve the template by its document id instead of a collection-group
    // query, which can fail in Firebase projects that do not have the
    // collection-group index provisioned yet.
    const projectsSnapshot = await db.collection('projects').get();
    const templateMatches = await Promise.all(
      projectsSnapshot.docs.map(async (projectDoc: QueryDocumentSnapshot) => {
        const templateDoc = await projectDoc.ref
          .collection(COLLECTION)
          .doc(templateId)
          .get();

        return templateDoc.exists ? { projectId: projectDoc.id, templateDoc } : null;
      }),
    );
    const match = templateMatches.find(
      (candidate: (typeof templateMatches)[number]): candidate is NonNullable<(typeof templateMatches)[number]> => candidate !== null,
    );

    if (!match) {
      throw new NotFoundError('Study selection checklist template not found');
    }

    const { projectId, templateDoc } = match;

    if (!isGlobalAdmin) {
      const [memberDoc, projectDoc] = await Promise.all([
        db.collection('projects').doc(projectId).collection('members').doc(userId).get(),
        db.collection('projects').doc(projectId).get(),
      ]);
      const memberRole = memberDoc.data()?.role;
      const isOwner = projectDoc.exists && projectDoc.data()?.ownerId === userId;

      if (!isOwner && !isProjectAdmin(memberRole)) {
        throw new ForbiddenError('Only project owners and admins can activate checklist templates');
      }
    }

    const templatesSnapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection(COLLECTION)
      .get();
    const batch = db.batch();
    const now = new Date().toISOString();

    templatesSnapshot.docs.forEach((doc: QueryDocumentSnapshot) => {
      batch.update(doc.ref, {
        isActive: doc.id === templateDoc.id,
        updatedAt: now,
      });
    });

    await batch.commit();
    return true;
  }
}
