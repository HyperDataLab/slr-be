import { z } from 'zod';

export const createThemeSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
  }),
  body: z.object({
    title: z.string().min(1),
    description: z.string().optional(),
    researchQuestionId: z.string().optional(),
  }),
});

export const addEvidenceSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    themeId: z.string().min(1),
  }),
  body: z.object({
    paperId: z.string().min(1),
    excerpt: z.string().min(1),
    findingSummary: z.string().min(1),
  }),
});
