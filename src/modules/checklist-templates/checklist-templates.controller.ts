import type { NextFunction, Response } from 'express';
import { db } from '../../config/firebase.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';

const COLLECTION = 'checklistTemplates';

type CreateItem = {
  itemNumber?: string | null;
  section?: string;
  topic?: string;
  description?: string;
  order?: number;
  isRequired?: boolean;
  hasLocationField?: boolean;
  isSectionHeaderOnly?: boolean;
  defaultSampleAnswer?: string | null;
  subItems?: CreateItem[];
};

const success = <T>(data: T, message = '') => ({
  success: true,
  isSuccess: true,
  data,
  message,
  errors: null,
});

const countItems = (items: Array<{ children?: Array<any> }>): number =>
  items.reduce((count, item) => count + 1 + countItems(item.children || []), 0);

export class ChecklistTemplatesController {
  list = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const snapshot = await db.collection(COLLECTION).get();
      const isSystemFilter = req.query.isSystem;
      const templates = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .filter((template: any) =>
          isSystemFilter === undefined || template.isSystem === (isSystemFilter === 'true'),
        )
        .map((template: any) => ({
          id: template.id,
          name: template.name,
          description: template.description ?? '',
          type: template.type ?? 0,
          typeName: template.type === 1 ? 'Abstract' : 'Full',
          isSystem: Boolean(template.isSystem),
          version: template.version ?? '1.0',
          itemCount: countItems(template.sections?.flatMap((section: any) => section.items || []) || []),
          createdAt: template.createdAt,
          updatedAt: template.updatedAt,
        }))
        .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));

      res.status(200).json(success(templates));
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const doc = await db.collection(COLLECTION).doc(req.params.id).get();
      if (!doc.exists) throw new NotFoundError('Checklist template not found');
      res.status(200).json(success({ ...doc.data(), id: doc.id }));
    } catch (error) {
      next(error);
    }
  };

  create = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const now = new Date().toISOString();
      const templateRef = db.collection(COLLECTION).doc();
      const data = req.body;

      const mapItem = (
        item: CreateItem,
        sectionName: string,
        sectionId: string,
        parentId: string | null,
        path: string,
      ): Record<string, unknown> => {
        const id = `${sectionId}_item_${path}`;
        const children = (item.subItems || []).map((child, index) =>
          mapItem(child, sectionName, sectionId, id, `${path}_${index + 1}`),
        );
        const isHeader = Boolean(item.isSectionHeaderOnly || children.length > 0);
        return {
          id,
          templateId: templateRef.id,
          sectionId,
          parentId,
          itemNumber: item.itemNumber || '',
          section: item.section || sectionName,
          topic: item.topic || '',
          description: item.description || '',
          order: item.order ?? 0,
          isRequired: item.isRequired ?? false,
          hasLocationField: isHeader ? false : (item.hasLocationField ?? false),
          isSectionHeaderOnly: isHeader,
          hasChildren: children.length > 0,
          canRespond: !isHeader,
          defaultSampleAnswer: item.defaultSampleAnswer ?? null,
          children,
        };
      };

      const sections = (data.sections || []).map((section: any, sectionIndex: number) => {
        const sectionId = `${templateRef.id}_section_${sectionIndex + 1}`;
        return {
          id: sectionId,
          templateId: templateRef.id,
          name: section.name,
          description: section.description ?? '',
          order: section.order ?? sectionIndex,
          sectionNumber: section.sectionNumber ?? String(sectionIndex + 1),
          items: (section.items || []).map((item: CreateItem, itemIndex: number) =>
            mapItem(item, section.name, sectionId, null, String(itemIndex + 1)),
          ),
        };
      });
      const flatItems = sections.flatMap((section: any) => {
        const flatten = (items: any[]): any[] => items.flatMap((item) => [
          { ...item, children: undefined },
          ...flatten(item.children || []),
        ]);
        return flatten(section.items);
      });

      const template = {
        id: templateRef.id,
        name: data.name,
        description: data.description ?? '',
        type: data.type ?? 0,
        isSystem: false,
        version: data.version ?? '1.0',
        sections,
        items: flatItems,
        createdAt: now,
        updatedAt: now,
        createdBy: req.user?.uid ?? null,
      };

      await templateRef.set(template);
      res.status(201).json(success(template, 'Checklist template created'));
    } catch (error) {
      next(error);
    }
  };
}
