import { z } from 'zod';

const createItemSchema: z.ZodTypeAny = z.lazy(() => z.object({
  itemNumber: z.string().nullable().optional(),
  section: z.string().default(''),
  topic: z.string().default(''),
  description: z.string().default(''),
  order: z.number().int().default(0),
  isRequired: z.boolean().default(false),
  hasLocationField: z.boolean().default(false),
  isSectionHeaderOnly: z.boolean().default(false),
  defaultSampleAnswer: z.string().nullable().optional(),
  parentItemNumber: z.string().nullable().optional(),
  subItems: z.array(createItemSchema).default([]),
}));

const createSectionSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().nullable().optional(),
  order: z.number().int().default(0),
  sectionNumber: z.string().nullable().optional(),
  items: z.array(createItemSchema).default([]),
});

export const createChecklistTemplateSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(200),
    description: z.string().nullable().optional(),
    type: z.union([z.literal(0), z.literal(1)]).default(0),
    version: z.string().trim().min(1).default('1.0'),
    sections: z.array(createSectionSchema).default([]),
    items: z.array(createItemSchema).default([]),
  }),
});

export const checklistTemplateIdSchema = z.object({
  params: z.object({ id: z.string().trim().min(1) }),
});
