import { z } from 'zod';

const checklistItemSchema = z.object({
  text: z.string().trim().min(1),
  order: z.number().int().nonnegative(),
});

const checklistSectionSchema = z.object({
  title: z.string().trim().min(1),
  description: z.string().default(''),
  order: z.number().int().nonnegative(),
  items: z.array(checklistItemSchema).min(1),
});

export const createStudySelectionChecklistTemplateSchema = z.object({
  params: z.object({
    projectId: z.string().trim().min(1),
  }),
  body: z.object({
    name: z.string().trim().min(1),
    description: z.string().default(''),
    sections: z.array(checklistSectionSchema).min(1),
  }),
});

