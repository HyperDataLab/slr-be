import { db } from '../../config/firebase.js';
import { cacheService } from '../../shared/cache/cache.service.js';

const CHECKLIST_TEMPLATE_CACHE_PREFIX = 'checklist-templates:';
const CHECKLIST_TEMPLATE_LIST_KEY = `${CHECKLIST_TEMPLATE_CACHE_PREFIX}list`;
const CHECKLIST_TEMPLATE_CACHE_TTL_MS = 30 * 60 * 1000;

export interface ChecklistTemplateSummaryDto {
  id: string;
  name: string;
  description?: string | null;
  type?: number;
  typeName: string;
  isSystem: boolean;
  version: string;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChecklistItemTemplateDto {
  id: string;
  templateId: string;
  sectionId?: string | null;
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
  children: ChecklistItemTemplateDto[];
}

export interface ChecklistTemplateSectionDto {
  id: string;
  templateId: string;
  name: string;
  description?: string | null;
  order: number;
  sectionNumber: string;
  items: ChecklistItemTemplateDto[];
}

export interface ChecklistTemplateDetailDto {
  id: string;
  name: string;
  description?: string | null;
  type?: number;
  isSystem: boolean;
  version: string;
  createdAt: string;
  updatedAt: string;
  sections: ChecklistTemplateSectionDto[];
  items: ChecklistItemTemplateDto[];
}

type CreateItemPayload = {
  itemNumber?: string | null;
  section?: string;
  topic?: string;
  description?: string;
  order?: number;
  isRequired?: boolean;
  hasLocationField?: boolean;
  isSectionHeaderOnly?: boolean;
  defaultSampleAnswer?: string | null;
  subItems?: CreateItemPayload[];
};

const countNestedItems = (items: ChecklistItemTemplateDto[] = []): number =>
  items.reduce((count, item) => count + 1 + countNestedItems(item.children || []), 0);

const flattenItems = (items: ChecklistItemTemplateDto[]): ChecklistItemTemplateDto[] =>
  items.flatMap((item) => {
    const { children, ...flatItem } = item;
    return [
      { ...flatItem, children: [] },
      ...flattenItems(children || []),
    ];
  });

export class ChecklistTemplatesService {
  private collection = db.collection('checklistTemplates');

  async getTemplates(isSystem?: boolean): Promise<ChecklistTemplateSummaryDto[]> {
    let templates = await cacheService.get<ChecklistTemplateSummaryDto[]>(CHECKLIST_TEMPLATE_LIST_KEY);
    if (!templates) {
      const snapshot = await this.collection.get();
      if (snapshot.empty) {
        await this.seedDefaults();
        return this.getTemplates(isSystem);
      }

      templates = snapshot.docs.map((doc) => {
        const data = doc.data() as ChecklistTemplateDetailDto;
        const itemCount = data.sections?.length
          ? data.sections.reduce((count, section) => count + countNestedItems(section.items || []), 0)
          : (data.items || []).length;
        return {
          id: doc.id,
          name: data.name,
          description: data.description || null,
          type: data.type ?? 0,
          typeName: data.type === 1 ? 'Abstract' : 'Full Review',
          isSystem: data.isSystem ?? false,
          version: data.version || '1.0.0',
          itemCount,
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
        };
      }).sort((a, b) => (b.isSystem ? 1 : 0) - (a.isSystem ? 1 : 0));
      await cacheService.set(CHECKLIST_TEMPLATE_LIST_KEY, templates, CHECKLIST_TEMPLATE_CACHE_TTL_MS);
    }

    if (isSystem !== undefined) {
      templates = templates.filter((t) => t.isSystem === isSystem);
    }

    return templates;
  }

  async getTemplateById(id: string): Promise<ChecklistTemplateDetailDto | null> {
    const cacheKey = `${CHECKLIST_TEMPLATE_CACHE_PREFIX}detail:${id}`;
    const cached = await cacheService.get<ChecklistTemplateDetailDto>(cacheKey);
    if (cached) return cached;

    const doc = await this.collection.doc(id).get();
    if (!doc.exists) {
      // If empty collection, try seeding first
      const countSnap = await this.collection.limit(1).get();
      if (countSnap.empty) {
        await this.seedDefaults();
        const retryDoc = await this.collection.doc(id).get();
        if (retryDoc.exists) {
          const template = { id: retryDoc.id, ...(retryDoc.data() as Omit<ChecklistTemplateDetailDto, 'id'>) };
          await cacheService.set(cacheKey, template, CHECKLIST_TEMPLATE_CACHE_TTL_MS);
          return template;
        }
      }
      return null;
    }
    const template = { id: doc.id, ...(doc.data() as Omit<ChecklistTemplateDetailDto, 'id'>) };
    await cacheService.set(cacheKey, template, CHECKLIST_TEMPLATE_CACHE_TTL_MS);
    return template;
  }

  async createCustomTemplate(payload: Record<string, any>): Promise<ChecklistTemplateDetailDto> {
    const now = new Date().toISOString();
    const docRef = this.collection.doc();

    const sections: ChecklistTemplateSectionDto[] = (payload.sections || []).map(
      (section: any, sectionIndex: number) => {
        const sectionId = `${docRef.id}_section_${sectionIndex + 1}`;
        const mapItem = (
          item: CreateItemPayload,
          parentId: string | null,
          path: string,
        ): ChecklistItemTemplateDto => {
          const id = `${sectionId}_item_${path}`;
          const children = (item.subItems || []).map((child, childIndex) =>
            mapItem(child, id, `${path}_${childIndex + 1}`),
          );
          const isSectionHeaderOnly = Boolean(item.isSectionHeaderOnly || children.length > 0);

          return {
            id,
            templateId: docRef.id,
            sectionId,
            parentId,
            itemNumber: item.itemNumber || '',
            section: item.section || section.name,
            topic: item.topic || '',
            description: item.description || '',
            order: item.order ?? 0,
            isRequired: item.isRequired ?? false,
            hasLocationField: isSectionHeaderOnly ? false : (item.hasLocationField ?? false),
            isSectionHeaderOnly,
            hasChildren: children.length > 0,
            canRespond: !isSectionHeaderOnly,
            defaultSampleAnswer: item.defaultSampleAnswer ?? null,
            children,
          };
        };

        const items = (section.items || []).map((item: CreateItemPayload, itemIndex: number) =>
          mapItem(item, null, String(itemIndex + 1)),
        );

        return {
          id: sectionId,
          templateId: docRef.id,
          name: section.name,
          description: section.description ?? '',
          order: section.order ?? sectionIndex,
          sectionNumber: section.sectionNumber ?? String(sectionIndex + 1),
          items,
        };
      },
    );

    const items = flattenItems(sections.flatMap((section) => section.items));

    const newTemplate: ChecklistTemplateDetailDto = {
      id: docRef.id,
      name: payload.name || 'Custom Checklist Template',
      description: payload.description || null,
      type: payload.type ?? 0,
      isSystem: false,
      version: payload.version || '1.0.0',
      createdAt: now,
      updatedAt: now,
      sections,
      items,
    };

    await docRef.set(newTemplate);
    await this.invalidateCaches();
    return newTemplate;
  }

  private async seedDefaults(): Promise<void> {
    const now = new Date().toISOString();
    const docRef = this.collection.doc('prisma-2020-full');

    const defaultItems: ChecklistItemTemplateDto[] = [
      {
        id: 'prisma_item_1',
        templateId: 'prisma-2020-full',
        itemNumber: '1',
        section: 'TITLE',
        topic: 'Title',
        description: 'Identify the report as a systematic review.',
        order: 1,
        isRequired: true,
        hasLocationField: true,
        isSectionHeaderOnly: false,
        hasChildren: false,
        canRespond: true,
        defaultSampleAnswer: 'Mentioned in Title / Subtitle',
        children: [],
      },
      {
        id: 'prisma_item_2',
        templateId: 'prisma-2020-full',
        itemNumber: '2',
        section: 'ABSTRACT',
        topic: 'Structured summary',
        description: 'Provide a structured summary including background, objectives, methods, results, and discussion.',
        order: 2,
        isRequired: true,
        hasLocationField: true,
        isSectionHeaderOnly: false,
        hasChildren: false,
        canRespond: true,
        defaultSampleAnswer: 'Abstract paragraph 1-4',
        children: [],
      },
      {
        id: 'prisma_item_3',
        templateId: 'prisma-2020-full',
        itemNumber: '3',
        section: 'INTRODUCTION',
        topic: 'Rationale',
        description: 'Describe the rationale for the review in the context of already existing knowledge.',
        order: 3,
        isRequired: true,
        hasLocationField: true,
        isSectionHeaderOnly: false,
        hasChildren: false,
        canRespond: true,
        children: [],
      },
      {
        id: 'prisma_item_4',
        templateId: 'prisma-2020-full',
        itemNumber: '4',
        section: 'INTRODUCTION',
        topic: 'Objectives',
        description: 'Provide an explicit statement of the question(s) the review addresses with reference to participants, interventions, comparators, and outcomes (PICO).',
        order: 4,
        isRequired: true,
        hasLocationField: true,
        isSectionHeaderOnly: false,
        hasChildren: false,
        canRespond: true,
        children: [],
      },
      {
        id: 'prisma_item_5',
        templateId: 'prisma-2020-full',
        itemNumber: '5',
        section: 'METHODS',
        topic: 'Eligibility criteria',
        description: 'Specify the inclusion and exclusion criteria for the review and how studies were grouped for the syntheses.',
        order: 5,
        isRequired: true,
        hasLocationField: true,
        isSectionHeaderOnly: false,
        hasChildren: false,
        canRespond: true,
        children: [],
      },
    ];

    const prismaTemplate: ChecklistTemplateDetailDto = {
      id: 'prisma-2020-full',
      name: 'PRISMA 2020 Statement Template',
      description: 'Preferred Reporting Items for Systematic Reviews and Meta-Analyses (PRISMA 2020). Standard guideline template.',
      type: 0,
      isSystem: true,
      version: '2020.1',
      createdAt: now,
      updatedAt: now,
      sections: [
        {
          id: 'sec_title',
          templateId: 'prisma-2020-full',
          name: 'Title',
          description: 'Title of the report',
          order: 1,
          sectionNumber: '1',
          items: [defaultItems[0]],
        },
        {
          id: 'sec_abstract',
          templateId: 'prisma-2020-full',
          name: 'Abstract',
          description: 'Abstract of the report',
          order: 2,
          sectionNumber: '2',
          items: [defaultItems[1]],
        },
        {
          id: 'sec_intro',
          templateId: 'prisma-2020-full',
          name: 'Introduction',
          description: 'Rationale and objectives',
          order: 3,
          sectionNumber: '3',
          items: [defaultItems[2], defaultItems[3]],
        },
        {
          id: 'sec_methods',
          templateId: 'prisma-2020-full',
          name: 'Methods',
          description: 'Protocol and eligibility criteria',
          order: 4,
          sectionNumber: '4',
          items: [defaultItems[4]],
        },
      ],
      items: defaultItems,
    };

    await docRef.set(prismaTemplate);
    await this.invalidateCaches();
  }

  private async invalidateCaches(): Promise<void> {
    await cacheService.deleteByPrefix(CHECKLIST_TEMPLATE_CACHE_PREFIX);
  }
}
