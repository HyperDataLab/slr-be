import { z } from 'zod';

const MAX_VERSION_LENGTH = 20;
const MAX_NOTES_LENGTH = 2000;
const MAX_AUTHOR_LENGTH = 200;

export const generateReportSchema = z.object({
  body: z.object({
    version: z.string().trim().min(1).max(MAX_VERSION_LENGTH).optional(),
    notes: z.string().max(MAX_NOTES_LENGTH).nullish(),
    generatedBy: z.string().trim().max(MAX_AUTHOR_LENGTH).nullish(),
  }),
});

export const classifySourceSchema = z.object({
  params: z.object({ sourceId: z.string().min(1) }),
  body: z.object({
    group: z.enum(['DATABASES_AND_REGISTERS', 'OTHER_METHODS']).nullable(),
  }),
});
