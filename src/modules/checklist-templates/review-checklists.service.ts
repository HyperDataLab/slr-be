import { db } from '../../config/firebase.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { ChecklistTemplatesService, ChecklistTemplateDetailDto, ChecklistItemTemplateDto } from './checklist-templates.service.js';

export interface ChecklistItemResponseDto {
  responseId: string;
  itemTemplateId: string;
  parentId?: string | null;
  itemNumber: string;
  section: string;
  topic: string;
  description: string;
  order: number;
  isRequired: boolean;
  hasLocationField: boolean;
  isSectionHeaderOnly: boolean;
  hasChildren: boolean;
  canRespond: boolean;
  defaultSampleAnswer?: string | null;
  reportLocation?: string | null;
  location?: string | null;
  isReported: boolean;
  isCompleted: boolean;
  lastUpdatedAt?: string | null;
  pdfCoordinates?: string | null;
  children: ChecklistItemResponseDto[];
}

export interface ChecklistSectionDto {
  id: string;
  name: string;
  description?: string | null;
  order: number;
  sectionNumber: string;
}

export interface ReviewChecklistDto {
  id?: string;
  reviewChecklistId: string;
  reviewId: string;
  reviewTitle: string;
  templateId: string;
  templateName: string;
  templateType: number;
  typeName: string;
  isCompleted: boolean;
  completionPercentage: number;
  pdfUrl?: string | null;
  pageWidth?: number | null;
  pageHeight?: number | null;
  lastUpdatedAt: string;
  sections: ChecklistSectionDto[];
  items: ChecklistItemResponseDto[];
}

export interface ReviewChecklistSummaryDto {
  id?: string;
  reviewChecklistId: string;
  reviewId: string;
  reviewTitle: string;
  templateId: string;
  templateName: string;
  templateType: number;
  typeName: string;
  isCompleted: boolean;
  completionPercentage: number;
  itemCount: number;
  lastUpdatedAt: string;
}

const mapTemplateItemToResponse = (
  item: ChecklistItemTemplateDto,
  now: string,
): ChecklistItemResponseDto => {
  const children = (item.children || []).map((child) =>
    mapTemplateItemToResponse(child, now),
  );
  return {
    responseId: `resp_${item.id}`,
    itemTemplateId: item.id,
    parentId: item.parentId || null,
    itemNumber: item.itemNumber || '',
    section: item.section || '',
    topic: item.topic || '',
    description: item.description || '',
    order: item.order ?? 0,
    isRequired: item.isRequired ?? true,
    hasLocationField: item.hasLocationField ?? true,
    isSectionHeaderOnly: item.isSectionHeaderOnly ?? false,
    hasChildren: Boolean(item.hasChildren || children.length > 0),
    canRespond: item.canRespond ?? true,
    defaultSampleAnswer: item.defaultSampleAnswer || null,
    reportLocation: '',
    location: '',
    isReported: false,
    isCompleted: false,
    lastUpdatedAt: now,
    pdfCoordinates: null,
    children,
  };
};

const flattenResponses = (
  items: ChecklistItemResponseDto[],
): ChecklistItemResponseDto[] =>
  items.flatMap((item) => [item, ...flattenResponses(item.children || [])]);

export class ReviewChecklistsService {
  private collection = db.collection('reviewChecklists');
  private templatesService = new ChecklistTemplatesService();

  async cloneTemplateToReview(
    reviewId: string,
    templateId: string,
  ): Promise<ReviewChecklistDto> {
    const template = await this.templatesService.getTemplateById(templateId);
    if (!template) {
      throw new NotFoundError(`Checklist template ${templateId} not found`);
    }

    // Try to get review title from projects
    let reviewTitle = 'Systematic Literature Review';
    try {
      const projectDoc = await db.collection('projects').doc(reviewId).get();
      if (projectDoc.exists) {
        const pData = projectDoc.data();
        reviewTitle = pData?.title || pData?.name || reviewTitle;
      }
    } catch {
      // Ignore fallback
    }

    const docRef = this.collection.doc();
    const now = new Date().toISOString();

    const sections: ChecklistSectionDto[] = (template.sections || []).map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description || null,
      order: s.order,
      sectionNumber: s.sectionNumber,
    }));

    // If template has sections with items, map from sections; else map from items
    let sourceItems = template.items || [];
    if ((!sourceItems || sourceItems.length === 0) && template.sections) {
      sourceItems = template.sections.flatMap((s) => s.items || []);
    }

    const items: ChecklistItemResponseDto[] = sourceItems.map((item) =>
      mapTemplateItemToResponse(item, now),
    );

    const checklistData: ReviewChecklistDto = {
      id: docRef.id,
      reviewChecklistId: docRef.id,
      reviewId,
      reviewTitle,
      templateId,
      templateName: template.name,
      templateType: template.type ?? 0,
      typeName: template.type === 1 ? 'Abstract' : 'Full Review',
      isCompleted: false,
      completionPercentage: 0,
      pdfUrl: null,
      pageWidth: null,
      pageHeight: null,
      lastUpdatedAt: now,
      sections,
      items,
    };

    await docRef.set(checklistData);
    return checklistData;
  }

  async getReviewChecklists(reviewId: string): Promise<ReviewChecklistSummaryDto[]> {
    const snapshot = await this.collection
      .where('reviewId', '==', reviewId)
      .get();

    return snapshot.docs.map((doc) => {
      const data = doc.data() as ReviewChecklistDto;
      const allItems = flattenResponses(data.items || []);
      const count = allItems.filter((i) => !i.isSectionHeaderOnly).length || allItems.length;

      return {
        id: doc.id,
        reviewChecklistId: doc.id,
        reviewId: data.reviewId,
        reviewTitle: data.reviewTitle,
        templateId: data.templateId,
        templateName: data.templateName,
        templateType: data.templateType ?? 0,
        typeName: data.typeName || 'Full Review',
        isCompleted: data.isCompleted ?? false,
        completionPercentage: data.completionPercentage ?? 0,
        itemCount: count,
        lastUpdatedAt: data.lastUpdatedAt || doc.createTime?.toDate().toISOString() || '',
      };
    });
  }

  async getChecklistById(checkListId: string): Promise<ReviewChecklistDto> {
    const doc = await this.collection.doc(checkListId).get();
    if (!doc.exists) {
      throw new NotFoundError(`Review checklist ${checkListId} not found`);
    }
    const data = doc.data() as ReviewChecklistDto;
    return {
      ...data,
      id: doc.id,
      reviewChecklistId: doc.id,
    };
  }

  async updateChecklistItem(
    checkListId: string,
    itemId: string,
    payload: { location?: string | null; isReported?: boolean },
  ): Promise<ChecklistItemResponseDto> {
    const doc = await this.collection.doc(checkListId).get();
    if (!doc.exists) {
      throw new NotFoundError(`Review checklist ${checkListId} not found`);
    }

    const data = doc.data() as ReviewChecklistDto;
    const now = new Date().toISOString();
    let updatedItem: ChecklistItemResponseDto | null = null;

    const updateInTree = (
      items: ChecklistItemResponseDto[],
    ): ChecklistItemResponseDto[] =>
      items.map((item) => {
        if (
          item.itemTemplateId === itemId ||
          item.responseId === itemId ||
          item.responseId === `resp_${itemId}`
        ) {
          const loc = payload.location !== undefined ? payload.location : (item.location || item.reportLocation || '');
          const isRep = payload.isReported !== undefined ? payload.isReported : item.isReported;
          const isComp = Boolean(isRep || (loc && loc.trim().length > 0));

          updatedItem = {
            ...item,
            location: loc,
            reportLocation: loc,
            isReported: isRep,
            isCompleted: isComp,
            lastUpdatedAt: now,
          };
          return updatedItem;
        }

        if (item.children && item.children.length > 0) {
          return {
            ...item,
            children: updateInTree(item.children),
          };
        }

        return item;
      });

    const newItems = updateInTree(data.items || []);
    if (!updatedItem) {
      throw new NotFoundError(`Checklist item ${itemId} not found`);
    }

    const allItems = flattenResponses(newItems);
    const respondableItems = allItems.filter(
      (i) => !i.isSectionHeaderOnly && i.canRespond !== false,
    );
    const completedItems = respondableItems.filter((i) => i.isCompleted);
    const completionPercentage = respondableItems.length
      ? Math.round((completedItems.length / respondableItems.length) * 100)
      : 0;
    const isCompleted = completionPercentage === 100;

    await this.collection.doc(checkListId).update({
      items: newItems,
      completionPercentage,
      isCompleted,
      lastUpdatedAt: now,
    });

    return updatedItem;
  }

  async getChecklistCompletion(checkListId: string): Promise<{
    reviewChecklistId: string;
    completionPercentage: number;
    isCompleted: boolean;
  }> {
    const checklist = await this.getChecklistById(checkListId);
    return {
      reviewChecklistId: checkListId,
      completionPercentage: checklist.completionPercentage || 0,
      isCompleted: checklist.isCompleted || false,
    };
  }
}
