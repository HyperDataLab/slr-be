import { db } from '../../config/firebase.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { ReviewAssignmentsService } from '../review-assignments/review-assignments.service.js';
import type { StudySelectionChecklistTemplate } from '../study-selection/checklist-template.types.js';

type ChecklistInput = {
  projectId: string;
  paperId: string;
  reviewerId: string;
  phase: number;
};

function assignmentPhase(phase: number) {
  return phase === 1 ? 'SCREENING_FULL_TEXT' as const : 'SCREENING_TITLE_ABSTRACT' as const;
}

export class ScreeningChecklistService {
  private assignments = new ReviewAssignmentsService();

  private async assertAssigned(input: ChecklistInput) {
    const assignment = (await this.assignments.listForPhase(input.projectId, assignmentPhase(input.phase)))
      .find((item) => item.paperId === input.paperId && item.reviewerIds.includes(input.reviewerId));
    if (!assignment) throw new ForbiddenError('Reviewer is not assigned to this screening paper', 'REVIEWER_NOT_ASSIGNED');
  }

  private async getTemplate(projectId: string): Promise<StudySelectionChecklistTemplate> {
    const snapshot = await db.collection('projects').doc(projectId).collection('studySelectionChecklistTemplates').get();
    const template = snapshot.docs
      .map((doc) => doc.data() as StudySelectionChecklistTemplate)
      .filter((candidate) => candidate.isActive)
      .sort((left, right) => right.version - left.version)[0];
    if (!template) throw new NotFoundError('Active screening checklist template not found', 'CHECKLIST_TEMPLATE_NOT_FOUND');
    return template;
  }

  async getContext(input: ChecklistInput) {
    await this.assertAssigned(input);
    const template = await this.getTemplate(input.projectId);
    const submissionRef = db.collection('projects').doc(input.projectId).collection('papers').doc(input.paperId)
      .collection('screeningChecklistSubmissions').doc(`${input.reviewerId}_${input.phase}`);
    const submissionSnapshot = await submissionRef.get();
    const submission = submissionSnapshot.data() as { id?: string; submittedAt?: string; sectionAnswers?: Array<{ sectionId: string; isChecked: boolean }>; itemAnswers?: Array<{ itemId: string; isChecked: boolean }> } | undefined;
    const sectionAnswers = new Map((submission?.sectionAnswers || []).map((answer) => [answer.sectionId, answer.isChecked]));
    const itemAnswers = new Map((submission?.itemAnswers || []).map((answer) => [answer.itemId, answer.isChecked]));
    return {
      submissionId: submission?.id || null,
      isFromTemplate: true,
      checklistTemplateId: template.id,
      name: template.name,
      description: template.description,
      submittedAt: submission?.submittedAt || null,
      sections: template.sections.map((section) => ({
        ...section,
        isChecked: sectionAnswers.get(section.id) || false,
        items: section.items.map((item) => ({ ...item, isChecked: itemAnswers.get(item.id) || false })),
      })),
    };
  }

  async submit(input: ChecklistInput & {
    checklistTemplateId: string;
    sectionAnswers: Array<{ sectionId: string; isChecked: boolean }>;
    itemAnswers: Array<{ itemId: string; isChecked: boolean }>;
  }) {
    await this.assertAssigned(input);
    const template = await this.getTemplate(input.projectId);
    if (template.id !== input.checklistTemplateId) {
      throw new NotFoundError('Checklist template is not active for this project', 'CHECKLIST_TEMPLATE_NOT_ACTIVE');
    }
    const now = new Date().toISOString();
    const ref = db.collection('projects').doc(input.projectId).collection('papers').doc(input.paperId)
      .collection('screeningChecklistSubmissions').doc(`${input.reviewerId}_${input.phase}`);
    const submission = {
      id: ref.id,
      projectId: input.projectId,
      paperId: input.paperId,
      reviewerId: input.reviewerId,
      phase: input.phase,
      checklistTemplateId: input.checklistTemplateId,
      submittedAt: now,
      sectionAnswers: input.sectionAnswers,
      itemAnswers: input.itemAnswers,
    };
    await ref.set(submission, { merge: true });
    return submission;
  }
}
