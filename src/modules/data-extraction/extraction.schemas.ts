import { z } from 'zod';

export const createExtractionTemplateSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
  }),
  body: z.object({
    templateId: z.string().nullable().optional(),
    name: z.string().min(1),
    description: z.string().optional(),
    dataExtractionProcessId: z.string().optional(),
    fields: z.array(
      z.object({
        id: z.string(),
        name: z.string().min(1),
        type: z.enum(['TEXT', 'NUMBER', 'SINGLE_CHOICE', 'MULTI_CHOICE', 'BOOLEAN']),
        description: z.string().optional(),
        options: z.array(z.string()).optional(),
        required: z.boolean().default(false),
      })
    ).optional(),
    sections: z.array(z.unknown()).optional(),
  }).refine((body) => (body.fields?.length || 0) > 0 || (body.sections?.length || 0) > 0, {
    message: 'At least one extraction field or section is required',
  }),
});

export const submitExtractionRecordSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    paperId: z.string().min(1),
  }),
  body: z.object({
    templateId: z.string().optional(),
    values: z.record(z.any()),
  }),
});

export const resolveExtractionSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    paperId: z.string().min(1),
  }),
  body: z.object({
    values: z.record(z.any()),
    comment: z.string().optional(),
  }),
});

export const extractionCommentSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    paperId: z.string().min(1),
  }),
  body: z.object({
    text: z.string().min(1).max(5000),
    fieldId: z.string().min(1).optional(),
  }),
});

export const reopenExtractionSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    paperId: z.string().min(1),
  }),
  body: z.object({
    target: z.coerce.number().int().min(0).max(3),
  }),
});
