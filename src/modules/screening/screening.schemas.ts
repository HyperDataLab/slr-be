import { z } from 'zod';

export const submitDecisionSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    paperId: z.string().min(1),
  }),
  body: z.object({
    stage: z.enum(['TITLE_ABSTRACT', 'FULL_TEXT']),
    decision: z.enum(['INCLUDE', 'EXCLUDE', 'UNCERTAIN']),
    exclusionReasonId: z.string().optional(),
    comment: z.string().optional(),
  }),
});
